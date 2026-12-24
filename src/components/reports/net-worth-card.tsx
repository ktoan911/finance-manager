"use client";

/**
 * D55: tài sản ròng theo tháng: một đường (cuối mỗi tháng + hôm nay), bảng số liệu tương đương, và
 * phân tích điểm mới nhất (tài khoản, sổ gửi, cho vay, nợ).
 */
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { NetWorthPointVM, NetWorthVM } from "@/contracts";
import { parseLocalDate, type LocalDate } from "@/domain/dates";
import { ChartFrame } from "@/components/charts/chart-frame";
import { useMoney } from "@/components/providers/currency-provider";
import { useMediaQuery } from "@/hooks/use-media-query";
import { fmtDate } from "@/lib/ui/format";
import { axisMoney } from "@/lib/ui/money";
import { cn } from "@/lib/utils";

const COLOR = "var(--chart-1)";

function monthLabel(d: LocalDate, today: LocalDate): string {
  if (d === today) return "Hôm nay";
  const p = parseLocalDate(d);
  return `T${p.month}/${String(p.year).slice(2)}`;
}

export function NetWorthCard({ vm }: { vm: NetWorthVM }) {
  const money = useMoney();
  const small = useMediaQuery("(max-width: 767px)");
  const rows = vm.points.map((p) => ({ ...p, label: monthLabel(p.date, vm.today) }));
  const l = vm.latest;
  const delta = (n: number | null, suffix: string) =>
    n === null ? null : (
      <span
        className={cn("num font-semibold", n > 0 ? "text-positive" : n < 0 ? "text-negative" : "")}
      >
        {money.format(n, { sign: "always" })} {suffix}
      </span>
    );
  const breakdown: { label: string; value: number }[] = [
    { label: "Tiền trong tài khoản", value: l.cash },
    { label: "Sổ gửi", value: l.books },
    { label: "Cho vay chưa thu", value: l.receivable },
    { label: "Nợ (thẻ, khoản vay)", value: -l.debt },
  ];

  return (
    <ChartFrame
      title="Tài sản ròng theo tháng"
      summary={
        <span className="flex flex-col gap-0.5">
          <span>
            Hiện có <strong className="num text-foreground">{money.format(l.net)}</strong>
            {vm.changeSinceLastMonth !== null ? (
              <> · so với cuối tháng trước {delta(vm.changeSinceLastMonth, "")}</>
            ) : null}
          </span>
          {vm.changeOverRange !== null && vm.points.length > 2 ? (
            <span>
              Từ {fmtDate(vm.rangeStart, vm.today)}: {delta(vm.changeOverRange, "")}
            </span>
          ) : null}
        </span>
      }
      table={
        <div className="overflow-x-auto">
          <table className="num w-full min-w-[28rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-1.5 font-medium">
                  Tháng
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Tài khoản
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Sổ gửi
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Cho vay
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Nợ
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Ròng
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} className="border-b border-border last:border-0">
                  <th scope="row" className="py-1.5 text-left font-medium">
                    {r.label}
                  </th>
                  <td className="py-1.5 text-right">{money.format(r.cash)}</td>
                  <td className="py-1.5 text-right">{money.format(r.books)}</td>
                  <td className="py-1.5 text-right">{money.format(r.receivable)}</td>
                  <td className="py-1.5 text-right">{money.format(-r.debt)}</td>
                  <td className="py-1.5 text-right font-semibold">{money.format(r.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
    >
      <div className="h-56 w-full lg:h-72" aria-hidden="true" data-testid="net-worth-chart">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={rows}
            margin={{ top: 12, right: 12, bottom: 0, left: 4 }}
            accessibilityLayer={false}
          >
            <CartesianGrid stroke="var(--border)" vertical={false} />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={{ stroke: "var(--border)" }}
              interval="preserveStartEnd"
              minTickGap={small ? 24 : 12}
            />
            <YAxis
              tickFormatter={(v: number) => axisMoney(v, small, money.currency)}
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
              tickLine={false}
              axisLine={false}
              width={small ? 80 : 92}
              tickCount={small ? 4 : 5}
            />
            <ReferenceLine y={0} stroke="var(--input)" strokeWidth={1.5} />
            <Tooltip
              cursor={{ stroke: "var(--input)", strokeWidth: 1 }}
              content={(props: TooltipContentProps) => {
                const row = props.payload?.[0]?.payload as
                  | (NetWorthPointVM & { label: string })
                  | undefined;
                if (!props.active || !row) return null;
                return (
                  <div className="num rounded-lg border border-border bg-card p-2 text-xs shadow-md">
                    <p className="font-semibold">
                      {row.date === vm.today ? "Hôm nay" : fmtDate(row.date, vm.today)}
                    </p>
                    <p>Ròng {money.format(row.net)}</p>
                    <p className="text-muted-foreground">
                      Tài khoản {money.format(row.cash)} · Sổ {money.format(row.books)}
                      {row.receivable ? ` · Cho vay ${money.format(row.receivable)}` : ""}
                      {row.debt ? ` · Nợ ${money.format(-row.debt)}` : ""}
                    </p>
                  </div>
                );
              }}
            />
            <Line
              type="linear"
              dataKey="net"
              name="Tài sản ròng"
              stroke={COLOR}
              strokeWidth={2}
              dot={{ r: 4, fill: COLOR, stroke: "var(--card)", strokeWidth: 2 }}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
            />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <dl
        className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4"
        data-testid="net-worth-breakdown"
      >
        {breakdown.map((b) => (
          <div key={b.label} className="min-w-0 rounded-lg bg-muted p-2">
            <dt className="text-xs text-muted-foreground">{b.label}</dt>
            <dd className="num font-semibold">{money.format(b.value)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">
        Quỹ mục tiêu và Tiết kiệm tự do nằm trong tiền tài khoản nên không cộng thêm. Sổ gửi tính
        theo giá trị (gốc + lãi sau thuế) ngày đó.
      </p>
    </ChartFrame>
  );
}
