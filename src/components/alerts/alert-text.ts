import type { AlertThresholdVM, AlertVM } from "@/contracts/wave3";
import { formatMoney, type Currency } from "@/domain/money";

export function scopeLabel(t: AlertThresholdVM): string {
  if (t.scope === "total") return "Toàn bộ ngân sách";
  if (t.scope === "cashflow") return "Số dư thấp nhất dự kiến";
  return t.category?.name ?? "Danh mục";
}

export function thresholdLabel(t: AlertThresholdVM, currency: Currency = "JPY"): string {
  return t.thresholdType === "percent" ? `${t.value}%` : formatMoney(t.value, currency);
}

export const LEVEL_LABELS: Record<AlertVM["level"], string> = {
  below: "Chưa đạt ngưỡng",
  reached: "Đã đạt ngưỡng",
  exceeded: "Đã vượt ngưỡng",
};

/** Câu cảnh báo theo copy-vi-wave3 "Cảnh báo". */
export function alertSentence(a: AlertVM, currency: Currency = "JPY"): string {
  const t = a.threshold;
  const who = scopeLabel(t);
  if (a.unsupportedReason === "limit_not_positive") {
    return "Hạn mức hiện tại chưa dương. Chọn ngưỡng theo số tiền để nhận cảnh báo.";
  }
  if (t.scope === "cashflow") {
    const low = a.lowestProjected;
    return low
      ? `Số dư thấp nhất dự kiến ${formatMoney(low.balance, currency)} ngày ${low.date.slice(8, 10)}/${low.date.slice(5, 7)}, ngưỡng ${formatMoney(t.value, currency)}.`
      : `Số dư thấp nhất dự kiến chưa xuống dưới ${formatMoney(t.value, currency)}.`;
  }
  if (t.thresholdType === "percent" && a.adjustedLimit !== null) {
    return `${who} đã chi ${formatMoney(a.spent, currency)} / ${formatMoney(a.adjustedLimit, currency)}, ${a.level === "below" ? "chưa đạt" : a.level === "exceeded" ? "vượt" : "đạt"} ngưỡng ${t.value}%.`;
  }
  return `${who} đã chi ${formatMoney(a.spent, currency)}, ${a.level === "below" ? "chưa đạt" : a.level === "exceeded" ? "vượt" : "đạt"} ngưỡng ${formatMoney(t.value, currency)}.`;
}
