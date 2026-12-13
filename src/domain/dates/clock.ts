import { asLocalDate, type LocalDate } from "./local-date";

/**
 * Đồng hồ tiêm được (D4). Code nghiệp vụ không gọi `new Date()` trực tiếp mà nhận `Clock`,
 * để test cố định được thời điểm.
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** Đồng hồ đứng yên tại một thời điểm (ISO string, ms epoch hoặc Date). */
export function fixedClock(instant: Date | string | number): Clock {
  const ms = instant instanceof Date ? instant.getTime() : new Date(instant).getTime();
  if (Number.isNaN(ms)) throw new RangeError(`Thời điểm không hợp lệ: ${String(instant)}`);
  return { now: () => new Date(ms) };
}

export const TOKYO_TIME_ZONE = "Asia/Tokyo";

const tokyoFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TOKYO_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Ngày Tokyo của một thời điểm UTC, tính bằng `Intl` (không tự cộng +9 giờ). */
export function tokyoDateOf(instant: Date | number): LocalDate {
  const date = typeof instant === "number" ? new Date(instant) : instant;
  const parts = tokyoFormatter.formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return asLocalDate(`${get("year").padStart(4, "0")}-${get("month")}-${get("day")}`);
}

/** "Hôm nay" theo giờ Tokyo. */
export function todayInTokyo(clock: Clock = systemClock): LocalDate {
  return tokyoDateOf(clock.now());
}
