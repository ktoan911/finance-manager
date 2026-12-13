/**
 * Bộ lọc thời gian ở server (D4a, D4c/BE-1).
 * - Đơn vị mặc định theo chế độ của kỳ (đã lưu hoặc dự kiến) chứa hôm nay, không theo
 *   `settings.budgetMode` hiện tại.
 * - "Kỳ lương" với ngày neo D: kỳ đã lưu chứa D; chưa lưu thì kỳ dự kiến theo lịch có hiệu lực tại D
 *   (gồm quy tắc kỳ chuyển tiếp D4). Không bao giờ chỉ dùng `settings.payDay`. Kỳ trước cũng vậy.
 * - Tháng/Tuần/Quý/Năm/Tùy chọn: lịch dương thuần.
 */
import type { DataCoverage, TimeFilter, TimeFilterNavVM } from "@/contracts";
import { resolveTimeFilter, shiftTimeFilter } from "@/contracts";
import { scheduleFor } from "@/domain/budget";
import { addDays, minDate, type DateRange, type LocalDate } from "@/domain/dates";
import { resolveNextPeriod, resolvePeriod, resolvePreviousPeriod, type CoreData } from "./dataset";

export interface ResolvedFilter {
  time: TimeFilter;
  range: DateRange;
  /** Phần đã trôi qua: [start, min(endExclusive, hôm nay + 1)); rỗng nếu ở tương lai. */
  elapsed: DateRange;
  /** Ngày neo (khối ngân sách dùng kỳ đã lưu chứa ngày này). */
  anchor: LocalDate;
  /** Khoảng đầy đủ của kỳ trước cùng loại (so sánh). */
  previous: DateRange;
  /** Khoảng đầy đủ của kỳ sau cùng loại. */
  next: DateRange;
}

export function defaultFilterFor(core: CoreData, today: LocalDate): TimeFilter {
  const mode = resolvePeriod(core, today).shape.mode;
  return { kind: mode === "calendar_month" ? "month" : "payPeriod", anchor: today };
}

const ctxAt = (core: CoreData, date: LocalDate) => ({
  payDay: scheduleFor(core.schedules, date).payDay,
});

export function resolveFilter(core: CoreData, today: LocalDate, time?: TimeFilter): ResolvedFilter {
  const raw = time ?? defaultFilterFor(core, today);
  const anchor = raw.kind === "custom" ? raw.start : raw.anchor;
  let range: DateRange;
  let previous: DateRange;
  let next: DateRange;
  let normalized: TimeFilter;
  const shapeRange = (p: { shape: DateRange }) => ({
    start: p.shape.start,
    endExclusive: p.shape.endExclusive,
  });
  if (raw.kind === "payPeriod") {
    const period = resolvePeriod(core, raw.anchor);
    range = shapeRange(period);
    previous = shapeRange(resolvePreviousPeriod(core, period));
    next = shapeRange(resolveNextPeriod(core, period));
    normalized = { kind: "payPeriod", anchor: range.start };
  } else {
    const ctx = ctxAt(core, anchor);
    range = resolveTimeFilter(raw, ctx);
    normalized = raw.kind === "custom" ? raw : { kind: raw.kind, anchor: range.start };
    previous = resolveTimeFilter(shiftTimeFilter(normalized, -1, ctx), ctx);
    next = resolveTimeFilter(shiftTimeFilter(normalized, 1, ctx), ctx);
  }
  const end = minDate(range.endExclusive, addDays(today, 1));
  const elapsed = { start: range.start, endExclusive: end > range.start ? end : range.start };
  return { time: normalized, range, elapsed, anchor, previous, next };
}

/** FE-6: độ phủ dữ liệu của một khoảng so với ngày bắt đầu có dữ liệu. */
export function coverage(range: DateRange, dataStartDate: LocalDate | null): DataCoverage {
  if (dataStartDate === null || dataStartDate >= range.endExclusive) return "none";
  return dataStartDate > range.start ? "partial" : "full";
}

/** FE-4/FE-6: kỳ trước/sau theo D4c và độ phủ dữ liệu của kỳ đang xem và kỳ so sánh. */
export function filterNav(
  core: Pick<CoreData, "dataStartDate">,
  f: Pick<ResolvedFilter, "range" | "previous" | "next">,
): TimeFilterNavVM {
  return {
    prevAnchor: f.previous.start,
    nextAnchor: f.next.start,
    dataStartDate: core.dataStartDate,
    periodHasData: coverage(f.range, core.dataStartDate),
    previousPeriodHasData: coverage(f.previous, core.dataStartDate),
  };
}

/** Khoảng nửa mở của một bộ lọc bất kỳ (danh sách giao dịch). */
export function filterRange(core: CoreData, today: LocalDate, time?: TimeFilter): DateRange {
  return resolveFilter(core, today, time).range;
}
