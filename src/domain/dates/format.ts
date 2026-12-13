import { parseLocalDate, type LocalDate } from "./local-date";
import { rangeLastDay, type DateRange } from "./range";

export interface FormatDateViOptions {
  /** Năm hiện tại; nếu năm của ngày khác giá trị này thì thêm `/YYYY` (D12). Bỏ trống: không hiện năm. */
  referenceYear?: number;
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** `2026-12-25` → `25/12`; khác năm tham chiếu → `24/01/2027`. */
export function formatDateVi(date: LocalDate, options: FormatDateViOptions = {}): string {
  const { year, month, day } = parseLocalDate(date);
  const base = `${pad2(day)}/${pad2(month)}`;
  return options.referenceYear !== undefined && options.referenceYear !== year
    ? `${base}/${year}`
    : base;
}

/** Ngày đầy đủ `dd/MM/yyyy`. */
export function formatDateFullVi(date: LocalDate): string {
  const { year } = parseLocalDate(date);
  return formatDateVi(date, { referenceYear: year + 1 });
}

/** Dấu gạch nối khoảng (en dash U+2013). */
export const RANGE_DASH = "–";

/**
 * Hiển thị khoảng nửa mở theo ngày cuối thực tế:
 * `[2026-11-25, 2026-12-25)` → `25/11–24/12`.
 */
export function formatRangeVi(range: DateRange, options: FormatDateViOptions = {}): string {
  return `${formatDateVi(range.start, options)}${RANGE_DASH}${formatDateVi(rangeLastDay(range), options)}`;
}
