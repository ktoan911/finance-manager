"use client";

import { useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { SavingsStrategyVM } from "@/contracts/savings";
import { ChartFrame, LegendSwatch } from "@/components/charts/chart-frame";
import { Button } from "@/components/ui/button";
import { formatDateFullVi } from "@/domain/dates";
import { formatMoney, type Currency } from "@/domain/money";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";

type Mode = "total" | "net" | "withdrawable";
const MODES: { key: Mode; label: string }[] = [
  { key: "total", label: "Tổng và gốc" },
  { key: "net", label: "Lãi ròng" },
  { key: "withdrawable", label: "Rút được" },
];
const STYLE: Record<string, { color: string; dash?: string }> = {
  separate_books: { color: "var(--chart-1)" },
  single_book: { color: "var(--chart-2)", dash: "6 3" },
  ordinary_only: { color: "var(--chart-3)", dash: "2 3" },
  lump_sum: { color: "var(--chart-4)", dash: "10 4" },
};
const PAGE = 12;

function valueOf(m: SavingsStrategyVM["months"][number], mode: Mode): number {
  return mode === "total"
    ? m.balance
    : mode === "net"
      ? m.balance - m.cumulativePrincipal
      : m.withdrawable;
}

/**
 * Biểu đồ theo tháng cho các chiến lược cùng dòng tiền (savings-spec §3): ba chế độ Tổng và gốc /
 * Lãi ròng / Rút được, gốc lũy kế là đường tham chiếu, mỗi chiến lược một màu + mẫu nét + nhãn.
 * "Xem bảng số liệu" dùng cùng chuỗi tháng, lọc theo chiến lược, phân trang trước/sau.
 */
/** Nhãn trục tiền: desktop đủ số, mobile rút gọn "triệu"/"nghìn" (UI-8), theo đơn vị (D18). */
function axisMoney(v: number, compact: boolean, currency: Currency): string {
  if (!compact) return formatMoney(Math.round(v), currency);
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  const fmt = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  const wrap = (body: string) => (currency === "VND" ? `${sign}${body} ₫` : `${sign}¥${body}`);
  if (abs >= 1_000_000_000) return wrap(`${fmt(abs / 1_000_000_000)} tỷ`);
  if (abs >= 1_000_000) return wrap(`${fmt(abs / 1_000_000)} triệu`);
  if (abs >= 1_000) return wrap(`${fmt(Math.round(abs / 1000))} nghìn`);
  return formatMoney(Math.round(v), currency);
}

export function StrategyChart({
  strategies,
  currency,
}: {
  strategies: SavingsStrategyVM[];
  currency: Currency;
}) {
  const formatYen = (v: number) => formatMoney(v, currency);
  const [mode, setMode] = useState<Mode>("total");
  const [filter, setFilter] = useState<string>("all");
  const [page, setPage] = useState(0);
  const isMobile = useMediaQuery("(max-width: 767px)");
  const shown = strategies.filter((s) => s.status === "ranked");
  const first = shown[0];
  if (!first) return null;
  const rows = first.months.map((m, i) => {
    const row: Record<string, number | string> = {
      date: m.date,
      month: m.month,
      principal: m.cumulativePrincipal,
    };
    for (const s of shown) {
      const sm = s.months[i];
      if (sm) row[s.key] = valueOf(sm, mode);
    }
    return row;
  });
  const tableStrategies = filter === "all" ? shown : shown.filter((s) => s.key === filter);
  const pages = Math.max(1, Math.ceil(first.months.length / PAGE));
  const safePage = Math.min(page, pages - 1);
  const slice = first.months.slice(safePage * PAGE, safePage * PAGE + PAGE);

  const TooltipBody = ({ active, payload }: TooltipContentProps) => {
    if (!active || !payload?.length) return null;
    const idx = Number((payload[0]!.payload as { month: number }).month);
    return (
      <div className="min-w-56 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
        <p className="num mb-1 font-semibold">
          Tháng {idx} · {formatDateFullVi(first.months[idx]!.date)}
        </p>
        {shown.map((s) => {
          const m = s.months[idx];
          if (!m) return null;
          return (
            <dl key={s.key} className="mt-1 grid grid-cols-[1fr_auto] gap-x-4">
              <dt className="col-span-2 font-semibold">{s.label}</dt>
              <dt className="text-muted-foreground">Gốc</dt>
              <dd className="num text-right">{formatYen(m.cumulativePrincipal)}</dd>
              <dt className="text-muted-foreground">Lãi trước thuế · Thuế</dt>
              <dd className="num text-right">
                {formatYen(m.grossInterest)} · {formatYen(m.tax)}
              </dd>
              <dt className="text-muted-foreground">Lãi ròng trong tháng</dt>
              <dd className="num text-right">{formatYen(m.netInterest)}</dd>
              <dt className="text-muted-foreground">Tổng</dt>
              <dd className="num text-right">{formatYen(m.balance)}</dd>
              <dt className="text-muted-foreground">Rút được</dt>
              <dd className="num text-right">{formatYen(m.withdrawable)}</dd>
            </dl>
          );
        })}
      </div>
    );
  };

  const table = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-medium" htmlFor="savings-table-filter">
          Chiến lược
        </label>
        <select
          id="savings-table-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-11 rounded-lg border border-input bg-card px-3 text-base"
        >
          <option value="all">Tất cả</option>
          {shown.map((s) => (
            <option key={s.key} value={s.key}>
              {s.label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={safePage === 0}
            onClick={() => setPage(safePage - 1)}
          >
            Tháng trước
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={safePage >= pages - 1}
            onClick={() => setPage(safePage + 1)}
          >
            Tháng sau
          </Button>
        </div>
      </div>
      <div
        className="overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label="Bảng số liệu theo tháng (cuộn ngang)"
      >
        <table className="w-full text-sm" data-testid="savings-month-table">
          <caption className="sr-only">Bảng số liệu theo tháng</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="py-2 pr-3">
                Tháng
              </th>
              <th scope="col" className="py-2 pr-3">
                Chiến lược
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                Gốc lũy kế
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                Lãi trước thuế
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                Thuế
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                Lãi ròng
              </th>
              <th scope="col" className="py-2 pr-3 text-right">
                Tổng
              </th>
              <th scope="col" className="py-2 text-right">
                Rút được
              </th>
            </tr>
          </thead>
          <tbody>
            {slice.flatMap((m) =>
              tableStrategies.map((s) => {
                const sm = s.months[m.month]!;
                return (
                  <tr key={`${m.month}-${s.key}`} className="border-b border-border/60">
                    <th scope="row" className="num py-1.5 pr-3 font-medium whitespace-nowrap">
                      {formatDateFullVi(sm.date)}
                    </th>
                    <td className="py-1.5 pr-3 whitespace-nowrap">{s.label}</td>
                    <td className="num py-1.5 pr-3 text-right">
                      {formatYen(sm.cumulativePrincipal)}
                    </td>
                    <td className="num py-1.5 pr-3 text-right">{formatYen(sm.grossInterest)}</td>
                    <td className="num py-1.5 pr-3 text-right">{formatYen(sm.tax)}</td>
                    <td className="num py-1.5 pr-3 text-right">{formatYen(sm.netInterest)}</td>
                    <td className="num py-1.5 pr-3 text-right">{formatYen(sm.balance)}</td>
                    <td className="num py-1.5 text-right">{formatYen(sm.withdrawable)}</td>
                  </tr>
                );
              }),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  return (
    <ChartFrame
      title="Biểu đồ theo tháng"
      summary={`${MODES.find((m) => m.key === mode)!.label}: ${shown.length} chiến lược cùng dòng tiền, từ ${formatDateFullVi(first.months[0]!.date)} đến ${formatDateFullVi(first.months.at(-1)!.date)}.`}
      actions={
        <div role="group" aria-label="Chế độ biểu đồ" className="flex flex-wrap gap-1">
          {MODES.map((m) => (
            <Button
              key={m.key}
              type="button"
              size="sm"
              variant={mode === m.key ? "default" : "outline"}
              aria-pressed={mode === m.key}
              onClick={() => setMode(m.key)}
            >
              {m.label}
            </Button>
          ))}
        </div>
      }
      legend={
        <>
          {shown.map((s) => (
            <LegendSwatch
              key={s.key}
              label={s.label}
              color={STYLE[s.key]!.color}
              dashed={Boolean(STYLE[s.key]!.dash)}
            />
          ))}
          {mode === "total" ? (
            <LegendSwatch label="Gốc lũy kế" color="var(--muted-foreground)" dashed />
          ) : null}
        </>
      }
      table={table}
    >
      <div className={cn("h-64 w-full lg:h-80")} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart
            accessibilityLayer={false}
            data={rows}
            margin={{ top: 8, right: 12, bottom: 4, left: 4 }}
          >
            <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="date"
              tickFormatter={(d: string) => `${d.slice(5, 7)}/${d.slice(2, 4)}`}
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
              minTickGap={24}
            />
            <YAxis
              width={isMobile ? 64 : 96}
              tickFormatter={(v: number) => axisMoney(v, isMobile, currency)}
              tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
              domain={["auto", "auto"]}
            />
            <Tooltip content={TooltipBody} />
            {mode === "total" ? (
              <Line
                dataKey="principal"
                stroke="var(--muted-foreground)"
                strokeDasharray="4 4"
                dot={false}
                strokeWidth={1.5}
                isAnimationActive={false}
              />
            ) : null}
            {shown.map((s) => (
              <Line
                key={s.key}
                dataKey={s.key}
                stroke={STYLE[s.key]!.color}
                strokeDasharray={STYLE[s.key]!.dash}
                dot={false}
                strokeWidth={2.5}
                isAnimationActive={false}
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartFrame>
  );
}
