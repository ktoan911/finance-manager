/**
 * D36: kỳ của nhận xét định kỳ. Ngày: hôm đó. Tuần: thứ Hai → Chủ nhật (D4 "báo cáo tuần bắt đầu
 * thứ Hai"). Tháng/năm: dương lịch. Mỗi kỳ được tổng hợp vào tối ngày cuối của kỳ (21:00 Tokyo).
 */
import {
  addDays,
  addMonths,
  isoWeekday,
  makeLocalDate,
  parseLocalDate,
  type LocalDate,
} from "@/domain/dates";

export type InsightKind = "day" | "week" | "month" | "year";
export const INSIGHT_KIND_ORDER: readonly InsightKind[] = ["day", "week", "month", "year"];

/** Giờ tổng hợp (giờ Tokyo). Trước giờ này kỳ của hôm nay chưa "đến hạn". */
export const INSIGHT_HOUR = 21;

export interface InsightPeriod {
  kind: InsightKind;
  start: LocalDate;
  endExclusive: LocalDate;
}

/** Kỳ chứa `date`. */
export function insightPeriod(kind: InsightKind, date: LocalDate): InsightPeriod {
  if (kind === "day") return { kind, start: date, endExclusive: addDays(date, 1) };
  if (kind === "week") {
    const start = addDays(date, 1 - isoWeekday(date));
    return { kind, start, endExclusive: addDays(start, 7) };
  }
  const { year, month } = parseLocalDate(date);
  if (kind === "month") {
    const start = makeLocalDate(year, month, 1);
    return { kind, start, endExclusive: addMonths(start, 1) };
  }
  const start = makeLocalDate(year, 1, 1);
  return { kind, start, endExclusive: makeLocalDate(year + 1, 1, 1) };
}

/** Kỳ trước liền kề (để so sánh). */
export function previousInsightPeriod(p: InsightPeriod): InsightPeriod {
  return insightPeriod(p.kind, addDays(p.start, -1));
}

/** `date` là ngày cuối của kỳ loại `kind` (tối nay phải tổng hợp). */
export function endsOn(kind: InsightKind, date: LocalDate): boolean {
  return insightPeriod(kind, date).endExclusive === addDays(date, 1);
}

/** Các loại đến hạn tổng hợp vào tối `date`: luôn có ngày; Chủ nhật thêm tuần; ngày cuối tháng, năm. */
export function insightsDueOn(date: LocalDate): InsightPeriod[] {
  return INSIGHT_KIND_ORDER.filter((k) => endsOn(k, date)).map((k) => insightPeriod(k, date));
}

/**
 * Kỳ mới nhất của mỗi loại đã đến hạn tính tới thời điểm `today` + `hour` (giờ Tokyo): nếu chưa tới
 * 21:00 thì kỳ của hôm nay chưa đến hạn, lấy kỳ kết thúc hôm qua trở về trước.
 */
export function latestDueInsights(today: LocalDate, hour: number): InsightPeriod[] {
  const lastClosedDay = hour >= INSIGHT_HOUR ? today : addDays(today, -1);
  return INSIGHT_KIND_ORDER.map((kind) => {
    const current = insightPeriod(kind, lastClosedDay);
    return endsOn(kind, lastClosedDay) ? current : previousInsightPeriod(current);
  });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Tiêu đề kỳ: "ngày 15/12/2026", "tuần 14/12–20/12/2026", "tháng 12/2026", "năm 2026". */
export function insightTitle(p: InsightPeriod): string {
  const s = parseLocalDate(p.start);
  const last = parseLocalDate(addDays(p.endExclusive, -1));
  switch (p.kind) {
    case "day":
      return `ngày ${pad(s.day)}/${pad(s.month)}/${s.year}`;
    case "week":
      return `tuần ${pad(s.day)}/${pad(s.month)}–${pad(last.day)}/${pad(last.month)}/${last.year}`;
    case "month":
      return `tháng ${s.month}/${s.year}`;
    case "year":
      return `năm ${s.year}`;
  }
}

const tokyoHourFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Tokyo",
  hour: "numeric",
  hourCycle: "h23",
});

/** Giờ (0–23) theo giờ Tokyo của một thời điểm. */
export function tokyoHourOf(instant: Date): number {
  const h = tokyoHourFormatter.formatToParts(instant).find((p) => p.type === "hour")?.value;
  return Number(h ?? 0) % 24;
}
