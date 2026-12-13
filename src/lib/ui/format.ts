import {
  formatDateFullVi,
  formatDateVi,
  formatRangeVi,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import { formatYen, type FormatYenOptions } from "@/domain/money";

/** `25/12` (cùng năm với `today`) hoặc `24/01/2027` (D12). */
export function fmtDate(date: LocalDate, today: LocalDate): string {
  return formatDateVi(date, { referenceYear: Number(today.slice(0, 4)) });
}

export function fmtDateFull(date: LocalDate): string {
  return formatDateFullVi(date);
}

/**
 * Khoảng ngày bao gồm hai đầu: `25/11–24/12`. Khi khoảng qua năm, ghi năm ở cả hai đầu
 * (typography-layout.md), kể cả khi năm đầu trùng năm hiện tại.
 */
export function fmtRange(range: DateRange, today: LocalDate): string {
  const startYear = Number(range.start.slice(0, 4));
  const lastYear =
    Number(range.endExclusive.slice(0, 4)) - (range.endExclusive.endsWith("-01-01") ? 1 : 0);
  if (startYear !== lastYear) {
    // Ép hiện năm ở cả hai đầu.
    return formatRangeVi(range, { referenceYear: 0 });
  }
  return formatRangeVi(range, { referenceYear: Number(today.slice(0, 4)) });
}

export function yen(amount: number, options?: FormatYenOptions): string {
  return formatYen(amount, options);
}

/**
 * CP-1: thiếu hụt có thể bắt đầu ở một ngày và sâu nhất ở ngày khác, nên không ghép số thiếu
 * sâu nhất với ngày bắt đầu thiếu. "Bắt đầu thiếu ngày 20/12 · Thiếu nhiều nhất ¥6.000 trước kỳ lương".
 */
export function shortfallText(
  shortfall: { amount: number; date: LocalDate },
  today: LocalDate,
): string {
  return `Bắt đầu thiếu ngày ${fmtDate(shortfall.date, today)} · Thiếu nhiều nhất ${formatYen(shortfall.amount)} trước kỳ lương`;
}
