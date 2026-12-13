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

// ---------------------------------------------------------------------------
// Đơn vị tiền (D18): một đơn vị cho cả ứng dụng, JPY hoặc VND, đều không có phần lẻ.
// ---------------------------------------------------------------------------

export const CURRENCIES = ["JPY", "VND"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "JPY";

export function isCurrency(value: unknown): value is Currency {
  return typeof value === "string" && (CURRENCIES as readonly string[]).includes(value);
}

/** Khoảng trắng không ngắt (U+00A0) trước ký hiệu ₫. */
export const NBSP = "\u00A0";

/** Ký hiệu hiển thị: JPY `¥` đứng trước số, VND `₫` đứng sau số (cách bằng NBSP). */
export const CURRENCY_SYMBOL: Record<Currency, string> = { JPY: "¥", VND: "₫" };

export type FormatMoneyOptions = FormatYenOptions;

/**
 * Mặc định gắn theo đơn vị (D18), chỉ là gợi ý: người dùng sửa được.
 * - `savingsTaxProfile`: loại hồ sơ thuế lãi tiết kiệm (`kind` của `TaxProfile` ở
 *   src/domain/savings): JPY → `japan` (20,315 %); VND → `exempt` (lãi tiền gửi ở Việt Nam hiện
 *   không chịu thuế TNCN).
 * - `exampleAmount`: số dùng cho ví dụ/placeholder hợp với đơn vị.
 */
export const CURRENCY_DEFAULTS: Record<
  Currency,
  { savingsTaxProfile: "japan" | "exempt"; savingsTaxLabel: string; exampleAmount: number }
> = {
  JPY: {
    savingsTaxProfile: "japan",
    savingsTaxLabel: "Thuế lãi tiền gửi Nhật Bản 20,315 %",
    exampleAmount: 500,
  },
  VND: {
    savingsTaxProfile: "exempt",
    savingsTaxLabel: "Không chịu thuế (lãi tiền gửi ở Việt Nam hiện không chịu thuế TNCN)",
    exampleAmount: 50_000,
  },
};

/** Loại hồ sơ thuế lãi tiết kiệm mặc định cho đơn vị (D18). */
export function defaultSavingsTaxProfile(currency: Currency): "japan" | "exempt" {
  return CURRENCY_DEFAULTS[currency].savingsTaxProfile;
}

/**
 * Định dạng tiền theo đơn vị (D18). Mọi chỗ hiển thị tiền đi qua hàm này.
 * - JPY: `¥36.000`, `−¥4.000`, `+¥4.000`.
 * - VND: `36.000 ₫`, `−4.000 ₫`, `+4.000 ₫` (khoảng trắng không ngắt trước ₫).
 * `symbol: false` chỉ trả phần số (`36.000`). UI đặt trong phần tử `tabular-nums`.
 */
export function formatMoney(
  amount: Yen | number,
  currency: Currency,
  options: FormatMoneyOptions = {},
): string {
  const value = yen(amount);
  const { sign = "auto", symbol = true } = options;
  const digits = groupThousands(Math.abs(value));
  const body = !symbol
    ? digits
    : currency === "VND"
      ? `${digits}${NBSP}${CURRENCY_SYMBOL.VND}`
      : `${CURRENCY_SYMBOL.JPY}${digits}`;
  if (sign === "never" || value === 0) return body;
  if (value < 0) return `${MINUS_SIGN}${body}`;
  return sign === "always" ? `+${body}` : body;
}

/**
 * `formatYen(36000)` → `¥36.000`, `formatYen(-4000)` → `−¥4.000`.
 * Wrapper JPY của `formatMoney` (giữ cho code cũ; code mới dùng `formatMoney` với currency).
 */
export function formatYen(amount: Yen | number, options: FormatYenOptions = {}): string {
  return formatMoney(amount, "JPY", options);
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

/** Ký hiệu/đơn vị được bỏ qua khi đọc, theo từng đơn vị tiền. */
const INPUT_SYMBOLS: Record<Currency, { prefix: RegExp; suffix: RegExp }> = {
  JPY: { prefix: /^[¥\uFFE5\\]/, suffix: /(円|yen|JPY)$/i },
  VND: { prefix: /^(₫|đ|Đ|VND)/i, suffix: /(₫|đ|Đ|vnđ|VNĐ|vnd|VND)$/i },
};

/**
 * Đọc số tiền người dùng gõ theo đơn vị (D18). Chấp nhận `36000`, `36.000`, `36,000`, chữ số
 * full-width và khoảng trắng thừa, cùng ký hiệu của đơn vị:
 * - JPY: `¥36.000`, `￥36,000`, `36.000円`;
 * - VND: `36.000 ₫`, `36.000đ`, `36.000 VND`.
 * Ký hiệu của đơn vị khác là không hợp lệ. Dấu `.` và `,` chỉ là dấu nhóm nghìn (không có phần
 * lẻ), nên `36.5` là không hợp lệ.
 */
export function parseMoneyInput(
  input: string,
  currency: Currency,
  options: ParseYenOptions = {},
): ParseYenResult {
  let s = normalizeWidth(input)
    .replace(/[\s 　]/g, "")
    .replace(/[−‒–—]/g, "-");
  if (s === "") return { ok: false, error: "empty" };

  let negative = false;
  let sawSign = false;
  if (s.startsWith("-") || s.startsWith("+")) {
    negative = s.startsWith("-");
    sawSign = true;
    s = s.slice(1);
  }
  const sym = INPUT_SYMBOLS[currency];
  s = s.replace(sym.prefix, "").replace(sym.suffix, "");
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

/**
 * Đọc số tiền JPY (wrapper của `parseMoneyInput(input, "JPY")`). Chấp nhận:
 * `36000`, `36.000`, `36,000`, `¥36.000`, `￥36,000`, `36.000円`, `３６０００`, khoảng trắng thừa.
 */
export function parseYenInput(input: string, options: ParseYenOptions = {}): ParseYenResult {
  return parseMoneyInput(input, "JPY", options);
}

// ---------------------------------------------------------------------------
// Quy đổi theo tỷ giá (D18): phân số nguyên, làm tròn half-even
// ---------------------------------------------------------------------------

/**
 * `amount × rateNum / rateDen`, làm tròn gần nhất, nửa về số chẵn (banker's rounding). Tính bằng
 * BigInt nên không mất chính xác. `rateNum`, `rateDen` là số nguyên dương an toàn.
 * Kết quả vượt giới hạn D3 → `YenRangeError`.
 */
export function convertHalfEven(amount: Yen | number, rateNum: number, rateDen: number): Yen {
  if (
    !Number.isSafeInteger(rateNum) ||
    rateNum <= 0 ||
    !Number.isSafeInteger(rateDen) ||
    rateDen <= 0
  )
    throw new RangeError(`Tỷ giá phải là phân số nguyên dương: ${rateNum}/${rateDen}`);
  const a = BigInt(yen(amount));
  const num = a * BigInt(rateNum);
  const den = BigInt(rateDen);
  const neg = num < BigInt(0);
  const abs = neg ? -num : num;
  let q = abs / den;
  const r = abs % den;
  const twice = r * BigInt(2);
  if (twice > den || (twice === den && q % BigInt(2) === BigInt(1))) q += BigInt(1);
  const out = neg ? -q : q;
  if (out > BigInt(MAX_ABS_YEN) || out < -BigInt(MAX_ABS_YEN)) throw new YenRangeError(String(out));
  return yen(Number(out));
}

/** Không quy đổi nhóm được mà vẫn giữ mọi phần tử ≥ 0 và đúng tổng (R6-1). */
export class GroupConversionError extends RangeError {
  constructor(message: string) {
    super(message);
    this.name = "GroupConversionError";
  }
}

/**
 * Quy đổi một nhóm số tiền **không âm** sao cho tổng mới = `target` (mặc định
 * `convertHalfEven(tổng gốc)`) và **mọi phần tử vẫn ≥ 0** (R6-1, D18).
 *
 * Phương pháp phần dư lớn nhất (Hamilton): mỗi phần tử lấy phần nguyên của `x × rateNum / rateDen`,
 * phần còn thiếu được cộng từng đơn vị vào các phần tử có phần lẻ lớn nhất (bằng nhau thì phần tử
 * đứng trước). Nếu `target` nhỏ hơn tổng phần nguyên (chỉ xảy ra khi `target` được chỉ định), trừ
 * từng đơn vị ở phần tử có phần lẻ nhỏ nhất mà còn > 0. Nhóm toàn số ≤ 0 được xử lý đối xứng.
 * Không đạt được (nhóm lẫn dấu, hoặc `target` trái dấu/không đủ) → `GroupConversionError`.
 */
export function convertGroupHalfEven(
  parts: readonly (Yen | number)[],
  rateNum: number,
  rateDen: number,
  target?: Yen | number,
): Yen[] {
  if (parts.length === 0) return [];
  // Kiểm tỷ giá (cùng thông điệp với convertHalfEven).
  convertHalfEven(0, rateNum, rateDen);
  for (const p of parts) yen(p);
  const negative = parts.some((p) => p < 0);
  if (negative && parts.some((p) => p > 0))
    throw new GroupConversionError("Nhóm số tiền lẫn dấu không quy đổi theo nhóm được");
  const sign = negative ? -1 : 1;
  const abs = parts.map((p) => BigInt(Math.abs(p)));
  const num = BigInt(rateNum);
  const den = BigInt(rateDen);
  const total = parts.reduce<number>((acc, x) => acc + x, 0);
  const goalSigned = target ?? convertHalfEven(total, rateNum, rateDen);
  yen(goalSigned);
  const goal = sign * goalSigned;
  if (goal < 0) throw new GroupConversionError("Tổng mục tiêu trái dấu với các phần tử");

  const floors = abs.map((a) => (a * num) / den);
  const rems = abs.map((a) => (a * num) % den);
  const out = floors.map((f) => Number(f));
  let diff = goal - out.reduce((acc, x) => acc + x, 0);
  const order = parts.map((_, i) => i);
  if (diff > 0) {
    // Phần lẻ lớn nhất trước; nhận nhiều vòng nếu `target` lớn hơn tổng phần trần.
    order.sort((a, b) => (rems[b]! > rems[a]! ? 1 : rems[b]! < rems[a]! ? -1 : a - b));
    for (let k = 0; diff > 0; k++, diff--) out[order[k % order.length]!]! += 1;
  } else if (diff < 0) {
    order.sort((a, b) => (rems[a]! > rems[b]! ? 1 : rems[a]! < rems[b]! ? -1 : a - b));
    while (diff < 0) {
      const before = diff;
      for (const i of order) {
        if (diff === 0) break;
        if (out[i]! > 0) {
          out[i]! -= 1;
          diff++;
        }
      }
      if (diff === before)
        throw new GroupConversionError("Tổng mục tiêu nhỏ hơn mức các phần tử còn giữ được ≥ 0");
    }
  }
  return out.map((x) => yen(sign * x));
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
