import {
  addDays,
  addMonths,
  daysInMonth,
  isoWeekday,
  makeLocalDate,
  parseLocalDate,
  type LocalDate,
} from "./local-date";
import type { DateRange } from "./range";

/**
 * Các kỳ lịch thuần (D4). Lưu ý: kỳ ngân sách thật được lưu trong `budget_periods` và giữ nguyên
 * mốc khi đổi cấu hình ngày lương; backend phải ưu tiên bản ghi đã lưu. Các hàm ở đây chỉ tính
 * theo một `payDay` cố định.
 */

/** Ngày lương hợp lệ: 1–31. */
export type PayDay = number;

export function assertPayDay(payDay: number): asserts payDay is PayDay {
  if (!Number.isInteger(payDay) || payDay < 1 || payDay > 31) {
    throw new RangeError(`Ngày lương phải từ 1 đến 31: ${payDay}`);
  }
}

/**
 * Ngày lương của tháng `month` (1–12). Ngày 29–31 dời về ngày cuối tháng nếu tháng ngắn hơn
 * (có xét năm nhuận): `paydayFor(2027, 2, 31)` → `2027-02-28`, `paydayFor(2028, 2, 31)` → `2028-02-29`.
 */
export function paydayFor(year: number, month: number, payDay: PayDay): LocalDate {
  assertPayDay(payDay);
  return makeLocalDate(year, month, Math.min(payDay, daysInMonth(year, month)));
}

function shiftYearMonth(year: number, month: number, delta: number) {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/**
 * Kỳ lương chứa `date`: `[ngàyLương(tháng M), ngàyLương(tháng M+1))`.
 * Ví dụ payDay 25: `2026-12-24` → `[2026-11-25, 2026-12-25)`; `2026-12-25` → `[2026-12-25, 2027-01-25)`.
 */
export function payPeriodContaining(date: LocalDate, payDay: PayDay): DateRange {
  const { year, month } = parseLocalDate(date);
  const thisPayday = paydayFor(year, month, payDay);
  if (date >= thisPayday) {
    const next = shiftYearMonth(year, month, 1);
    return { start: thisPayday, endExclusive: paydayFor(next.year, next.month, payDay) };
  }
  const prev = shiftYearMonth(year, month, -1);
  return { start: paydayFor(prev.year, prev.month, payDay), endExclusive: thisPayday };
}

/** Ngày lương kế tiếp sau `date` (= mốc kết thúc nửa mở của kỳ lương chứa `date`). */
export function nextPaydayAfter(date: LocalDate, payDay: PayDay): LocalDate {
  return payPeriodContaining(date, payDay).endExclusive;
}

/** Tháng dương lịch: `[ngày 1, ngày 1 tháng sau)`. */
export function calendarMonthContaining(date: LocalDate): DateRange {
  const { year, month } = parseLocalDate(date);
  const start = makeLocalDate(year, month, 1);
  return { start, endExclusive: addMonths(start, 1) };
}

/** Tuần bắt đầu thứ Hai: `[thứ Hai, thứ Hai tuần sau)`. */
export function weekContaining(date: LocalDate): DateRange {
  const start = addDays(date, 1 - isoWeekday(date));
  return { start, endExclusive: addDays(start, 7) };
}

/** Quý dương lịch: Q1 = tháng 1–3, … */
export function quarterContaining(date: LocalDate): DateRange {
  const { year, month } = parseLocalDate(date);
  const firstMonth = Math.floor((month - 1) / 3) * 3 + 1;
  const start = makeLocalDate(year, firstMonth, 1);
  return { start, endExclusive: addMonths(start, 3) };
}

/** Năm dương lịch. */
export function yearContaining(date: LocalDate): DateRange {
  const { year } = parseLocalDate(date);
  return { start: makeLocalDate(year, 1, 1), endExclusive: makeLocalDate(year + 1, 1, 1) };
}

/** Các loại kỳ cố định (không gồm `custom`). Trùng với `TimeFilter.kind` trong contracts. */
export const PERIOD_KINDS = ["payPeriod", "month", "week", "quarter", "year"] as const;
export type PeriodKind = (typeof PERIOD_KINDS)[number];

export interface PeriodContext {
  payDay: PayDay;
}

/** Kỳ loại `kind` chứa `date`. */
export function periodContaining(kind: PeriodKind, date: LocalDate, ctx: PeriodContext): DateRange {
  switch (kind) {
    case "payPeriod":
      return payPeriodContaining(date, ctx.payDay);
    case "month":
      return calendarMonthContaining(date);
    case "week":
      return weekContaining(date);
    case "quarter":
      return quarterContaining(date);
    case "year":
      return yearContaining(date);
  }
}

/**
 * Dịch `steps` kỳ cùng loại (âm = về trước). `range` phải là một kỳ loại `kind`.
 * Dùng cho "kỳ trước", "kỳ sau", so sánh cùng mốc.
 */
export function shiftPeriod(
  kind: PeriodKind,
  range: DateRange,
  steps: number,
  ctx: PeriodContext,
): DateRange {
  if (!Number.isSafeInteger(steps)) throw new RangeError(`steps phải là số nguyên: ${steps}`);
  let current = range;
  for (let i = 0; i < Math.abs(steps); i++) {
    current =
      steps > 0
        ? periodContaining(kind, current.endExclusive, ctx)
        : periodContaining(kind, addDays(current.start, -1), ctx);
  }
  return current;
}
