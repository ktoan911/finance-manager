/**
 * Bộ lọc thời gian ở server (D4a, D4c/BE-1).
 * - Đơn vị mặc định theo chế độ của kỳ (đã lưu hoặc dự kiến) chứa hôm nay, không theo
 *   `settings.budgetMode` hiện tại.
 * - "Kỳ lương" với ngày neo D: kỳ đã lưu chứa D; chưa lưu thì kỳ dự kiến theo lịch có hiệu lực tại D
 *   (gồm quy tắc kỳ chuyển tiếp D4). Không bao giờ chỉ dùng `settings.payDay`. Kỳ trước cũng vậy.
 * - Tháng/Tuần/Quý/Năm/Tùy chọn: lịch dương thuần.
 */
import type { TimeFilter } from "@/contracts";
import { resolveTimeFilter, shiftTimeFilter } from "@/contracts";
import { scheduleFor } from "@/domain/budget";
import { addDays, minDate, type DateRange, type LocalDate } from "@/domain/dates";
import { resolvePeriod, resolvePreviousPeriod, type CoreData } from "./dataset";

export interface ResolvedFilter {
  time: TimeFilter;
  range: DateRange;
  /** Phần đã trôi qua: [start, min(endExclusive, hôm nay + 1)); rỗng nếu ở tương lai. */
  elapsed: DateRange;
  /** Ngày neo (khối ngân sách dùng kỳ đã lưu chứa ngày này). */
  anchor: LocalDate;
  /** Khoảng đầy đủ của kỳ trước cùng loại (so sánh). */
  previous: DateRange;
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
  let normalized: TimeFilter;
  if (raw.kind === "payPeriod") {
    const period = resolvePeriod(core, raw.anchor);
    range = { start: period.shape.start, endExclusive: period.shape.endExclusive };
    const prev = resolvePreviousPeriod(core, period);
    previous = { start: prev.shape.start, endExclusive: prev.shape.endExclusive };
    normalized = { kind: "payPeriod", anchor: range.start };
  } else {
    const ctx = ctxAt(core, anchor);
    range = resolveTimeFilter(raw, ctx);
    normalized = raw.kind === "custom" ? raw : { kind: raw.kind, anchor: range.start };
    previous = resolveTimeFilter(shiftTimeFilter(normalized, -1, ctx), ctx);
  }
  const end = minDate(range.endExclusive, addDays(today, 1));
  const elapsed = { start: range.start, endExclusive: end > range.start ? end : range.start };
  return { time: normalized, range, elapsed, anchor, previous };
}

/** Khoảng nửa mở của một bộ lọc bất kỳ (danh sách giao dịch). */
export function filterRange(core: CoreData, today: LocalDate, time?: TimeFilter): DateRange {
  return resolveFilter(core, today, time).range;
}
