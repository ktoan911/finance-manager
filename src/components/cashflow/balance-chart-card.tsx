"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { useMemo } from "react";
import type { BalancePointVM, CashflowMilestoneVM } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { BalanceChart, BalanceLegend, BalanceTable } from "@/components/charts/balance-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { buildBalanceRows } from "@/lib/ui/balance-series";
import { fmtDate } from "@/lib/ui/format";

/** Thẻ "Dòng tiền thực tế và dự báo" (Tổng quan). */
export function BalanceChartCard({
  series,
  today,
  nextPayday,
  lowest,
  milestones,
  title = "Dòng tiền thực tế và dự báo",
  rangeNote,
  className,
}: {
  series: BalancePointVM[];
  today: LocalDate;
  nextPayday: LocalDate;
  lowest: { date: LocalDate; balance: number };
  milestones?: CashflowMilestoneVM[];
  title?: string;
  rangeNote?: React.ReactNode;
  className?: string;
}) {
  const money = useMoney();
  const rows = useMemo(
    () => buildBalanceRows(series, { today, nextPayday, lowestDate: lowest.date, milestones }),
    [series, today, nextPayday, lowest.date, milestones],
  );
  if (rows.length === 0) {
    return (
      <ChartFrame title={title} table={null} className={className}>
        <p className="text-sm text-muted-foreground">Chưa đủ số liệu để dự báo số dư.</p>
      </ChartFrame>
    );
  }
  return (
    <ChartFrame
      title={title}
      className={className}
      summary={
        <>
          {rangeNote ? <span className="block">{rangeNote}</span> : null}
          <span className="num">
            Thấp nhất {fmtDate(lowest.date, today)} · {money.format(lowest.balance)}. Ngày lương{" "}
            {fmtDate(nextPayday, today)}.
          </span>
        </>
      }
      legend={<BalanceLegend />}
      table={<BalanceTable rows={rows} today={today} />}
    >
      <BalanceChart rows={rows} today={today} nextPayday={nextPayday} lowest={lowest} />
    </ChartFrame>
  );
}
