import Link from "next/link";
import type { CategorySpendComparisonVM } from "@/contracts";
import { formatYen } from "@/domain/money";
import { cn } from "@/lib/utils";

function deltaText(c: CategorySpendComparisonVM): string {
  if (c.delta === 0) return "Bằng kỳ trước";
  const verb = c.delta > 0 ? "Tăng" : "Giảm";
  const pct = c.deltaPct === null ? "" : ` (${Math.abs(c.deltaPct).toLocaleString("vi-VN")}%)`;
  return `${verb} ${formatYen(Math.abs(c.delta))}${pct}`;
}

/**
 * Cặp thanh ngang Kỳ này (`--chart-1`) / Kỳ trước (`--chart-2`, viền đứt), cùng thang và đường 0
 * để hỗ trợ hoàn tiền ròng (charts.md).
 */
export function CategoryComparisonBars({
  items,
  hrefThis,
  hrefPrev,
}: {
  items: CategorySpendComparisonVM[];
  hrefThis: (categoryId: string) => string;
  hrefPrev: (categoryId: string) => string;
}) {
  const max = Math.max(1, ...items.flatMap((c) => [Math.abs(c.current), Math.abs(c.previous)]));
  const hasNegative = items.some((c) => c.current < 0 || c.previous < 0);
  const bar = (v: number, kind: "this" | "prev") => {
    const width = `${(Math.abs(v) / max) * (hasNegative ? 50 : 100)}%`;
    const style = hasNegative
      ? v < 0
        ? { width, right: "50%" }
        : { width, left: "50%" }
      : { width, left: 0 };
    return (
      <div className="relative h-2.5 w-full" aria-hidden="true">
        {hasNegative ? <div className="absolute inset-y-0 left-1/2 w-px bg-input" /> : null}
        <div
          className={cn(
            "absolute inset-y-0 rounded-full",
            kind === "this"
              ? "bg-chart-1"
              : "border-[1.5px] border-dashed border-chart-2 bg-chart-2/25",
          )}
          style={style}
        />
      </div>
    );
  };
  return (
    <ul className="flex flex-col gap-3">
      {items.map((c) => (
        <li key={c.category.id} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="truncate font-medium">{c.category.name}</span>
            <span
              className={cn(
                "num text-sm font-medium",
                c.delta > 0 ? "text-warning" : "text-muted-foreground",
              )}
            >
              {deltaText(c)}
            </span>
          </div>
          <div className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-x-2 gap-y-0.5 text-caption font-medium">
            <span className="text-muted-foreground">Kỳ này</span>
            {bar(c.current, "this")}
            <Link
              href={hrefThis(c.category.id)}
              className="num min-h-6 text-right underline-offset-4 hover:underline"
              aria-label={`${c.category.name} kỳ này ${formatYen(c.current)}, xem giao dịch`}
            >
              {formatYen(c.current)}
            </Link>
            <span className="text-muted-foreground">Kỳ trước</span>
            {bar(c.previous, "prev")}
            <Link
              href={hrefPrev(c.category.id)}
              className="num min-h-6 text-right text-muted-foreground underline-offset-4 hover:underline"
              aria-label={`${c.category.name} kỳ trước ${formatYen(c.previous)}, xem giao dịch`}
            >
              {formatYen(c.previous)}
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CategoryComparisonTable({ items }: { items: CategorySpendComparisonVM[] }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">Chi theo danh mục so với kỳ trước</caption>
        <thead className="bg-muted">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Danh mục
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Chi kỳ này
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Chi kỳ trước
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Chênh lệch
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((c) => (
            <tr key={c.category.id} className="border-t border-border">
              <th scope="row" className="px-3 py-2 text-left font-medium">
                {c.category.name}
              </th>
              <td className="num px-3 py-2 text-right">{formatYen(c.current)}</td>
              <td className="num px-3 py-2 text-right">{formatYen(c.previous)}</td>
              <td className="num px-3 py-2 text-right">
                {formatYen(c.delta, { sign: "always" })}
                {c.deltaPct === null ? (
                  <span className="block text-caption text-muted-foreground">
                    — · Không có mẫu số để tính tỷ lệ.
                  </span>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
