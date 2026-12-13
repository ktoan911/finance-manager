import "server-only";
import { fixedClock, systemClock, todayInTokyo, type Clock, type LocalDate } from "@/domain/dates";

/**
 * Đồng hồ của ứng dụng (D4). Dev/test có thể cố định bằng `APP_FIXED_NOW` (ISO 8601) cho e2e và
 * ảnh chụp màn hình; ở production biến này bị bỏ qua (và bị env.ts từ chối).
 */
export function getClock(): Clock {
  const fixed = process.env.APP_FIXED_NOW;
  if (fixed && process.env.NODE_ENV !== "production") return fixedClock(fixed);
  return systemClock;
}

export function getToday(): LocalDate {
  return todayInTokyo(getClock());
}
