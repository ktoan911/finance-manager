import { diffDays, isLocalDate, type LocalDate } from "../dates";
import { isYen, yen, type Yen } from "../money";
import { ensure } from "./errors";

/**
 * Lãi suất năm (D15): số nguyên, **1 đơn vị = 0,001 %/năm** (= 1/100.000).
 * Ví dụ 0,300 % → `300`; 0,002 % → `2`; 20,315 % → `20_315`.
 *
 * Tên `RatePpm` giữ theo D15/brief. Lưu ý: về mặt toán, đơn vị này là "phần trăm nghìn"
 * (1e-5), không phải ppm (1e-6). Mẫu số luôn là `RATE_SCALE = 100_000`.
 */
export type RatePpm = number;

/** Mẫu số của `RatePpm`: tỷ lệ thật = ratePpm / 100.000. */
export const RATE_SCALE = 100_000;
/** Lãi suất tối đa chấp nhận (100 %/năm). */
export const MAX_RATE_PPM = 100_000;
/** Ngân hàng Nhật tính lãi theo ngày thực tế / 365, kể cả năm nhuận. */
export const DAYS_PER_YEAR = 365;

const DENOMINATOR = BigInt(DAYS_PER_YEAR * RATE_SCALE);

/** `true` nếu là số nguyên trong `[0, MAX_RATE_PPM]`. */
export function isRatePpm(value: unknown): value is RatePpm {
  return (
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= MAX_RATE_PPM
  );
}

export function assertRatePpm(value: unknown, field = "ratePpm"): asserts value is RatePpm {
  ensure(
    isRatePpm(value),
    `${field} phải là số nguyên trong [0, ${MAX_RATE_PPM}]: ${String(value)}`,
  );
}

/**
 * Lãi của "yên·ngày" (tích số dư × số ngày, 積数) ở lãi suất `ratePpm`:
 * `floor(yenDays × ratePpm / (365 × 100.000))`. Chỉ dùng phép nguyên BigInt.
 */
export function interestForYenDays(yenDays: bigint, ratePpm: RatePpm): Yen {
  assertRatePpm(ratePpm);
  ensure(yenDays >= BigInt(0), `yenDays phải ≥ 0: ${yenDays}`);
  const interest = (yenDays * BigInt(ratePpm)) / DENOMINATOR;
  return yen(Number(interest));
}

/**
 * Lãi đơn của `principal` từ `from` đến `to` (số ngày = `to − from`, tức tính ngày gửi,
 * không tính ngày rút: 片端), theo ngày thực tế / 365, làm tròn xuống tới yên.
 *
 * `interestForPeriod(1_000_000, 300, "2027-01-01", "2028-01-01")` → `3000` (365 ngày).
 * `interestForPeriod(1_000_000, 300, "2028-01-01", "2029-01-01")` → `3008` (366 ngày: 3008,2…).
 */
export function interestForPeriod(
  principal: Yen,
  ratePpm: RatePpm,
  fromDate: LocalDate,
  toDate: LocalDate,
): Yen {
  ensure(isYen(principal) && principal >= 0, `principal phải là Yen ≥ 0: ${String(principal)}`);
  ensure(
    isLocalDate(fromDate) && isLocalDate(toDate),
    `Ngày không hợp lệ: ${fromDate} → ${toDate}`,
  );
  const days = diffDays(fromDate, toDate);
  ensure(days >= 0, `toDate phải ≥ fromDate: ${fromDate} → ${toDate}`);
  return interestForYenDays(BigInt(principal) * BigInt(days), ratePpm);
}

// ---------------------------------------------------------------------------
// Hiển thị và nhập liệu (không dùng số thực)
// ---------------------------------------------------------------------------

/** `formatRatePpm(300)` → `"0,300 %"`; `formatRatePpm(20_315)` → `"20,315 %"`. */
export function formatRatePpm(ratePpm: RatePpm): string {
  assertRatePpm(ratePpm);
  const whole = Math.floor(ratePpm / 1000);
  const frac = String(ratePpm % 1000).padStart(3, "0");
  return `${whole},${frac} %`;
}

export type ParseRateError = "empty" | "invalid" | "too_precise" | "out_of_range";
export type ParseRateResult = { ok: true; value: RatePpm } | { ok: false; error: ParseRateError };

/**
 * Đọc lãi suất người dùng gõ theo **phần trăm/năm**: `0,3`, `0.300`, `0.3%`, `０．３％`, `2`.
 * Dấu `,` hoặc `.` là dấu thập phân. Tối đa 3 chữ số thập phân (đơn vị 0,001 %).
 * `parseRatePercentInput("0,3")` → `{ ok: true, value: 300 }`.
 */
export function parseRatePercentInput(input: string): ParseRateResult {
  const s = input
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s 　]/g, "")
    .replace(/%$/, "");
  if (s === "") return { ok: false, error: "empty" };
  const m = /^(\d+)(?:[.,](\d*))?$/.exec(s);
  if (!m) return { ok: false, error: "invalid" };
  const wholeDigits = m[1] ?? "";
  const fracDigits = (m[2] ?? "").replace(/0+$/, "");
  if (fracDigits.length > 3) return { ok: false, error: "too_precise" };
  if (wholeDigits.replace(/^0+/, "").length > 3) return { ok: false, error: "out_of_range" };
  const value = Number(wholeDigits) * 1000 + Number(fracDigits.padEnd(3, "0"));
  if (!isRatePpm(value)) return { ok: false, error: "out_of_range" };
  return { ok: true, value };
}
