/**
 * Kỳ ngân sách được lưu (D4).
 *
 * - Mỗi kỳ là một bản ghi `[start, endExclusive)` trong `budget_periods`, UNIQUE(start).
 * - Lịch kỳ (ngày lương + chế độ) có lịch sử `effective_from`. Kỳ bắt đầu tại S dùng lịch có
 *   `effective_from` lớn nhất ≤ S (nếu không có thì lịch sớm nhất).
 * - Đổi lịch chỉ áp dụng từ sau kỳ cuối đã tạo: `effective_from = endExclusive` của kỳ cuối.
 * - Kỳ kế của một kỳ luôn bắt đầu đúng tại `endExclusive` của kỳ trước. Nếu mốc đó không trùng
 *   ranh giới của lịch mới thì kỳ đó là **kỳ chuyển tiếp**: từ hết kỳ cũ đến mốc đầu tiên của lịch mới.
 * - Kỳ đã tạo không bao giờ bị tính lại, nên mở kỳ cũ luôn thấy đúng mốc đã lưu.
 */
import type { BudgetMode } from "@/contracts/enums";
import {
  addDays,
  calendarMonthContaining,
  diffDays,
  payPeriodContaining,
  type DateRange,
  type LocalDate,
} from "../dates";

export interface PaySchedule {
  payDay: number;
  budgetMode: BudgetMode;
  effectiveFrom: LocalDate;
}

export interface PeriodShape {
  start: LocalDate;
  endExclusive: LocalDate;
  mode: BudgetMode;
  isTransition: boolean;
}

/** Lịch dùng cho kỳ bắt đầu tại `date`. `schedules` không cần sắp xếp; phải có ≥ 1 phần tử. */
export function scheduleFor(schedules: readonly PaySchedule[], date: LocalDate): PaySchedule {
  if (schedules.length === 0) throw new Error("Chưa có lịch kỳ nào");
  const sorted = [...schedules].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  let chosen = sorted[0]!;
  for (const s of sorted) if (s.effectiveFrom <= date) chosen = s;
  return chosen;
}

/** Kỳ tự nhiên của một lịch chứa `date` (chưa xét kỳ đã lưu). */
export function naturalPeriod(
  schedule: Pick<PaySchedule, "payDay" | "budgetMode">,
  date: LocalDate,
): DateRange {
  return schedule.budgetMode === "pay_period"
    ? payPeriodContaining(date, schedule.payDay)
    : calendarMonthContaining(date);
}

/** Kỳ đầu tiên khi chưa có kỳ nào: kỳ tự nhiên chứa `date`. */
export function initialPeriod(schedules: readonly PaySchedule[], date: LocalDate): PeriodShape {
  const sch = scheduleFor(schedules, date);
  const nat = naturalPeriod(sch, date);
  return { ...nat, mode: sch.budgetMode, isTransition: false };
}

/** Kỳ ngay sau `last`. */
export function nextPeriodAfter(
  last: Pick<PeriodShape, "endExclusive">,
  schedules: readonly PaySchedule[],
): PeriodShape {
  const start = last.endExclusive;
  const sch = scheduleFor(schedules, start);
  const nat = naturalPeriod(sch, start);
  return {
    start,
    endExclusive: nat.endExclusive,
    mode: sch.budgetMode,
    isTransition: nat.start !== start,
  };
}

/** Kỳ ngay trước `first` (khi người dùng mở/nhập ngày trước kỳ đầu tiên). */
export function previousPeriodBefore(
  first: Pick<PeriodShape, "start">,
  schedules: readonly PaySchedule[],
): PeriodShape {
  const day = addDays(first.start, -1);
  const sch = scheduleFor(schedules, day);
  const nat = naturalPeriod(sch, day);
  return {
    start: nat.start,
    endExclusive: first.start,
    mode: sch.budgetMode,
    isTransition: nat.endExclusive !== first.start,
  };
}

/** Giới hạn an toàn để không sinh vô hạn kỳ (≈ 50 năm kỳ tháng). */
export const MAX_PERIODS_PER_ENSURE = 600;

/**
 * Các kỳ cần tạo thêm để `date` thuộc một kỳ đã lưu. `existing` là mọi kỳ đã lưu (liên tục,
 * không chồng nhau). Trả về theo thứ tự tạo (kỳ tiến: tăng dần; kỳ lùi: giảm dần).
 */
export function planPeriodsToCover(
  existing: readonly Pick<PeriodShape, "start" | "endExclusive">[],
  schedules: readonly PaySchedule[],
  date: LocalDate,
): PeriodShape[] {
  if (existing.length === 0) return [initialPeriod(schedules, date)];
  const sorted = [...existing].sort((a, b) => (a.start < b.start ? -1 : 1));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const out: PeriodShape[] = [];
  if (date >= last.endExclusive) {
    let cur: Pick<PeriodShape, "endExclusive"> = last;
    while (date >= cur.endExclusive) {
      const next = nextPeriodAfter(cur, schedules);
      out.push(next);
      cur = next;
      if (out.length > MAX_PERIODS_PER_ENSURE) throw new RangeError("Quá nhiều kỳ cần tạo");
    }
  } else if (date < first.start) {
    let cur: Pick<PeriodShape, "start"> = first;
    while (date < cur.start) {
      const prev = previousPeriodBefore(cur, schedules);
      out.push(prev);
      cur = prev;
      if (out.length > MAX_PERIODS_PER_ENSURE) throw new RangeError("Quá nhiều kỳ cần tạo");
    }
  }
  return out;
}

/**
 * `effective_from` cho một thay đổi lịch: ngay sau kỳ cuối đã tạo; nếu chưa có kỳ nào thì là
 * đầu kỳ tự nhiên chứa `today` theo lịch mới.
 */
export function effectiveFromForChange(
  existing: readonly Pick<PeriodShape, "endExclusive">[],
  next: Pick<PaySchedule, "payDay" | "budgetMode">,
  today: LocalDate,
): LocalDate {
  if (existing.length === 0) return naturalPeriod(next, today).start;
  let last = existing[0]!.endExclusive;
  for (const p of existing) if (p.endExclusive > last) last = p.endExclusive;
  return last;
}

/** Tìm kỳ chứa `date` trong danh sách đã lưu. */
export function findPeriodContaining<T extends Pick<PeriodShape, "start" | "endExclusive">>(
  periods: readonly T[],
  date: LocalDate,
): T | undefined {
  return periods.find((p) => p.start <= date && date < p.endExclusive);
}

export interface TransitionProration {
  /** Số ngày của kỳ chuyển tiếp. */
  days: number;
  /** Số ngày của kỳ đầy đủ đầu tiên theo lịch mới (ngay sau kỳ chuyển tiếp). */
  fullPeriodDays: number;
}

/** D6b: tỷ lệ hạn mức của kỳ chuyển tiếp; `null` với kỳ thường. */
export function transitionProration(
  shape: Pick<PeriodShape, "start" | "endExclusive" | "isTransition">,
  schedules: readonly PaySchedule[],
): TransitionProration | null {
  if (!shape.isTransition) return null;
  const full = nextPeriodAfter(shape, schedules);
  return {
    days: diffDays(shape.start, shape.endExclusive),
    fullPeriodDays: diffDays(full.start, full.endExclusive),
  };
}

/** D6b: `floor(default_limit × số ngày kỳ chuyển tiếp / số ngày kỳ đầy đủ đầu tiên)`, tối đa bằng hạn mức. */
export function prorateLimit(limit: number, p: TransitionProration | null): number {
  if (!p || p.fullPeriodDays <= 0 || p.days >= p.fullPeriodDays) return limit;
  return Math.floor((limit * p.days) / p.fullPeriodDays);
}
