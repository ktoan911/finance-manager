/**
 * D68: lịch đi làm / nghỉ của chủ sổ, dùng để chia tiền hằng ngày (ngày nghỉ được nhiều hơn).
 * Thứ tự quyết định một ngày: khoảng ngày riêng (khoảng thêm sau thắng) → ngày lễ Nhật và
 * 31/12, 02/01, 03/01 (nếu bật) → thứ nghỉ hằng tuần → còn lại là ngày đi làm.
 */
import { addDays, isJpNationalHoliday, isoWeekday, type LocalDate } from "@/domain/dates";

export type DayKind = "work" | "off";
export type DayReason = "custom" | "holiday" | "weekly" | "workday";

export interface WorkCalendarRange {
  start: LocalDate;
  /** Bao gồm ngày này. */
  end: LocalDate;
  kind: DayKind;
}

export interface WorkCalendar {
  /** Thứ nghỉ hằng tuần, ISO: 1 = thứ Hai … 7 = Chủ nhật. */
  restWeekdays: number[];
  /** Nghỉ ngày lễ Nhật và cuối năm (31/12, 02/01, 03/01). */
  holidays: boolean;
  /** Một ngày nghỉ được tiêu gấp mấy lần một ngày đi làm (≥ 1). */
  offRatio: number;
  ranges: WorkCalendarRange[];
}

export const DEFAULT_WORK_CALENDAR: WorkCalendar = {
  restWeekdays: [6, 7],
  holidays: true,
  offRatio: 2,
  ranges: [],
};

export function dayInfo(cal: WorkCalendar, date: LocalDate): { kind: DayKind; reason: DayReason } {
  for (let i = cal.ranges.length - 1; i >= 0; i--) {
    const r = cal.ranges[i]!;
    if (date >= r.start && date <= r.end) return { kind: r.kind, reason: "custom" };
  }
  if (cal.holidays) {
    const md = date.slice(5);
    if (isJpNationalHoliday(date) || md === "12-31" || md === "01-02" || md === "01-03")
      return { kind: "off", reason: "holiday" };
  }
  return cal.restWeekdays.includes(isoWeekday(date))
    ? { kind: "off", reason: "weekly" }
    : { kind: "work", reason: "workday" };
}

/** Đếm ngày đi làm và ngày nghỉ trong [start, endExclusive). */
export function countDays(
  cal: WorkCalendar,
  start: LocalDate,
  endExclusive: LocalDate,
): { work: number; off: number } {
  const out = { work: 0, off: 0 };
  for (let d = start; d < endExclusive; d = addDays(d, 1)) out[dayInfo(cal, d).kind] += 1;
  return out;
}

/**
 * Khi phải cắt, ngày đi làm vẫn giữ ít nhất phần này của mức công bằng (ăn trưa, đi lại); cắt tới
 * đây mà chưa đủ thì mới cắt ngày nghỉ.
 */
export const WORKDAY_FLOOR = 0.5;

export interface DayRates {
  work: number;
  off: number;
}

/**
 * Chia `pool` cho các ngày còn lại. Ngày đầu kỳ (không có `keep`) chia theo mức công bằng: ngày nghỉ
 * = `ratio` × ngày đi làm. Các ngày sau giữ mức đang có (`keep`):
 * - Tiêu lố làm quỹ hụt: ngày nghỉ giữ mức, phần hụt trừ vào ngày đi làm.
 * - Tiêu dư (D70): ngày đi làm giữ mức, phần dư dồn hết sang các ngày nghỉ còn lại; hết ngày nghỉ
 *   thì mới chia cho ngày đi làm.
 */
export function splitPool(
  pool: number,
  days: { work: number; off: number },
  ratio: number,
  keep?: DayRates,
): DayRates {
  const p = Math.max(0, pool);
  const units = days.work + days.off * ratio;
  if (units === 0) return { work: 0, off: 0 };
  const fairWork = p / units;
  if (days.off === 0) return { work: fairWork, off: Math.max(keep?.off ?? 0, fairWork * ratio) };
  if (days.work === 0) return { work: fairWork, off: p / days.off };
  if (!keep) return { work: fairWork, off: fairWork * ratio };
  const minWork = fairWork * WORKDAY_FLOOR;
  const hasSurplus = p >= keep.work * days.work + keep.off * days.off;
  const work = hasSurplus
    ? Math.max(keep.work, minWork)
    : Math.max((p - keep.off * days.off) / days.work, minWork);
  return { work, off: (p - work * days.work) / days.off };
}
