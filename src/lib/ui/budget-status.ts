import type { BudgetLineAmounts } from "@/contracts";
import { formatMoney, type Currency } from "@/domain/money";

/**
 * Nhãn trạng thái có số (copy-vi "Trạng thái có số"; charts.md "Ngân sách và so sánh").
 * Không chỉ dựa vào màu: luôn có chữ + số.
 */
export function budgetStatusText(
  line: Pick<BudgetLineAmounts, "adjustedLimit" | "spent" | "remaining">,
  currency: Currency = "JPY",
): {
  text: string;
  tone: "ok" | "over" | "warn" | "muted";
} {
  if (line.spent < 0)
    return { text: `Hoàn tiền ròng · Còn ${formatMoney(line.remaining, currency)}`, tone: "muted" };
  if (line.adjustedLimit < 0)
    return {
      text: `Hạn mức sau điều chỉnh âm · Vượt ${formatMoney(line.spent - line.adjustedLimit, currency)}`,
      tone: "over",
    };
  if (line.adjustedLimit === 0 && line.spent === 0)
    return { text: "Chưa có hạn mức", tone: "muted" };
  if (line.remaining < 0)
    return { text: `Vượt ${formatMoney(-line.remaining, currency)}`, tone: "over" };
  if (line.adjustedLimit > 0 && line.remaining <= line.adjustedLimit * 0.1) {
    return { text: `Còn ${formatMoney(line.remaining, currency)}`, tone: "warn" };
  }
  return { text: `Còn ${formatMoney(line.remaining, currency)}`, tone: "ok" };
}

/** Sắp danh mục sắp hết/vượt lên đầu (design-spec Tổng quan). */
export function sortByUrgency<T extends Pick<BudgetLineAmounts, "adjustedLimit" | "remaining">>(
  lines: readonly T[],
): T[] {
  const ratio = (l: T) =>
    l.adjustedLimit > 0 ? l.remaining / l.adjustedLimit : l.remaining < 0 ? -Infinity : Infinity;
  return [...lines].sort((a, b) => ratio(a) - ratio(b));
}
