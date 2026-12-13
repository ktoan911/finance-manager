import type { AlertThresholdVM, AlertVM } from "@/contracts/wave3";
import { formatYen } from "@/domain/money";

export function scopeLabel(t: AlertThresholdVM): string {
  if (t.scope === "total") return "Toàn bộ ngân sách";
  if (t.scope === "cashflow") return "Số dư thấp nhất dự kiến";
  return t.category?.name ?? "Danh mục";
}

export function thresholdLabel(t: AlertThresholdVM): string {
  return t.thresholdType === "percent" ? `${t.value}%` : formatYen(t.value);
}

export const LEVEL_LABELS: Record<AlertVM["level"], string> = {
  below: "Chưa đạt ngưỡng",
  reached: "Đã đạt ngưỡng",
  exceeded: "Đã vượt ngưỡng",
};

/** Câu cảnh báo theo copy-vi-wave3 "Cảnh báo". */
export function alertSentence(a: AlertVM): string {
  const t = a.threshold;
  const who = scopeLabel(t);
  if (a.unsupportedReason === "limit_not_positive") {
    return "Hạn mức hiện tại chưa dương. Chọn ngưỡng theo số tiền để nhận cảnh báo.";
  }
  if (t.scope === "cashflow") {
    const low = a.lowestProjected;
    return low
      ? `Số dư thấp nhất dự kiến ${formatYen(low.balance)} ngày ${low.date.slice(8, 10)}/${low.date.slice(5, 7)}, ngưỡng ${formatYen(t.value)}.`
      : `Số dư thấp nhất dự kiến chưa xuống dưới ${formatYen(t.value)}.`;
  }
  if (t.thresholdType === "percent" && a.adjustedLimit !== null) {
    return `${who} đã chi ${formatYen(a.spent)} / ${formatYen(a.adjustedLimit)}, ${a.level === "below" ? "chưa đạt" : a.level === "exceeded" ? "vượt" : "đạt"} ngưỡng ${t.value}%.`;
  }
  return `${who} đã chi ${formatYen(a.spent)}, ${a.level === "below" ? "chưa đạt" : a.level === "exceeded" ? "vượt" : "đạt"} ngưỡng ${formatYen(t.value)}.`;
}
