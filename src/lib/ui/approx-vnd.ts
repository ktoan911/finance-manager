import { formatMoney } from "@/domain/money";

/**
 * D30 · quy đổi phụ ≈ ₫ (UX đề xuất thêm 7): sổ ở JPY, người dùng bật hiện "≈ x ₫" nhỏ cạnh các số
 * chính theo tỷ giá tự nhập. Chỉ để tham khảo: không đổi số trong sổ; lưu trên Turso ở khóa tùy
 * chọn `approx-vnd` (D34), dùng chung mọi thiết bị. Tỷ giá là phân số nguyên `num/den` = số ₫ cho 1 ¥ (giống D18).
 */
export interface ApproxVndPref {
  enabled: boolean;
  num: number;
  den: number;
}

export const APPROX_VND_STORAGE_KEY = "so-tien:approx-vnd";
/** Sự kiện cùng tab (sự kiện `storage` chỉ bắn ở tab khác). */
export const APPROX_VND_EVENT = "so-tien:approx-vnd-change";

const MAX_PART = 1_000_000_000;

function validPart(n: unknown): n is number {
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 && n <= MAX_PART;
}

/** Đọc chuỗi đã lưu; hỏng hoặc thiếu → null (coi như tắt). */
export function parseApproxVndPref(raw: string | null): ApproxVndPref | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<ApproxVndPref>;
    if (typeof v.enabled !== "boolean" || !validPart(v.num) || !validPart(v.den)) return null;
    return { enabled: v.enabled, num: v.num, den: v.den };
  } catch {
    return null;
  }
}

/** Làm tròn gần nhất về bội của `step` (nửa → ra xa 0), tính bằng BigInt để không tràn. */
function roundTo(numerator: bigint, denominator: bigint, step: bigint): bigint {
  const neg = numerator < BigInt(0);
  const abs = neg ? -numerator : numerator;
  const unit = denominator * step;
  const q = (abs * BigInt(2) + unit) / (unit * BigInt(2));
  const out = q * step;
  return neg ? -out : out;
}

/**
 * Số ₫ xấp xỉ của `amountJpy`: ≥ 1.000.000 ₫ làm tròn đến 10.000 ₫, ≥ 10.000 ₫ đến 1.000 ₫, nhỏ hơn
 * đến 100 ₫ (đủ để "nghĩ theo hai đơn vị", không giả vờ chính xác).
 */
export function approxVndAmount(amountJpy: number, rate: { num: number; den: number }): number {
  const n = BigInt(Math.trunc(amountJpy)) * BigInt(rate.num);
  const d = BigInt(rate.den);
  const exact = n / d;
  const mag = exact < BigInt(0) ? -exact : exact;
  const step =
    mag >= BigInt(1_000_000) ? BigInt(10_000) : mag >= BigInt(10_000) ? BigInt(1_000) : BigInt(100);
  return Number(roundTo(n, d, step));
}

/** "≈ 5.100.000 ₫"; null khi không định dạng được (vượt giới hạn tiền D3). */
export function formatApproxVnd(
  amountJpy: number,
  rate: { num: number; den: number },
): string | null {
  try {
    return `≈ ${formatMoney(approxVndAmount(amountJpy, rate), "VND")}`;
  } catch {
    return null;
  }
}

/**
 * Tỷ giá gợi ý từ lịch sử đổi đơn vị (D18, mới nhất trước): lần quy đổi JPY→VND dùng nguyên
 * `num/den`; VND→JPY thì đảo ngược. Không có → null.
 */
export function suggestRateFromHistory(
  history: readonly {
    from: string;
    to: string;
    mode: string;
    rateNum: number | null;
    rateDen: number | null;
  }[],
): { num: number; den: number } | null {
  for (const h of history) {
    if (h.mode !== "convert" || !h.rateNum || !h.rateDen) continue;
    if (h.from === "JPY" && h.to === "VND") return { num: h.rateNum, den: h.rateDen };
    if (h.from === "VND" && h.to === "JPY") return { num: h.rateDen, den: h.rateNum };
  }
  return null;
}

/** Hiển thị tỷ giá cho ô nhập: 170 → "170", 341/2 → "170,5" (tối đa 6 chữ số lẻ). */
export function rateToText(rate: { num: number; den: number }): string {
  const value = rate.num / rate.den;
  return value
    .toFixed(6)
    .replace(/\.?0+$/, "")
    .replace(".", ",");
}
