import type {
  CsvDelimiter,
  ImportEncoding,
  ImportMappingData,
  ImportRowStatus,
} from "@/contracts/wave3";

export const ENCODING_LABELS: Record<ImportEncoding, string> = {
  "utf-8": "UTF-8",
  "utf-8-bom": "UTF-8 có BOM",
  shift_jis: "Shift-JIS / CP932",
};

export const DELIMITER_LABELS: Record<CsvDelimiter, string> = {
  ",": "Dấu phẩy",
  ";": "Dấu chấm phẩy",
  "\t": "Tab",
};

export const STEP_LABELS = ["Chọn tệp", "Ánh xạ cột", "Kiểm tra", "Xác nhận"] as const;

export const STATUS_LABELS: Record<ImportRowStatus, string> = {
  new: "Hợp lệ",
  error: "Có lỗi",
  already_exists: "Đã có",
  external_id_conflict: "Mã ngoài xung đột",
  possible_duplicate: "Có thể trùng",
};

/** Vai trò của một cột trong tệp (bước 2). `""` = Bỏ qua cột. */
export type ColumnRole =
  | ""
  | "date"
  | "amount"
  | "out"
  | "in"
  | "description"
  | "note"
  | "externalId"
  | "category"
  | "balance";

export const ROLE_LABELS: Record<Exclude<ColumnRole, "">, string> = {
  date: "Ngày giao dịch",
  amount: "Số tiền có dấu",
  out: "Tiền ra",
  in: "Tiền vào",
  description: "Cửa hàng",
  note: "Ghi chú",
  externalId: "Mã giao dịch ngoài",
  category: "Danh mục",
  balance: "Số dư",
};

export function rolesFromMapping(m: ImportMappingData, columnCount: number): ColumnRole[] {
  const roles: ColumnRole[] = Array.from({ length: columnCount }, () => "");
  const set = (i: number | undefined, r: ColumnRole) => {
    if (i !== undefined && i >= 0 && i < columnCount) roles[i] = r;
  };
  set(m.dateColumn, "date");
  if (m.amount.kind === "signed") set(m.amount.column, "amount");
  else {
    set(m.amount.outColumn, "out");
    set(m.amount.inColumn, "in");
  }
  set(m.descriptionColumn, "description");
  set(m.noteColumn, "note");
  set(m.externalIdColumn, "externalId");
  set(m.categoryColumn, "category");
  set(m.balanceColumn, "balance");
  return roles;
}

export type MappingCheck =
  { ok: true; mapping: ImportMappingData } | { ok: false; message: string };

/** Dựng ánh xạ từ vai trò cột; báo lỗi gán thiếu/gán trùng theo copy-vi-wave3. */
export function mappingFromRoles(
  roles: ColumnRole[],
  base: ImportMappingData,
  opts: {
    dateOrder: ImportMappingData["dateOrder"];
    negativeIs: "outflow" | "inflow";
    hasHeader: boolean;
  },
): MappingCheck {
  const idx = (r: ColumnRole) => roles.flatMap((x, i) => (x === r ? [i] : []));
  for (const r of Object.keys(ROLE_LABELS) as ColumnRole[]) {
    if (idx(r).length > 1) {
      return { ok: false, message: "Một trường đang được gán từ nhiều cột. Kiểm tra ánh xạ." };
    }
  }
  const date = idx("date")[0];
  const amount = idx("amount")[0];
  const out = idx("out")[0];
  const inn = idx("in")[0];
  if (date === undefined) return { ok: false, message: "Chọn cột ngày, tài khoản và số tiền." };
  let amountMap: ImportMappingData["amount"];
  if (amount !== undefined && out === undefined && inn === undefined) {
    amountMap = { kind: "signed", column: amount, negativeIs: opts.negativeIs };
  } else if (amount === undefined && out !== undefined && inn !== undefined) {
    amountMap = { kind: "split", outColumn: out, inColumn: inn };
  } else if (amount !== undefined) {
    return {
      ok: false,
      message: "Chọn một cột Số tiền có dấu hoặc cặp Tiền vào / Tiền ra, không dùng cả hai.",
    };
  } else {
    return { ok: false, message: "Chọn cột ngày, tài khoản và số tiền." };
  }
  const opt = (r: ColumnRole) => idx(r)[0];
  const mapping: ImportMappingData = {
    version: 1,
    ...(base.encoding ? { encoding: base.encoding } : {}),
    ...(base.delimiter ? { delimiter: base.delimiter } : {}),
    hasHeader: opts.hasHeader,
    ...(base.headers ? { headers: base.headers } : {}),
    dateOrder: opts.dateOrder,
    dateColumn: date,
    amount: amountMap,
  };
  if (opt("description") !== undefined) mapping.descriptionColumn = opt("description");
  if (opt("note") !== undefined) mapping.noteColumn = opt("note");
  if (opt("externalId") !== undefined) mapping.externalIdColumn = opt("externalId");
  if (opt("category") !== undefined) mapping.categoryColumn = opt("category");
  if (opt("balance") !== undefined) mapping.balanceColumn = opt("balance");
  return { ok: true, mapping };
}

/** Đọc tệp thành base64 (không qua data URL để giữ nguyên byte, kể cả Shift-JIS). */
export async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace(".", ",")} MB`;
}
