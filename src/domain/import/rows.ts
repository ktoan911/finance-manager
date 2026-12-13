/**
 * Kiểm từng dòng CSV theo ánh xạ. Không dừng cả tệp: mỗi dòng ra một `RowResult` hợp lệ hoặc có danh sách lỗi
 * (số dòng + cột + mã + thông điệp tiếng Việt, theo `docs/design/copy-vi-wave3.md`).
 */
import { type LocalDate } from "../dates";
import { yen, type Yen } from "../money";
import { type CsvRecord } from "./csv";
import { type ImportMapping } from "./mapping";
import { parseAmountCell, parseDateCell } from "./values";

export type RowIssueCode =
  | "column_count_mismatch"
  | "date_missing"
  | "date_invalid"
  | "date_ambiguous"
  | "amount_missing"
  | "amount_invalid"
  | "amount_out_of_range"
  | "amount_zero"
  | "amount_both_sides"
  | "balance_invalid";

export interface RowIssue {
  /** Số dòng vật lý trong tệp (từ 1). */
  line: number;
  /** Chỉ số cột (từ 0) gây lỗi; `null` nếu lỗi cả dòng. */
  column: number | null;
  field: "row" | "date" | "amount" | "amountOut" | "amountIn" | "balance";
  code: RowIssueCode;
  /** Giá trị gốc trong ô. */
  value: string;
  /** Thông điệp tiếng Việt, đã gồm "Dòng {n}: …". */
  message: string;
}

export interface ImportedRow {
  line: number;
  date: LocalDate;
  /** `out` = tiền ra (chi), `in` = tiền vào (thu/hoàn). */
  direction: "out" | "in";
  /** Số tiền dương, nguyên yên (D3). */
  amount: Yen;
  /** Tác động lên số dư tài khoản: `in` → +amount, `out` → −amount. */
  signedAmount: Yen;
  description: string;
  externalId: string | null;
  note: string;
  categoryName: string | null;
  /** Số dư sau giao dịch nếu tệp có cột số dư. */
  balance: Yen | null;
}

export type RowResult =
  | { ok: true; line: number; cells: string[]; row: ImportedRow }
  | { ok: false; line: number; cells: string[]; issues: RowIssue[] };

export interface ValidateRowsOptions {
  /** Số cột mong đợi (độ dài dòng tiêu đề). Mặc định: số cột của dòng dữ liệu đầu tiên. */
  expectedColumns?: number;
}

const cellAt = (cells: string[], col: number | undefined): string =>
  col === undefined ? "" : (cells[col] ?? "").trim();

export function validateRow(
  record: CsvRecord,
  mapping: ImportMapping,
  expectedColumns: number,
): RowResult {
  const { line, cells } = record;
  const issues: RowIssue[] = [];
  const add = (
    column: number | null,
    field: RowIssue["field"],
    code: RowIssueCode,
    value: string,
    message: string,
  ) => issues.push({ line, column, field, code, value, message: `Dòng ${line}: ${message}` });

  if (cells.length !== expectedColumns) {
    add(null, "row", "column_count_mismatch", "", "số cột không khớp tiêu đề.");
    return { ok: false, line, cells, issues };
  }

  // Ngày
  const rawDate = cellAt(cells, mapping.dateColumn);
  const date = parseDateCell(rawDate, mapping.dateOrder);
  if (!date.ok) {
    if (date.error === "empty")
      add(mapping.dateColumn, "date", "date_missing", rawDate, "thiếu ngày giao dịch.");
    else if (date.error === "ambiguous")
      add(
        mapping.dateColumn,
        "date",
        "date_ambiguous",
        rawDate,
        `ngày ${rawDate} chưa rõ thứ tự ngày/tháng. Chọn quy ước ngày.`,
      );
    else add(mapping.dateColumn, "date", "date_invalid", rawDate, `ngày ${rawDate} chưa hợp lệ.`);
  }

  // Số tiền
  let direction: "out" | "in" | undefined;
  let magnitude: Yen | undefined;
  const a = mapping.amount;
  const amountIssue = (
    col: number,
    field: "amount" | "amountOut" | "amountIn",
    raw: string,
    err: string,
  ) => {
    if (err === "out_of_range")
      add(col, field, "amount_out_of_range", raw, "số tiền vượt giới hạn cho phép.");
    else add(col, field, "amount_invalid", raw, "nhập số nguyên yên.");
  };
  if (a.kind === "signed") {
    const raw = cellAt(cells, a.column);
    const r = parseAmountCell(raw);
    if (!r.ok) {
      if (r.error === "empty") add(a.column, "amount", "amount_missing", raw, "thiếu số tiền.");
      else amountIssue(a.column, "amount", raw, r.error);
    } else if (r.value === 0) {
      add(a.column, "amount", "amount_zero", raw, "số tiền phải khác 0.");
    } else {
      const negative = r.value < 0;
      direction = negative === (a.negativeIs === "outflow") ? "out" : "in";
      magnitude = yen(Math.abs(r.value));
    }
  } else {
    const rawOut = cellAt(cells, a.outColumn);
    const rawIn = cellAt(cells, a.inColumn);
    const parseSide = (
      raw: string,
      col: number,
      field: "amountOut" | "amountIn",
    ): Yen | null | undefined => {
      if (raw === "") return null;
      const r = parseAmountCell(raw);
      if (!r.ok || r.value < 0) {
        amountIssue(col, field, raw, r.ok ? "invalid" : r.error);
        return undefined;
      }
      return r.value;
    };
    const out = parseSide(rawOut, a.outColumn, "amountOut");
    const inn = parseSide(rawIn, a.inColumn, "amountIn");
    if (out !== undefined && inn !== undefined) {
      const o = out ?? 0;
      const i = inn ?? 0;
      if (o === 0 && i === 0) {
        if (out === null && inn === null)
          add(a.outColumn, "amount", "amount_missing", "", "thiếu số tiền.");
        else add(a.outColumn, "amount", "amount_zero", rawOut || rawIn, "số tiền phải khác 0.");
      } else if (o !== 0 && i !== 0) {
        add(
          a.inColumn,
          "amount",
          "amount_both_sides",
          `${rawOut} | ${rawIn}`,
          "có cả tiền ra và tiền vào trên cùng một dòng.",
        );
      } else {
        direction = o !== 0 ? "out" : "in";
        magnitude = yen(o !== 0 ? o : i);
      }
    }
  }

  // Số dư (tùy chọn, ô trống được phép)
  let balance: Yen | null = null;
  if (mapping.balanceColumn !== undefined) {
    const raw = cellAt(cells, mapping.balanceColumn);
    if (raw !== "") {
      const r = parseAmountCell(raw);
      if (r.ok) balance = r.value;
      else
        add(
          mapping.balanceColumn,
          "balance",
          "balance_invalid",
          raw,
          "nhập số nguyên yên cho số dư.",
        );
    }
  }

  if (issues.length > 0 || !date.ok || direction === undefined || magnitude === undefined) {
    return { ok: false, line, cells, issues };
  }
  const externalId = cellAt(cells, mapping.externalIdColumn);
  const category = cellAt(cells, mapping.categoryColumn);
  return {
    ok: true,
    line,
    cells,
    row: {
      line,
      date: date.value,
      direction,
      amount: magnitude,
      signedAmount: yen(direction === "in" ? magnitude : -magnitude),
      description: cellAt(cells, mapping.descriptionColumn),
      externalId: externalId === "" ? null : externalId,
      note: cellAt(cells, mapping.noteColumn),
      categoryName: category === "" ? null : category,
      balance,
    },
  };
}

export function validateRows(
  records: CsvRecord[],
  mapping: ImportMapping,
  options: ValidateRowsOptions = {},
): RowResult[] {
  const expected = options.expectedColumns ?? records[0]?.cells.length ?? 0;
  return records.map((r) => validateRow(r, mapping, expected));
}
