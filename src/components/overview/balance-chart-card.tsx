import type { BalancePointVM } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { formatMoney, type Currency } from "@/domain/money";
import { BalanceChart, BalanceLegend, BalanceTable } from "@/components/charts/balance-chart";
import { ChartFrame } from "@/components/charts/chart-frame";
import { buildBalanceRows } from "@/lib/ui/balance-series";
import { fmtDate } from "@/lib/ui/format";

export function OverviewBalanceChart({
  series,
  today,
  nextPayday,
  lowest,
  currency,
  rangeNote,
}: {
  series: BalancePointVM[];
  today: LocalDate;
  nextPayday: LocalDate;
  lowest: { date: LocalDate; balance: number };
  currency: Currency;
  rangeNote?: string;
}) {
  const rows = buildBalanceRows(series, { today, nextPayday, lowestDate: lowest.date });
  const hasRows = rows.length > 0;
  return (
    <ChartFrame
      title="Dòng tiền thực tế và dự báo"
      className="lg:col-span-8"
      summary={
        hasRows ? (
          <>
            {rangeNote ? <span className="block">{rangeNote}</span> : null}
            <span className="num">
              Thấp nhất {fmtDate(lowest.date, today)} · {formatMoney(lowest.balance, currency)}.
              Ngày lương {fmtDate(nextPayday, today)}.
            </span>
          </>
        ) : null
      }
      legend={hasRows ? <BalanceLegend /> : null}
      table={hasRows ? <BalanceTable rows={rows} today={today} /> : null}
    >
      {hasRows ? (
        <BalanceChart rows={rows} today={today} nextPayday={nextPayday} lowest={lowest} />
      ) : (
        <p className="text-sm text-muted-foreground">Chưa đủ số liệu để dự báo số dư.</p>
      )}
    </ChartFrame>
  );
}
