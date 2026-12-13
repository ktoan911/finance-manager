/**
 * Ngày nghiệp vụ (D4): ngày địa phương Tokyo, dạng chuỗi `YYYY-MM-DD`.
 * Mọi phép tính ở đây chạy trên lịch thuần (UTC nội bộ), không phụ thuộc múi giờ máy.
 */

/** Chuỗi `YYYY-MM-DD`. Dùng `asLocalDate()`/`isLocalDate()` để kiểm tra chuỗi lạ (từ DB, URL). */
export type LocalDate = `${number}-${number}-${number}`;

export interface YearMonthDay {
  year: number;
  /** 1–12 */
  month: number;
  /** 1–31 */
  day: number;
}

const LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

/**
 * Giới hạn năm (FND-1/FND-2). Có hai lớp:
 * - Kỹ thuật (`isLocalDate`): 1900–2200. Đủ rộng để phép cộng/trừ ngày quanh mép khoảng nghiệp vụ không tràn,
 *   và `Date.UTC` tính đúng (năm 0–99 bị hiểu thành 19xx nên bị loại).
 * - Nghiệp vụ (`isBusinessDate`): 2000–2100. Dùng cho input người dùng (Zod) và tham số URL.
 */
export const MIN_LOCAL_DATE_YEAR = 1900;
export const MAX_LOCAL_DATE_YEAR = 2200;
export const MIN_BUSINESS_YEAR = 2000;
export const MAX_BUSINESS_YEAR = 2100;

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/** Số ngày trong tháng (month 1–12), có xét năm nhuận. */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** `true` nếu là chuỗi `YYYY-MM-DD` và là ngày có thật (ví dụ 2026-02-29 là sai). */
export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string") return false;
  const m = LOCAL_DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return (
    year >= MIN_LOCAL_DATE_YEAR &&
    year <= MAX_LOCAL_DATE_YEAR &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

/** Ngày hợp lệ VÀ nằm trong khoảng năm nghiệp vụ (2000–2100). */
export function isBusinessDate(value: unknown): value is LocalDate {
  if (!isLocalDate(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= MIN_BUSINESS_YEAR && year <= MAX_BUSINESS_YEAR;
}

export class InvalidLocalDateError extends RangeError {
  constructor(value: unknown) {
    super(`Ngày không hợp lệ (cần YYYY-MM-DD): ${String(value)}`);
    this.name = "InvalidLocalDateError";
  }
}

/** Kiểm tra chuỗi lạ rồi trả về `LocalDate`; ném `InvalidLocalDateError` nếu sai. */
export function asLocalDate(value: string): LocalDate {
  if (!isLocalDate(value)) throw new InvalidLocalDateError(value);
  return value;
}

export function parseLocalDate(date: LocalDate): YearMonthDay {
  const m = LOCAL_DATE_RE.exec(date);
  if (!m || !isLocalDate(date)) throw new InvalidLocalDateError(date);
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Tạo `LocalDate` từ năm/tháng (1–12)/ngày; ném lỗi nếu ngày không tồn tại. */
export function makeLocalDate(year: number, month: number, day: number): LocalDate {
  const s = `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
  return asLocalDate(s);
}

function toEpochDay(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

function fromEpochDay(epochDay: number): LocalDate {
  const d = new Date(epochDay * MS_PER_DAY);
  return makeLocalDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: LocalDate, days: number): LocalDate {
  if (!Number.isSafeInteger(days)) throw new RangeError(`Số ngày phải là số nguyên: ${days}`);
  return fromEpochDay(toEpochDay(date) + days);
}

/**
 * Cộng tháng; nếu tháng đích ngắn hơn thì dời về ngày cuối tháng.
 * `addMonths('2026-01-31', 1)` → `2026-02-28`.
 */
export function addMonths(date: LocalDate, months: number): LocalDate {
  if (!Number.isSafeInteger(months)) throw new RangeError(`Số tháng phải là số nguyên: ${months}`);
  const { year, month, day } = parseLocalDate(date);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return makeLocalDate(y, m, Math.min(day, daysInMonth(y, m)));
}

/** Số ngày từ `from` đến `to` (`to − from`). */
export function diffDays(from: LocalDate, to: LocalDate): number {
  return toEpochDay(to) - toEpochDay(from);
}

/** So sánh: âm nếu a < b, 0 nếu bằng, dương nếu a > b. Dùng được cho `Array.sort`. */
export function compareDates(a: LocalDate, b: LocalDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export const isBefore = (a: LocalDate, b: LocalDate) => a < b;
export const isAfter = (a: LocalDate, b: LocalDate) => a > b;
export const minDate = (a: LocalDate, b: LocalDate): LocalDate => (a <= b ? a : b);
export const maxDate = (a: LocalDate, b: LocalDate): LocalDate => (a >= b ? a : b);

/** Thứ trong tuần theo ISO: 1 = thứ Hai … 7 = Chủ nhật. */
export function isoWeekday(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
}
