/**
 * Hồ sơ ánh xạ cột CSV → trường giao dịch. Lưu/nạp dạng JSON có `version`.
 * Cột tham chiếu bằng chỉ số (từ 0); `headers` là ảnh chụp dòng tiêu đề lúc lưu, dùng để dò lại
 * cột khi tệp mới có thứ tự cột khác (`rebindMappingToHeader`).
 */
import { parseCsv, type CsvRecord, type Delimiter } from "./csv";
import { type CsvEncoding, CSV_ENCODINGS } from "./encoding";
import { parseAmountCell, parseDateCell, type DateOrder } from "./values";

export const MAPPING_VERSION = 1;

/**
 * - `signed`: một cột số tiền có dấu. `negativeIs` = nghĩa của số âm: `outflow` (sao kê ngân hàng thường gặp:
 *   âm = tiền ra) hoặc `inflow` (sao kê thẻ: dương = tiền ra, âm = hoàn).
 * - `split`: hai cột riêng tiền ra (rút) và tiền vào (nạp); ô trống coi như 0.
 */
export type AmountMapping =
  | { kind: "signed"; column: number; negativeIs: "outflow" | "inflow" }
  | { kind: "split"; outColumn: number; inColumn: number };

export interface ImportMapping {
  version: typeof MAPPING_VERSION;
  encoding?: CsvEncoding;
  delimiter?: Delimiter;
  hasHeader: boolean;
  /** Ảnh chụp tiêu đề lúc lưu (nếu `hasHeader`). */
  headers?: string[];
  dateOrder: DateOrder;
  dateColumn: number;
  amount: AmountMapping;
  descriptionColumn?: number;
  externalIdColumn?: number;
  noteColumn?: number;
  categoryColumn?: number;
  /** Cột số dư sau giao dịch (dùng cho đối soát). */
  balanceColumn?: number;
}

export type MappingIssueCode =
  "missing_date" | "missing_amount" | "duplicate_column" | "column_out_of_range" | "bad_version";

export interface MappingIssue {
  code: MappingIssueCode;
  message: string;
  /** Tên trường nghiệp vụ liên quan. */
  field?: string;
}

const isIndex = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

interface FieldRef {
  field: string;
  label: string;
  column: number | undefined;
}

function fieldRefs(m: ImportMapping): FieldRef[] {
  const refs: FieldRef[] = [{ field: "date", label: "Ngày giao dịch", column: m.dateColumn }];
  if (m.amount.kind === "signed") {
    refs.push({ field: "amount", label: "Số tiền có dấu", column: m.amount.column });
  } else {
    refs.push({ field: "amountOut", label: "Tiền ra", column: m.amount.outColumn });
    refs.push({ field: "amountIn", label: "Tiền vào", column: m.amount.inColumn });
  }
  refs.push(
    { field: "description", label: "Cửa hàng", column: m.descriptionColumn },
    { field: "externalId", label: "Mã giao dịch ngoài", column: m.externalIdColumn },
    { field: "note", label: "Ghi chú", column: m.noteColumn },
    { field: "category", label: "Danh mục", column: m.categoryColumn },
    { field: "balance", label: "Số dư", column: m.balanceColumn },
  );
  return refs;
}

/** Kiểm tra ánh xạ: thiếu ngày/tiền, một cột gán cho nhiều trường, cột ngoài phạm vi. */
export function validateMapping(mapping: ImportMapping, columnCount?: number): MappingIssue[] {
  const issues: MappingIssue[] = [];
  if (mapping.version !== MAPPING_VERSION) {
    issues.push({
      code: "bad_version",
      message: `Phiên bản hồ sơ ánh xạ ${String(mapping.version)} không được hỗ trợ.`,
    });
    return issues;
  }
  if (!isIndex(mapping.dateColumn)) {
    issues.push({
      code: "missing_date",
      field: "date",
      message: "Chọn cột ngày, tài khoản và số tiền.",
    });
  }
  const a = mapping.amount;
  const amountOk =
    a.kind === "signed" ? isIndex(a.column) : isIndex(a.outColumn) && isIndex(a.inColumn);
  if (!amountOk) {
    issues.push({
      code: "missing_amount",
      field: "amount",
      message: "Chọn cột ngày, tài khoản và số tiền.",
    });
  }
  const seen = new Map<number, string>();
  for (const ref of fieldRefs(mapping)) {
    if (ref.column === undefined || !isIndex(ref.column)) continue;
    if (columnCount !== undefined && ref.column >= columnCount) {
      issues.push({
        code: "column_out_of_range",
        field: ref.field,
        message: `Cột ${ref.column + 1} (${ref.label}) không có trong tệp.`,
      });
    }
    const prev = seen.get(ref.column);
    if (prev !== undefined) {
      issues.push({
        code: "duplicate_column",
        field: ref.field,
        message: "Một trường đang được gán từ nhiều cột. Kiểm tra ánh xạ.",
      });
    } else seen.set(ref.column, ref.field);
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Gợi ý ánh xạ từ dòng tiêu đề
// ---------------------------------------------------------------------------

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");

const HEADER_SYNONYMS = {
  date: [
    "date",
    "postingdate",
    "transactiondate",
    "ngày",
    "ngàygiaodịch",
    "日付",
    "年月日",
    "取引日",
    "ご利用日",
    "利用日",
    "お取引日",
    "発生日",
  ],
  out: [
    "debit",
    "withdrawal",
    "withdrawals",
    "out",
    "tiềnra",
    "rút",
    "お支払金額",
    "出金",
    "出金金額",
    "お引出し",
    "支払",
  ],
  in: [
    "credit",
    "deposit",
    "deposits",
    "in",
    "tiềnvào",
    "nạp",
    "お預り金額",
    "入金",
    "入金金額",
    "お預入れ",
    "預入",
  ],
  amount: ["amount", "sốtiền", "金額", "ご利用金額", "利用金額", "取引金額"],
  description: [
    "description",
    "memo",
    "merchant",
    "payee",
    "details",
    "nộidung",
    "mô tả",
    "cửahàng",
    "摘要",
    "ご利用店名",
    "利用店名",
    "内容",
    "お取引内容",
    "取引内容",
    "店名",
    "備考欄",
  ],
  externalId: [
    "id",
    "transactionid",
    "reference",
    "ref",
    "mãgiaodịch",
    "取引番号",
    "伝票番号",
    "照会番号",
    "参照番号",
  ],
  note: ["note", "notes", "ghichú", "備考", "メモ"],
  category: ["category", "danhmục", "カテゴリ", "分類", "科目"],
  balance: ["balance", "sốdư", "残高", "差引残高", "お預り残高"],
} as const;

function findHeader(
  headers: string[],
  names: readonly string[],
  used: Set<number>,
): number | undefined {
  const normalized = names.map(norm);
  for (let i = 0; i < headers.length; i++) {
    if (used.has(i)) continue;
    if (normalized.includes(norm(headers[i] ?? ""))) return i;
  }
  return undefined;
}

/** Đoán ánh xạ từ tiêu đề (tiếng Anh/Việt/Nhật). Trả `null` nếu không tìm thấy cột ngày hoặc số tiền. */
export function suggestMapping(
  headers: string[],
  base: Partial<ImportMapping> = {},
): ImportMapping | null {
  const used = new Set<number>();
  const take = (names: readonly string[]) => {
    const i = findHeader(headers, names, used);
    if (i !== undefined) used.add(i);
    return i;
  };
  const dateColumn = take(HEADER_SYNONYMS.date);
  const outColumn = take(HEADER_SYNONYMS.out);
  const inColumn = take(HEADER_SYNONYMS.in);
  const signed =
    outColumn === undefined || inColumn === undefined ? take(HEADER_SYNONYMS.amount) : undefined;
  if (dateColumn === undefined) return null;
  let amount: AmountMapping;
  if (outColumn !== undefined && inColumn !== undefined)
    amount = { kind: "split", outColumn, inColumn };
  else if (signed !== undefined) amount = { kind: "signed", column: signed, negativeIs: "outflow" };
  else return null;
  const description = take(HEADER_SYNONYMS.description);
  const externalId = take(HEADER_SYNONYMS.externalId);
  const note = take(HEADER_SYNONYMS.note);
  const category = take(HEADER_SYNONYMS.category);
  const balance = take(HEADER_SYNONYMS.balance);
  const m: ImportMapping = {
    version: MAPPING_VERSION,
    hasHeader: true,
    headers: [...headers],
    dateOrder: "auto",
    dateColumn,
    amount,
    ...base,
  };
  if (description !== undefined) m.descriptionColumn = description;
  if (externalId !== undefined) m.externalIdColumn = externalId;
  if (note !== undefined) m.noteColumn = note;
  if (category !== undefined) m.categoryColumn = category;
  if (balance !== undefined) m.balanceColumn = balance;
  return m;
}

/**
 * Dùng lại hồ sơ đã lưu cho tệp mới: nếu tiêu đề của tệp mới khác ảnh chụp, dò lại chỉ số cột theo tên tiêu đề.
 * Trả lỗi nếu có tiêu đề đã lưu không còn trong tệp mới.
 */
export function rebindMappingToHeader(
  mapping: ImportMapping,
  headers: string[],
): { ok: true; mapping: ImportMapping } | { ok: false; missing: string[] } {
  const saved = mapping.headers;
  if (!saved || saved.length === 0) return { ok: true, mapping };
  const same =
    saved.length === headers.length && saved.every((h, i) => norm(h) === norm(headers[i] ?? ""));
  if (same) return { ok: true, mapping };
  const missing: string[] = [];
  const remap = (col: number | undefined): number | undefined => {
    if (col === undefined) return undefined;
    const name = saved[col];
    if (name === undefined) return col;
    const idx = headers.findIndex((h) => norm(h) === norm(name));
    if (idx < 0) {
      missing.push(name);
      return col;
    }
    return idx;
  };
  const next: ImportMapping = { ...mapping, headers: [...headers] };
  next.dateColumn = remap(mapping.dateColumn) as number;
  next.amount =
    mapping.amount.kind === "signed"
      ? { ...mapping.amount, column: remap(mapping.amount.column) as number }
      : {
          kind: "split",
          outColumn: remap(mapping.amount.outColumn) as number,
          inColumn: remap(mapping.amount.inColumn) as number,
        };
  for (const key of [
    "descriptionColumn",
    "externalIdColumn",
    "noteColumn",
    "categoryColumn",
    "balanceColumn",
  ] as const) {
    const v = remap(mapping[key]);
    if (v === undefined) delete next[key];
    else next[key] = v;
  }
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, mapping: next };
}

// ---------------------------------------------------------------------------
// Dòng tiêu đề
// ---------------------------------------------------------------------------

/**
 * Dòng đầu là tiêu đề nếu không có ô nào đọc được là ngày hoặc số tiền, trong khi các dòng sau có.
 * Khi dòng đầu không có chữ nào (toàn ô trống) thì không coi là tiêu đề.
 */
export function detectHeader(records: CsvRecord[]): boolean {
  const first = records[0];
  if (!first) return false;
  const looksData = (cells: string[]) =>
    cells.some((c) => {
      const t = c.trim();
      if (t === "") return false;
      const d = parseDateCell(t);
      return d.ok || d.error === "ambiguous" || parseAmountCell(t).ok;
    });
  const hasText = first.cells.some((c) => c.trim() !== "");
  if (!hasText) return false;
  if (looksData(first.cells)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Lưu / nạp hồ sơ
// ---------------------------------------------------------------------------

export function serializeMapping(mapping: ImportMapping): string {
  return JSON.stringify(mapping);
}

export type ParseMappingResult =
  | { ok: true; mapping: ImportMapping }
  | { ok: false; error: "invalid_json" | "bad_version" | "invalid_shape"; message: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Nạp hồ sơ từ JSON (chuỗi hoặc đối tượng đã parse). Kiểm tra hình dạng, không tin dữ liệu lưu. */
export function parseMappingProfile(input: unknown): ParseMappingResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch {
      return { ok: false, error: "invalid_json", message: "Hồ sơ ánh xạ không phải JSON hợp lệ." };
    }
  }
  const bad = (message: string): ParseMappingResult => ({
    ok: false,
    error: "invalid_shape",
    message,
  });
  if (!isObj(raw)) return bad("Hồ sơ ánh xạ phải là một đối tượng.");
  if (raw.version !== MAPPING_VERSION) {
    return {
      ok: false,
      error: "bad_version",
      message: `Phiên bản hồ sơ ánh xạ ${String(raw.version)} không được hỗ trợ (cần ${MAPPING_VERSION}).`,
    };
  }
  if (typeof raw.hasHeader !== "boolean") return bad("Thiếu hasHeader.");
  if (!isIndex(raw.dateColumn)) return bad("Thiếu cột ngày.");
  if (!["auto", "ymd", "dmy", "mdy"].includes(raw.dateOrder as string))
    return bad("dateOrder không hợp lệ.");
  const a = raw.amount;
  if (!isObj(a)) return bad("Thiếu ánh xạ số tiền.");
  let amount: AmountMapping;
  if (
    a.kind === "signed" &&
    isIndex(a.column) &&
    (a.negativeIs === "outflow" || a.negativeIs === "inflow")
  ) {
    amount = { kind: "signed", column: a.column, negativeIs: a.negativeIs };
  } else if (a.kind === "split" && isIndex(a.outColumn) && isIndex(a.inColumn)) {
    amount = { kind: "split", outColumn: a.outColumn, inColumn: a.inColumn };
  } else return bad("Ánh xạ số tiền không hợp lệ.");

  const mapping: ImportMapping = {
    version: MAPPING_VERSION,
    hasHeader: raw.hasHeader,
    dateOrder: raw.dateOrder as DateOrder,
    dateColumn: raw.dateColumn,
    amount,
  };
  for (const key of [
    "descriptionColumn",
    "externalIdColumn",
    "noteColumn",
    "categoryColumn",
    "balanceColumn",
  ] as const) {
    const v = raw[key];
    if (v === undefined || v === null) continue;
    if (!isIndex(v)) return bad(`${key} không hợp lệ.`);
    mapping[key] = v;
  }
  if (raw.encoding !== undefined) {
    if (!CSV_ENCODINGS.includes(raw.encoding as CsvEncoding)) return bad("encoding không hợp lệ.");
    mapping.encoding = raw.encoding as CsvEncoding;
  }
  if (raw.delimiter !== undefined) {
    if (![",", ";", "\t"].includes(raw.delimiter as string)) return bad("delimiter không hợp lệ.");
    mapping.delimiter = raw.delimiter as Delimiter;
  }
  if (raw.headers !== undefined) {
    if (!Array.isArray(raw.headers) || !raw.headers.every((h) => typeof h === "string"))
      return bad("headers không hợp lệ.");
    mapping.headers = raw.headers as string[];
  }
  return { ok: true, mapping };
}

/** Tiện: phân tích CSV rồi trả `{records, headerRow?, dataRecords}` theo mapping. */
export function splitHeader(text: string, mapping: Pick<ImportMapping, "hasHeader" | "delimiter">) {
  const parsed = parseCsv(text, mapping.delimiter ? { delimiter: mapping.delimiter } : {});
  const header = mapping.hasHeader ? parsed.records[0] : undefined;
  const data = mapping.hasHeader ? parsed.records.slice(1) : parsed.records;
  return { ...parsed, header, data };
}
