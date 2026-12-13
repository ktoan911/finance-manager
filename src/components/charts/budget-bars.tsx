import Link from "next/link";
import type { BudgetLineVM } from "@/contracts";
import { formatMoney, type Currency } from "@/domain/money";
import { budgetStatusText } from "@/lib/ui/budget-status";
import { cn } from "@/lib/utils";

const TONE_TEXT = {
  ok: "text-muted-foreground",
  warn: "text-warning",
  over: "text-over-budget",
  muted: "text-muted-foreground",
} as const;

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

/** Danh sách "Ngân sách theo danh mục" trên Tổng quan. `spentHref` mở Giao dịch đã lọc. */
export function BudgetBarList({
  lines,
  currency,
  spentHref,
}: {
  lines: BudgetLineVM[];
  /** D18: rendered từ Server Component nên nhận đơn vị qua props (không dùng hook). */
  currency: Currency;
  spentHref: (categoryId: string) => string;
}) {
  return (
    <ul className="flex flex-col divide-y divide-border">
      {lines.map((line) => {
        const status = budgetStatusText(line, currency);
        return (
          <li key={line.category.id} className="flex flex-col gap-1.5 py-2.5 first:pt-0 last:pb-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{line.category.name}</span>
              <span className={cn("num text-sm font-semibold", TONE_TEXT[status.tone])}>
                {status.text}
              </span>
            </div>
            <BudgetBar line={line} />
            {/* UI-5: cả dòng "Đã chi … / …" là vùng bấm ≥ 44 px. */}
            <Link
              href={spentHref(line.category.id)}
              className="-mx-1 flex min-h-11 items-center rounded-md px-1 type-caption font-medium text-muted-foreground hover:bg-muted/60 [&:hover_.amt]:underline [&:focus-visible_.amt]:underline"
            >
              <span>
                Đã chi{" "}
                <span className="amt num font-semibold text-foreground underline-offset-4">
                  {formatMoney(line.spent, currency)}
                </span>{" "}
                / <span className="num">{formatMoney(line.adjustedLimit, currency)}</span>
                <span className="sr-only"> · {line.category.name}, xem giao dịch</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Bảng tương đương cho thanh ngân sách. */
export function BudgetBarTable({ lines, currency }: { lines: BudgetLineVM[]; currency: Currency }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">Ngân sách theo danh mục</caption>
        <thead className="bg-muted">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Danh mục
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Đã chi
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Hạn mức sau điều chỉnh
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Còn lại
            </th>
            <th scope="col" className="px-3 py-2 text-left font-semibold">
              Trạng thái
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.category.id} className="border-t border-border">
              <th scope="row" className="px-3 py-2 text-left font-medium">
                {l.category.name}
              </th>
              <td className="num px-3 py-2 text-right">{formatMoney(l.spent, currency)}</td>
              <td className="num px-3 py-2 text-right">{formatMoney(l.adjustedLimit, currency)}</td>
              <td className={cn("num px-3 py-2 text-right", l.remaining < 0 && "text-over-budget")}>
                {formatMoney(l.remaining, currency)}
              </td>
              <td className="px-3 py-2">{budgetStatusText(l, currency).text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
