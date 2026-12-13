import { formatMoney, type Currency } from "@/domain/money";

/** Nhãn trạng thái theo người (copy-vi-wave3 "Nhận lại"). Còn cần nhận âm = đã trả dư, cần trả lại. */
export function personStatus(
  owed: number,
  received: number,
  outstanding: number,
  name?: string,
  currency: Currency = "JPY",
): string {
  if (outstanding < 0)
    return `Cần trả lại cho ${name ?? "người này"} ${formatMoney(-outstanding, currency)}`;
  if (owed === 0 && received === 0) return "Chưa có khoản";
  if (outstanding === 0) return "Đã nhận đủ";
  if (received > 0) return "Đã nhận một phần";
  return "Còn cần nhận";
}
