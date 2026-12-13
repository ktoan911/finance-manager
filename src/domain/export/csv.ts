/**
 * Ghi CSV an toàn: RFC 4180 + chống CSV/formula injection.
 *
 * Quy tắc chống injection (OWASP): ô **văn bản** có ký tự đầu (sau NFKC) là `=` `+` `-` `@`, tab, CR hoặc LF
 * được thêm dấu nháy đơn `'` ở đầu, nên bảng tính hiểu là chữ, không phải công thức. Ô số tiền do ta tự tạo từ
 * số nguyên (`formatCsvInteger`), không đi qua bước này; số âm như `-500` là số thật nên giữ nguyên, không thêm `'`.
 * Văn bản người dùng nhập dạng `-500` (ví dụ cửa hàng "-500円") vẫn bị thêm `'` vì không thể biết đó là chữ.
 */
import { isYen } from "../money";

const FORMULA_LEADERS = new Set(["=", "+", "-", "@", "\t", "\r", "\n"]);

/** Có cần vô hiệu hóa ô văn bản này không (kể cả dạng full-width như `＝`, `＋`, `－`, `＠`). */
export function startsWithFormulaTrigger(text: string): boolean {
  if (text === "") return false;
  const first = text[0] as string;
  if (FORMULA_LEADERS.has(first)) return true;
  const folded = first.normalize("NFKC");
  return folded !== first && FORMULA_LEADERS.has(folded);
}

/** Thêm `'` ở đầu nếu ô có thể bị hiểu là công thức. */
export function neutralizeFormula(text: string): string {
  return startsWithFormulaTrigger(text) ? `'${text}` : text;
}

/** Số nguyên yên thành chuỗi số thuần (không `¥`, không dấu nhóm). Ném lỗi nếu ngoài phạm vi D3. */
export function formatCsvInteger(value: number): string {
  if (!isYen(value)) throw new RangeError(`Số tiền không hợp lệ để xuất: ${String(value)}`);
  return String(value === 0 ? 0 : value);
}

export type CsvCell =
  | { kind: "text"; value: string | null | undefined }
  | { kind: "integer"; value: number | null | undefined };

export const text = (value: string | null | undefined): CsvCell => ({ kind: "text", value });
export const integer = (value: number | null | undefined): CsvCell => ({ kind: "integer", value });

/** Trích dẫn theo RFC 4180: bọc `"` nếu có dấu phân cách, `"`, CR hoặc LF; nhân đôi `"` bên trong. */
export function escapeCsvField(field: string, delimiter = ","): string {
  return field.includes(delimiter) || /["\r\n]/.test(field)
    ? `"${field.replace(/"/g, '""')}"`
    : field;
}

export function renderCell(cell: CsvCell, delimiter = ","): string {
  if (cell.value === null || cell.value === undefined) return "";
  if (cell.kind === "integer") return formatCsvInteger(cell.value);
  return escapeCsvField(neutralizeFormula(cell.value), delimiter);
}

export const UTF8_BOM = "﻿";

export interface WriteCsvOptions {
  /** Thêm BOM UTF-8 để Excel nhận đúng tiếng Việt. */
  bom?: boolean;
  delimiter?: "," | ";" | "\t";
}

/** Tiêu đề là hằng của ta nên chỉ escape RFC 4180, không neutralize. Dòng kết thúc bằng CRLF như RFC. */
export function writeCsv(
  header: readonly string[],
  rows: readonly (readonly CsvCell[])[],
  options: WriteCsvOptions = {},
): string {
  const d = options.delimiter ?? ",";
  const lines = [header.map((h) => escapeCsvField(h, d)).join(d)];
  for (const row of rows) lines.push(row.map((c) => renderCell(c, d)).join(d));
  return `${options.bom ? UTF8_BOM : ""}${lines.join("\r\n")}\r\n`;
}
