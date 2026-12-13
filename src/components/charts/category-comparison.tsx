"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import type { CategorySpendComparisonVM } from "@/contracts";
import { cn } from "@/lib/utils";

const rowLink =
  "-mx-1 grid min-h-11 grid-cols-[4.5rem_1fr_auto] items-center gap-x-2 rounded-md px-1 hover:bg-muted/60 [&:hover_.amt]:underline [&:focus-visible_.amt]:underline";

function deltaText(c: CategorySpendComparisonVM, money: { format: (n: number) => string }): string {
  if (c.delta === 0) return "Bằng kỳ trước";
  const verb = c.delta > 0 ? "Tăng" : "Giảm";
  const pct = c.deltaPct === null ? "" : ` (${Math.abs(c.deltaPct).toLocaleString("vi-VN")}%)`;
  return `${verb} ${money.format(Math.abs(c.delta))}${pct}`;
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
  const money = useMoney();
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
              {deltaText(c, money)}
            </span>
          </div>
          {/* UI-5: mỗi hàng kỳ là một đích bấm riêng, cao ≥ 44 px. */}
          <div className="flex flex-col type-caption font-medium">
            <Link href={hrefThis(c.category.id)} className={rowLink}>
              <span className="text-muted-foreground">Kỳ này</span>
              {bar(c.current, "this")}
              <span className="amt num text-right underline-offset-4">
                {money.format(c.current)}
              </span>
              <span className="sr-only"> · {c.category.name}, xem giao dịch</span>
            </Link>
            <Link href={hrefPrev(c.category.id)} className={rowLink}>
              <span className="text-muted-foreground">Kỳ trước</span>
              {bar(c.previous, "prev")}
              <span className="amt num text-right text-muted-foreground underline-offset-4">
                {money.format(c.previous)}
              </span>
              <span className="sr-only"> · {c.category.name}, xem giao dịch</span>
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CategoryComparisonTable({ items }: { items: CategorySpendComparisonVM[] }) {
  const money = useMoney();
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
              <td className="num px-3 py-2 text-right">{money.format(c.current)}</td>
              <td className="num px-3 py-2 text-right">{money.format(c.previous)}</td>
              <td className="num px-3 py-2 text-right">
                {money.format(c.delta, { sign: "always" })}
                {c.deltaPct === null ? (
                  <span className="block type-caption text-muted-foreground">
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
