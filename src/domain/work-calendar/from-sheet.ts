/**
 * D69: đổi lịch nghỉ đọc từ ảnh (danh sách ngày nghỉ từng tháng) thành các khoảng ngày riêng so với
 * lịch hằng tuần + ngày lễ đang đặt.
 */
import { addDays, daysInMonth, makeLocalDate, type LocalDate } from "@/domain/dates";
import { dayInfo, type WorkCalendar, type WorkCalendarRange } from ".";

export interface SheetMonth {
  /** 1–12 */
  month: number;
  /** Mọi ngày nghỉ của tháng, gồm cả cuối tuần. */
  off: number[];
  /** Số ngày nghỉ in trên lịch (休日日数); null nếu không có. */
  printedOff: number | null;
}

export interface CalendarSheet {
  year: number;
  months: SheetMonth[];
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Đọc JSON của model; thiếu năm, không có tháng nào hoặc ngày vô lý thì null. */
export function parseCalendarSheet(raw: string): CalendarSheet | null {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let o: unknown;
  try {
    o = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!isObject(o) || !Array.isArray(o.months)) return null;
  const year = Number(o.year);
  if (!Number.isInteger(year) || year < 2020 || year > 2100) return null;
  const months = new Map<number, SheetMonth>();
  for (const m of o.months) {
    if (!isObject(m) || !Array.isArray(m.off)) return null;
    const month = Number(m.month);
    if (!Number.isInteger(month) || month < 1 || month > 12 || months.has(month)) return null;
    const last = daysInMonth(year, month);
    const off = [...new Set(m.off.map(Number))].sort((a, b) => a - b);
    if (off.some((d) => !Number.isInteger(d) || d < 1 || d > last)) return null;
    const printed = m.printedOff;
    months.set(month, {
      month,
      off,
      printedOff:
        typeof printed === "number" && Number.isInteger(printed) && printed >= 0 && printed <= 31
          ? printed
          : null,
    });
  }
  if (months.size === 0) return null;
  return { year, months: [...months.values()].sort((a, b) => a.month - b.month) };
}

/** Những ngày trên ảnh khác lịch hằng tuần + ngày lễ, gộp ngày liền nhau cùng loại. */
export function sheetRanges(cal: WorkCalendar, sheet: CalendarSheet): WorkCalendarRange[] {
  const base: WorkCalendar = { ...cal, ranges: [] };
  const out: WorkCalendarRange[] = [];
  for (const m of sheet.months) {
    const off = new Set(m.off);
    for (let day = 1; day <= daysInMonth(sheet.year, m.month); day++) {
      const date: LocalDate = makeLocalDate(sheet.year, m.month, day);
      const kind = off.has(day) ? "off" : "work";
      if (dayInfo(base, date).kind === kind) continue;
      const last = out.at(-1);
      if (last && last.kind === kind && addDays(last.end, 1) === date) last.end = date;
      else out.push({ start: date, end: date, kind });
    }
  }
  return out;
}

/** Tháng mà số ngày nghỉ đọc được không khớp số in trên lịch: cần người dùng xem lại. */
export function sheetMismatches(
  sheet: CalendarSheet,
): { month: number; read: number; printed: number }[] {
  return sheet.months
    .filter((m) => m.printedOff !== null && m.printedOff !== m.off.length)
    .map((m) => ({ month: m.month, read: m.off.length, printed: m.printedOff! }));
}

/**
 * Thêm khoảng đọc từ ảnh vào lịch. Khoảng đã có đứng sau nên vẫn thắng (nghỉ phép tự thêm không bị
 * lịch công ty ghi đè); khoảng trùng hệt thì không thêm lại.
 */
export function mergeSheetRanges(
  cal: WorkCalendar,
  ranges: readonly WorkCalendarRange[],
): WorkCalendar {
  const key = (r: WorkCalendarRange) => `${r.start}|${r.end}|${r.kind}`;
  const have = new Set(cal.ranges.map(key));
  return { ...cal, ranges: [...ranges.filter((r) => !have.has(key(r))), ...cal.ranges] };
}
