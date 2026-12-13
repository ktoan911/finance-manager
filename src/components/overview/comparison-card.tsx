"use client";

import { useMoney } from "@/components/providers/currency-provider";

import type { CategorySpendComparisonVM, DateRangeVM, TimeFilter } from "@/contracts";
import {
  CategoryComparisonBars,
  CategoryComparisonTable,
} from "@/components/charts/category-comparison";
import { ChartFrame, LegendSwatch } from "@/components/charts/chart-frame";
import { transactionsHref } from "@/lib/ui/drilldown";
import { fmtRange } from "@/lib/ui/format";
import type { LocalDate } from "@/domain/dates";

/** "Chi theo danh mục · So với kỳ trước" với phạm vi từng kỳ và link riêng. */
export function ComparisonCard({
  items,
  thisRange,
  prevRange,
  back,
  today,
  className,
  previousMissing = false,
}: {
  today: LocalDate;
  previousMissing?: boolean;
  items: CategorySpendComparisonVM[];
  thisRange: DateRangeVM;
  prevRange: DateRangeVM;
  back: string;
  className?: string;
}) {
  const money = useMoney();
  const t = (r: DateRangeVM): TimeFilter => ({
    kind: "custom",
    start: r.start,
    endExclusive: r.endExclusive,
  });
  // CP-4: "thiếu dữ liệu" chỉ khi nguồn xác nhận thiếu; kỳ trước đủ dữ liệu mà chi ròng ¥0 thì nói đúng là ¥0.
  const noPrevious = previousMissing;
  const previousZero = !previousMissing && items.length > 0 && items.every((c) => c.previous === 0);
  return (
    <ChartFrame
      title="Chi theo danh mục · So với kỳ trước"
      className={className}
      summary={
        <span className="num">
          Kỳ này {fmtRange(thisRange, today)} · Cùng mốc kỳ trước {fmtRange(prevRange, today)}
        </span>
      }
      legend={
        <>
          <LegendSwatch label="Kỳ này" color="var(--chart-1)" shape="bar" />
          <LegendSwatch label="Kỳ trước" color="var(--chart-2)" shape="bar-outline" />
        </>
      }
      table={<CategoryComparisonTable items={items} />}
    >
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Chưa có giao dịch trong khoảng này.</p>
      ) : (
        <>
          {noPrevious ? (
            <p className="text-sm text-muted-foreground">
              Chưa có dữ liệu kỳ trước cho {fmtRange(prevRange, today)}.
            </p>
          ) : previousZero ? (
            <p className="text-sm text-muted-foreground">Chi ròng kỳ trước là {money.format(0)}.</p>
          ) : null}
          <CategoryComparisonBars
            items={items}
            hrefThis={(id) => transactionsHref({ time: t(thisRange), categoryId: id, back })}
            hrefPrev={(id) => transactionsHref({ time: t(prevRange), categoryId: id, back })}
          />
        </>
      )}
    </ChartFrame>
  );
}
