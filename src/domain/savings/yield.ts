import { diffDays, type LocalDate } from "../dates";
import { RATE_SCALE } from "./rate";

/**
 * Lợi suất năm theo dòng tiền có ngày (kiểu XIRR, ACT/365) — D15a-G.
 *
 * Đây là chỉ số hiển thị, **không phải phép tính tiền**: D15a cho phép lặp bằng số thực rồi làm tròn
 * về đơn vị RatePpm (0,001 %). Tiền vẫn luôn là số nguyên ở mọi chỗ khác.
 *
 * `flows`: tiền gửi là số âm, tiền nhận là số dương. Trả `null` khi không có nghiệm đáng tin
 * (không đổi dấu, không có tiền gửi, hoặc không hội tụ).
 */
export function annualYieldPpm(
  flows: readonly { date: LocalDate; amount: number }[],
): number | null {
  if (flows.length === 0) return null;
  const hasOut = flows.some((f) => f.amount < 0);
  const hasIn = flows.some((f) => f.amount > 0);
  if (!hasOut || !hasIn) return null;
  const origin = flows.reduce((min, f) => (f.date < min ? f.date : min), flows[0]!.date);
  const points = flows.map((f) => ({ t: diffDays(origin, f.date) / 365, a: f.amount }));
  const npv = (r: number) => points.reduce((s, p) => s + p.a * Math.pow(1 + r, -p.t), 0);

  let lo = -0.99;
  let hi = 10;
  let fLo = npv(lo);
  const fHi = npv(hi);
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi) || Math.sign(fLo) === Math.sign(fHi)) {
    // Nghiệm đúng bằng 0 (ví dụ lãi 0 %) vẫn hợp lệ.
    return npv(0) === 0 ? 0 : null;
  }
  for (let i = 0; i < 200 && hi - lo > 1e-12; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (fMid === 0) return Math.round(mid * RATE_SCALE) || 0;
    if (Math.sign(fMid) === Math.sign(fLo)) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  if (hi - lo > 1e-9) return null;
  // r là tỷ lệ (0,003 = 0,3 %); RatePpm = phần trăm × 1000 = r × 100.000.
  return Math.round(((lo + hi) / 2) * RATE_SCALE) || 0;
}
