/**
 * Tiền JPY (D3): luôn là số nguyên yên, trong phạm vi an toàn ±1.000.000.000.000.
 *
 * `Yen` là kiểu "có nhãn" (branded): chỉ có được qua `yen()`, `parseYenInput()`,
 * các phép `addYen`/`subYen`/`sumYen`… hoặc schema Zod trong `src/contracts`.
 * Nhờ vậy mọi giá trị tiền đều đã qua kiểm tra phạm vi ít nhất một lần.
 */

declare const yenBrand: unique symbol;

/** Số nguyên yên đã kiểm tra phạm vi. Có thể âm (số dư, chênh lệch, thiếu hụt). */
export type Yen = number & { readonly [yenBrand]: true };

/** Giới hạn tuyệt đối theo D3. */
export const MAX_ABS_YEN = 1_000_000_000_000;

export const ZERO_YEN = 0 as Yen;

/** `true` nếu `value` là số nguyên an toàn và |value| ≤ 1e12. */
export function isYen(value: unknown): value is Yen {
  return typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_ABS_YEN;
}

export class YenRangeError extends RangeError {
  constructor(value: unknown) {
    super(`Số tiền không hợp lệ (cần số nguyên trong ±${MAX_ABS_YEN}): ${String(value)}`);
    this.name = "YenRangeError";
  }
}

/** Kiểm tra và gắn nhãn `Yen`. Ném `YenRangeError` nếu không hợp lệ. `-0` được chuẩn hóa thành `0`. */
export function yen(value: number): Yen {
  if (!isYen(value)) throw new YenRangeError(value);
  return (value === 0 ? 0 : value) as Yen;
}

export function addYen(a: Yen, b: Yen): Yen {
  return yen(a + b);
}

export function subYen(a: Yen, b: Yen): Yen {
  return yen(a - b);
}

export function negYen(a: Yen): Yen {
  return yen(-a);
}

export function absYen(a: Yen): Yen {
  return yen(Math.abs(a));
}

/** Tổng có kiểm tra phạm vi sau mỗi bước cộng. */
export function sumYen(values: Iterable<Yen>): Yen {
  let total = 0;
  for (const v of values) {
    total += v;
    if (!isYen(total)) throw new YenRangeError(total);
  }
  return yen(total);
}

export function minYen(a: Yen, b: Yen): Yen {
  return a <= b ? a : b;
}

export function maxYen(a: Yen, b: Yen): Yen {
  return a >= b ? a : b;
}

// ---------------------------------------------------------------------------
// Hiển thị
// ---------------------------------------------------------------------------

/** Dấu trừ dùng khi hiển thị (U+2212), không phải gạch nối. */
export const MINUS_SIGN = "−";

export interface FormatYenOptions {
  /**
   * - `auto` (mặc định): chỉ hiện dấu khi âm → `−¥4.000`.
   * - `always`: hiện cả dấu dương → `+¥4.000`, `−¥4.000`, `¥0`.
   * - `never`: luôn hiện trị tuyệt đối → `¥4.000`.
   */
  sign?: "auto" | "always" | "never";
  /** Bỏ ký hiệu ¥ (ví dụ trong ô nhập). */
  symbol?: boolean;
}

/** Nhóm nghìn bằng dấu chấm (D3): 1234567 → "1.234.567". */
export function groupThousands(absInteger: number): string {
  return String(absInteger).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/**
 * `formatYen(36000)` → `¥36.000`, `formatYen(-4000)` → `−¥4.000`.
 * UI nên đặt kết quả trong phần tử có `tabular-nums`.
 */
export function formatYen(amount: Yen | number, options: FormatYenOptions = {}): string {
  const value = yen(amount);
  const { sign = "auto", symbol = true } = options;
  const body = `${symbol ? "¥" : ""}${groupThousands(Math.abs(value))}`;
  if (sign === "never" || value === 0) return body;
  if (value < 0) return `${MINUS_SIGN}${body}`;
  return sign === "always" ? `+${body}` : body;
}

// ---------------------------------------------------------------------------
// Nhập liệu
// ---------------------------------------------------------------------------

export type ParseYenError = "empty" | "invalid" | "negative" | "out_of_range";

export type ParseYenResult = { ok: true; value: Yen } | { ok: false; error: ParseYenError };

export interface ParseYenOptions {
  /** Cho phép số âm ("-4000", "−4.000"). Mặc định `false`. */
  allowNegative?: boolean;
}

/** Chuyển chữ số/ký hiệu full-width (０-９, ，．￥－＋) sang ASCII. */
function normalizeWidth(input: string): string {
  return input.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

/**
 * Đọc số tiền người dùng gõ. Chấp nhận:
 * `36000`, `36.000`, `36,000`, `¥36.000`, `￥36,000`, `36.000円`, `３６０００`, khoảng trắng thừa.
 * Dấu `.` và `,` chỉ được hiểu là dấu nhóm nghìn (JPY không có phần lẻ), nên `36.5` là không hợp lệ.
 */
export function parseYenInput(input: string, options: ParseYenOptions = {}): ParseYenResult {
  let s = normalizeWidth(input)
    .replace(/[\s 　]/g, "")
    .replace(/[−‒–—]/g, "-");
  if (s === "") return { ok: false, error: "empty" };

  let negative = false;
  let sawSign = false;
  if (s.startsWith("-") || s.startsWith("+")) {
    negative = s.startsWith("-");
    sawSign = true;
    s = s.slice(1);
  }
  s = s.replace(/^[¥\uFFE5\\]/, "").replace(/(円|yen|JPY)$/i, "");
  // Cho phép dấu đặt sau ký hiệu: "¥-4.000".
  // Chỉ khi chưa có dấu ở đầu: "+-5", "-¥-5" là không hợp lệ (FND-6).
  if (!sawSign && s.startsWith("-")) {
    negative = true;
    s = s.slice(1);
  }
  if (s === "") return { ok: false, error: "invalid" };

  let digits: string;
  if (/^\d+$/.test(s)) {
    digits = s;
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s) || /^\d{1,3}(,\d{3})+$/.test(s)) {
    digits = s.replace(/[.,]/g, "");
  } else {
    return { ok: false, error: "invalid" };
  }

  // Chặn trước khi chuyển số để tránh mất chính xác với chuỗi quá dài.
  if (digits.replace(/^0+/, "").length > 13) return { ok: false, error: "out_of_range" };
  const magnitude = Number(digits);
  if (negative && magnitude !== 0 && !options.allowNegative)
    return { ok: false, error: "negative" };
  const value = negative ? -magnitude : magnitude;
  if (!isYen(value)) return { ok: false, error: "out_of_range" };
  return { ok: true, value: yen(value) };
}

// ---------------------------------------------------------------------------
// Chia nguyên (D3): làm tròn xuống, phần dư dồn vào phần tử cuối
// ---------------------------------------------------------------------------

/**
 * Chia `total` thành `parts` phần nguyên; phần dư dồn vào phần tử cuối.
 * `splitEvenly(10000, 3)` → `[3333, 3333, 3334]`. Tổng luôn bằng `total`.
 * Với `total` âm, chia trên trị tuyệt đối rồi đổi dấu (phần dư vẫn ở cuối).
 */
export function splitEvenly(total: Yen, parts: number): Yen[] {
  if (!Number.isSafeInteger(parts) || parts < 1) {
    throw new RangeError(`Số phần phải là số nguyên ≥ 1: ${parts}`);
  }
  return allocateByWeights(
    total,
    Array.from({ length: parts }, () => 1),
  );
}

/**
 * Chia `total` theo trọng số nguyên không âm (ví dụ 50/30/20).
 * Mỗi phần = floor(|total| × w / Σw); phần dư dồn vào phần tử cuối CÓ trọng số > 0
 * (phần trọng số 0 luôn nhận 0, FND-5).
 * `allocateByWeights(100001, [50, 30, 20])` → `[50000, 30000, 20001]`.
 */
export function allocateByWeights(total: Yen, weights: readonly number[]): Yen[] {
  if (weights.length === 0) throw new RangeError("Cần ít nhất một trọng số");
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) {
      throw new RangeError(`Trọng số phải là số nguyên ≥ 0: ${w}`);
    }
  }
  const weightSum = weights.reduce((a, b) => a + b, 0);
  if (weightSum === 0) throw new RangeError("Tổng trọng số phải > 0");

  const sign = total < 0 ? -1 : 1;
  const abs = BigInt(Math.abs(yen(total)));
  const sum = BigInt(weightSum);
  const shares = weights.map((w) => (abs * BigInt(w)) / sum);
  const allocated = shares.reduce((a, b) => a + b, BigInt(0));
  const lastIndex = weights.findLastIndex((w) => w > 0);
  shares[lastIndex] = (shares[lastIndex] ?? BigInt(0)) + (abs - allocated);
  return shares.map((s) => yen(sign * Number(s)));
}
