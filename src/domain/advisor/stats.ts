/**
 * Thống kê nhỏ cho bộ tư vấn (D25). Tiền vào/ra là số nguyên; số thực chỉ dùng để PHÂN LOẠI
 * (xu hướng, độ biến động) rồi làm tròn thành số nguyên, nên kết quả tất định.
 */
import { yen, type Currency, type Yen } from "../money";

/** Trung vị, làm tròn xuống khi số phần tử chẵn. Mảng rỗng → 0. */
export function medianYen(values: readonly Yen[]): Yen {
  if (values.length === 0) return yen(0);
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return yen(Math.floor((sorted[mid - 1]! + sorted[mid]!) / 2));
}

/** Trung bình, làm tròn xuống. Mảng rỗng → 0. */
export function meanYen(values: readonly Yen[]): Yen {
  if (values.length === 0) return yen(0);
  return yen(Math.floor(values.reduce((a, b) => a + b, 0) / values.length));
}

/** a / b × 100, 1 chữ số thập phân; null khi b ≤ 0 (giống `MoneyComparison.deltaPct`). */
export function pct1(a: number, b: number): number | null {
  if (b <= 0) return null;
  return Math.round((a * 1000) / b) / 10;
}

/** Hệ số biến thiên (độ lệch chuẩn tổng thể / trung bình × 100), số nguyên; null khi mean ≤ 0. */
export function volatilityPct(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return null;
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length;
  return Math.round((Math.sqrt(variance) / mean) * 100);
}

/** Ngưỡng độ dốc (%/kỳ so với trung bình) để coi là tăng/giảm. */
export const TREND_SLOPE_PCT = 5;
/** Số kỳ tối thiểu để xét xu hướng. */
export const TREND_MIN_POINTS = 3;

/**
 * Xu hướng theo hồi quy tuyến tính trên chỉ số kỳ: độ dốc / trung bình × 100 > 5 → `up`,
 * < −5 → `down`, còn lại `stable`; dưới 3 điểm hoặc trung bình ≤ 0 → `unknown`.
 */
export function trendOf(values: readonly number[]): "up" | "down" | "stable" | "unknown" {
  const n = values.length;
  if (n < TREND_MIN_POINTS) return "unknown";
  const mean = values.reduce((a, b) => a + b, 0) / n;
  if (mean <= 0) return "unknown";
  const xMean = (n - 1) / 2;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (i - xMean) * (values[i]! - mean);
    den += (i - xMean) ** 2;
  }
  const slopePct = Math.round(((num / den) * 100 * 100) / mean) / 100;
  if (slopePct > TREND_SLOPE_PCT) return "up";
  if (slopePct < -TREND_SLOPE_PCT) return "down";
  return "stable";
}

/** Bước làm tròn hạn mức theo đơn vị (D25): JPY ¥500, VND 50.000 ₫. */
export const ROUNDING_STEPS: Record<Currency, number> = { JPY: 500, VND: 50_000 };

export function roundingStepFor(currency: Currency): Yen {
  return yen(ROUNDING_STEPS[currency]);
}

/** Làm tròn lên tới bội số của `step`. */
export function ceilToStep(amount: number, step: number): Yen {
  if (amount <= 0) return yen(0);
  return yen(Math.ceil(amount / step) * step);
}

/** Làm tròn xuống tới bội số của `step`. */
export function floorToStep(amount: number, step: number): Yen {
  if (amount <= 0) return yen(0);
  return yen(Math.floor(amount / step) * step);
}

/** ⌈a / b⌉ với a ≥ 0, b ≥ 1 (số nguyên). */
export function ceilDiv(a: number, b: number): number {
  if (a <= 0) return 0;
  return Math.floor((a + b - 1) / b);
}

/**
 * Làm tròn từng giá trị xuống bội số `step`, rồi cộng lại từng bước `step` cho các phần tử có phần
 * lẻ lớn nhất (largest remainder / Hamilton; hòa thì theo `keys` tăng dần) cho tới khi tổng còn
 * thiếu < `step`. Kết quả: mỗi phần tử là bội số `step`, Σ kết quả ≤ Σ đầu vào và chênh < `step`.
 * Có `floors`: phần tử bị hạ xuống dưới sàn được ưu tiên cộng bước trước.
 */
export function roundLargestRemainder(
  values: readonly number[],
  keys: readonly string[],
  step: number,
  /** Mức sàn từng phần tử: phần tử bị hạ xuống dưới sàn được cộng bước trước (nếu còn bước). */
  floors?: readonly number[],
): { rounded: Yen[]; residual: Yen } {
  const lows = values.map((v) => (v > 0 ? Math.floor(v / step) * step : 0));
  const total = values.reduce((a, v) => a + Math.max(0, v), 0);
  const base = lows.reduce((a, b) => a + b, 0);
  let units = Math.floor((total - base) / step);
  const order = values
    .map((v, i) => ({
      i,
      rem: Math.max(0, v) - lows[i]!,
      below: floors !== undefined && lows[i]! < (floors[i] ?? 0) ? 1 : 0,
      key: keys[i] ?? String(i),
    }))
    .filter((x) => x.rem > 0)
    .sort(
      (a, b) => b.below - a.below || b.rem - a.rem || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
  const out = [...lows];
  for (const x of order) {
    if (units <= 0) break;
    out[x.i] = out[x.i]! + step;
    units -= 1;
  }
  const sum = out.reduce((a, b) => a + b, 0);
  return { rounded: out.map((v) => yen(v)), residual: yen(total - sum) };
}
