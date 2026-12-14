import type { BudgetLineVM } from "@/contracts";

/**
 * Thanh ngang đã chi / hạn mức sau điều chỉnh: phần trong hạn mức `--chart-1`; phần vượt có
 * vạch phân cách, kẻ sọc, `--over-budget` và nhãn "Vượt ¥…" (charts.md).
 */
export function BudgetBar({
  line,
}: {
  line: Pick<BudgetLineVM, "adjustedLimit" | "spent" | "remaining">;
}) {
  const limit = Math.max(line.adjustedLimit, 0);
  const spent = Math.max(line.spent, 0);
  const scale = Math.max(limit, spent, 1);
  const within = Math.min(spent, limit);
  const over = Math.max(spent - limit, 0);
  return (
    <div
      className="relative flex h-2.5 w-full overflow-hidden rounded-full bg-muted"
      aria-hidden="true"
    >
      <div className="h-full bg-chart-1" style={{ width: `${(within / scale) * 100}%` }} />
      {over > 0 ? (
        <div
          className="stripes-over h-full border-l-2 border-card"
          style={{ width: `${(over / scale) * 100}%` }}
        />
      ) : null}
    </div>
  );
}
