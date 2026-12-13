import { addDays, diffDays, type LocalDate } from "./local-date";

/**
 * Khoảng ngày nửa mở `[start, endExclusive)` (D4).
 * Kỳ hiển thị "25/11–24/12" là `{ start: '2026-11-25', endExclusive: '2026-12-25' }`.
 */
export interface DateRange {
  start: LocalDate;
  endExclusive: LocalDate;
}

export function makeRange(start: LocalDate, endExclusive: LocalDate): DateRange {
  if (endExclusive <= start) {
    throw new RangeError(`Khoảng rỗng hoặc ngược: [${start}, ${endExclusive})`);
  }
  return { start, endExclusive };
}

/** Khoảng từ `first` đến `last` (cả hai đều tính), chuyển về dạng nửa mở. */
export function rangeFromInclusive(first: LocalDate, last: LocalDate): DateRange {
  return makeRange(first, addDays(last, 1));
}

/** `start ≤ date < endExclusive`. */
export function rangeContains(range: DateRange, date: LocalDate): boolean {
  return range.start <= date && date < range.endExclusive;
}

/** Ngày cuối cùng thuộc khoảng (để hiển thị). */
export function rangeLastDay(range: DateRange): LocalDate {
  return addDays(range.endExclusive, -1);
}

export function rangeLengthDays(range: DateRange): number {
  return diffDays(range.start, range.endExclusive);
}

/** Hai khoảng nửa mở có giao nhau không (chạm mép thì không). */
export function rangesOverlap(a: DateRange, b: DateRange): boolean {
  return a.start < b.endExclusive && b.start < a.endExclusive;
}

export function rangesEqual(a: DateRange, b: DateRange): boolean {
  return a.start === b.start && a.endExclusive === b.endExclusive;
}

/** Liệt kê từng ngày trong khoảng. */
export function eachDayOfRange(range: DateRange): LocalDate[] {
  const days: LocalDate[] = [];
  for (let d = range.start; d < range.endExclusive; d = addDays(d, 1)) days.push(d);
  return days;
}
