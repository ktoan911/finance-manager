/**
 * Bố trí trục cho biểu đồ đường theo ngày (D26: sửa chồng chữ ở "Dự báo số dư theo ngày").
 *
 * Recharts tự chọn tick theo `minTickGap` nhưng không biết nhãn dài bao nhiêu, nên nhãn đầu/cuối
 * bị cắt ở mép và nhãn tiền rút gọn bị xuống dòng. Ở đây ta tự tính: bề rộng chữ ước lượng theo
 * cỡ 12 px, tick tiền "đẹp" (1/2/2,5/5 × 10ⁿ) gồm cả 0, tick ngày theo bước đủ rộng để không chạm
 * nhau với nhãn đầu neo trái và nhãn cuối neo phải. Hàm thuần, không phụ thuộc DOM.
 */

/** Ước lượng bề rộng (px) của chuỗi ở cỡ 12 px (Inter, số tabular). */
export function estimateTextWidth(text: string, fontSize = 12): number {
  let w = 0;
  for (const ch of text) {
    if (ch === " " || ch === "." || ch === "," || ch === "·") w += 0.3;
    else if (ch === "/" || ch === "−" || ch === "-") w += 0.42;
    else if (/[0-9]/.test(ch)) w += 0.6;
    else if (/[A-ZĐ¥₫]/.test(ch)) w += 0.68;
    else w += 0.56;
  }
  return Math.ceil(w * fontSize);
}

const NICE = [1, 2, 2.5, 5, 10];

/** Bước "đẹp" ≥ `raw`. */
export function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  for (const n of NICE) {
    if (n * base >= raw - 1e-9) return n * base;
  }
  return 10 * base;
}

/**
 * Tick trục tiền: luôn gồm 0 (đường 0 rõ, trục cho phép số âm — charts.md), tối đa `maxCount`
 * khoảng chia, bao trọn [min, max].
 */
export function moneyTicks(values: readonly number[], maxCount: number): number[] {
  const finite = values.filter((v) => Number.isFinite(v));
  let lo = Math.min(0, ...finite);
  let hi = Math.max(0, ...finite);
  if (hi === lo) hi = lo + 1;
  const segments = Math.max(1, maxCount - 1);
  let step = niceStep((hi - lo) / segments);
  // Số nguyên tiền: bước tối thiểu 1.
  step = Math.max(1, step);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v));
  return ticks;
}

/** Bước ngày ứng viên (ngày). */
const DAY_STEPS = [1, 2, 3, 4, 5, 7, 10, 14, 21, 28, 35, 42, 56, 70, 91, 112, 140, 182, 365];

export interface DateTick<T> {
  value: T;
  index: number;
  label: string;
  anchor: "start" | "middle" | "end";
}

/**
 * Chọn tick cho trục ngày dạng điểm (vị trí i/(n−1) trên vùng vẽ rộng `plotWidth`). Tick đầu
 * neo trái, tick cuối neo phải để không bị cắt; tick giữa cách đều theo bước nhỏ nhất mà các
 * nhãn (ước lượng bề rộng) không chạm nhau, cách tối thiểu `gap` px.
 */
export function pickDateTicks<T>(
  values: readonly T[],
  plotWidth: number,
  label: (value: T, index: number) => string,
  gap = 14,
): DateTick<T>[] {
  const n = values.length;
  if (n === 0 || plotWidth <= 0) return [];
  const make = (i: number, anchor: DateTick<T>["anchor"]): DateTick<T> => ({
    value: values[i] as T,
    index: i,
    label: label(values[i] as T, i),
    anchor,
  });
  if (n === 1) return [make(0, "middle")];
  const x = (i: number) => (plotWidth * i) / (n - 1);
  const span = (t: DateTick<T>): [number, number] => {
    const w = estimateTextWidth(t.label);
    const cx = x(t.index);
    if (t.anchor === "start") return [cx, cx + w];
    if (t.anchor === "end") return [cx - w, cx];
    return [cx - w / 2, cx + w / 2];
  };
  const fits = (ticks: DateTick<T>[]) => {
    for (let k = 1; k < ticks.length; k++) {
      if (span(ticks[k - 1]!)[1] + gap > span(ticks[k]!)[0]) return false;
    }
    return true;
  };
  for (const step of DAY_STEPS) {
    if (step >= n - 1) break;
    const ticks: DateTick<T>[] = [make(0, "start")];
    for (let i = step; i < n - 1; i += step) ticks.push(make(i, "middle"));
    const last = make(n - 1, "end");
    // Bỏ tick giữa cuối cùng nếu nó chạm nhãn cuối (bước không chia hết độ dài).
    while (ticks.length > 1 && span(ticks[ticks.length - 1]!)[1] + gap > span(last)[0]) {
      ticks.pop();
    }
    ticks.push(last);
    if (fits(ticks)) return ticks;
  }
  const ends = [make(0, "start"), make(n - 1, "end")];
  return fits(ends) ? ends : [make(0, "start")];
}
