"use client";

import { useId } from "react";
import {
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from "recharts";
import type { DotItemDotProps } from "recharts/types/util/types";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { LegendSwatch } from "@/components/charts/chart-frame";
import { LowestLabel, PaydayLabel } from "@/components/charts/balance-chart";
import { axisMoney } from "@/lib/ui/money";
import { useMoney, type MoneyApi } from "@/components/providers/currency-provider";
import { useMediaQuery } from "@/hooks/use-media-query";
import { fmtDate } from "@/lib/ui/format";
import type { BalanceRow } from "@/lib/ui/balance-series";
import { cn } from "@/lib/utils";

const COLOR_ACTUAL = "var(--chart-1)";
const COLOR_FORECAST = "var(--forecast)";
const COLOR_AFTER = "var(--chart-2)";

/** Mốc trả thẻ (khoản kế hoạch trả thẻ theo kỳ sao kê) để vẽ ô vuông trên đường dự báo. */
export interface CardPaymentMarker {
  date: LocalDate;
  label: string;
  amount: number;
  href: string;
}

/** Một hàng mở rộng: thêm số "Sau khi mua" khi mô phỏng. */
export type ForecastRow = BalanceRow & {
  after?: number | null;
  cardPayments?: CardPaymentMarker[];
};

function rowMarks(r: ForecastRow, format: MoneyApi["format"]): string[] {
  return [
    r.isToday ? "Hôm nay" : null,
    r.isLowest ? "Thấp nhất" : null,
    r.isPayday ? "Ngày lương" : null,
    ...(r.cardPayments ?? []).map((c) => `Trả thẻ ${format(-Math.abs(c.amount))}`),
    ...r.events.map(
      (e) => `${e.label} ${format(e.amount, { sign: "always" })}${e.overdue ? " · Quá hạn" : ""}`,
    ),
  ].filter((x): x is string => Boolean(x));
}

function TooltipBody({
  row,
  today,
  compare,
}: {
  row: ForecastRow;
  today: LocalDate;
  compare: boolean;
}) {
  const money = useMoney();
  return (
    <div className="min-w-52 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
      <p className="num mb-1 font-semibold">{fmtDate(row.date, today)}</p>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5">
        {row.actual !== null ? (
          <>
            <dt>{row.isToday ? "Số dư hiện tại" : "Thực tế"}</dt>
            <dd className="num text-right font-medium">{money.format(row.actual)}</dd>
          </>
        ) : null}
        {row.forecast !== null ? (
          <>
            <dt className="text-forecast">{compare ? "Dự báo gốc" : "Dự kiến cuối ngày"}</dt>
            <dd className="num text-right font-medium text-forecast">
              {money.format(row.forecast)}
            </dd>
          </>
        ) : null}
        {compare && row.after != null ? (
          <>
            <dt>Sau khi mua</dt>
            <dd className="num text-right font-medium">{money.format(row.after)}</dd>
          </>
        ) : null}
        {(row.cardPayments ?? []).map((c, i) => (
          <div key={`c${i}`} className="contents">
            <dt className="text-muted-foreground">{c.label}</dt>
            <dd className="num text-right">{money.format(-Math.abs(c.amount))}</dd>
          </div>
        ))}
        {row.events.map((e, i) => (
          <div key={i} className="contents">
            <dt className="text-muted-foreground">
              {e.label}
              {e.overdue ? " · Quá hạn" : ""}
            </dt>
            <dd className="num text-right">{money.format(e.amount, { sign: "always" })}</dd>
          </div>
        ))}
      </dl>
      {row.isLowest ? <p className="mt-1 font-medium">Thấp nhất</p> : null}
      {row.isPayday ? <p className="mt-1 font-medium">Ngày lương</p> : null}
    </div>
  );
}

function DueDot(props: { cx?: number; cy?: number; payload?: ForecastRow }) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined || !payload) return <g />;
  if (payload.cardPayments && payload.cardPayments.length > 0) {
    return (
      <rect
        x={cx - 6}
        y={cy - 6}
        width={12}
        height={12}
        fill="var(--card)"
        stroke={payload.hasOverdue ? "var(--negative)" : COLOR_FORECAST}
        strokeWidth={2}
      />
    );
  }
  if (!payload.hasDue) return <g />;
  return (
    <path
      d={`M${cx} ${cy - 6} L${cx + 6} ${cy} L${cx} ${cy + 6} L${cx - 6} ${cy} Z`}
      fill="var(--card)"
      stroke={payload.hasOverdue ? "var(--negative)" : COLOR_FORECAST}
      strokeWidth={1.75}
    />
  );
}

/**
 * Đường số dư Đợt 2: Thực tế nét liền `--chart-1`, Dự báo nét đứt `--forecast`, ô vuông rỗng ở mốc
 * trả thẻ, hình thoi rỗng ở ngày đến hạn, vòng tròn + nhãn ở ngày thấp nhất, đường dọc ngày lương.
 * Khi `compare`, thêm đường "Sau khi mua" (nét gạch–chấm `--chart-2`). Hình ẩn với công nghệ hỗ
 * trợ; bảng số liệu và bộ chọn ngày là cách đọc chính.
 */
export function ForecastChart({
  rows,
  today,
  nextPayday,
  lowest,
  lowestAfter,
  selectedDate,
  compare = false,
  className,
}: {
  rows: ForecastRow[];
  today: LocalDate;
  nextPayday: LocalDate;
  lowest: { date: LocalDate; balance: number } | null;
  lowestAfter?: { date: LocalDate; balance: number } | null;
  selectedDate?: LocalDate | null;
  compare?: boolean;
  className?: string;
}) {
  const money = useMoney();
  const paydayInData = rows.some((r) => r.date === nextPayday);
  const isMobile = useMediaQuery("(max-width: 767px)");
  return (
    <div
      className={cn("h-60 w-full lg:h-80", className)}
      aria-hidden="true"
      data-testid="forecast-chart"
    >
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={rows}
          margin={{ top: 24, right: 12, bottom: 0, left: 4 }}
          accessibilityLayer={false}
        >
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={(d: LocalDate) => fmtDate(d, today)}
            tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            minTickGap={20}
            interval="preserveStartEnd"
          />
          <YAxis
            tickFormatter={(v: number) => axisMoney(v, isMobile, money.currency)}
            tick={{ fontSize: 12, fill: "var(--muted-foreground)" }}
            tickLine={false}
            axisLine={false}
            width={isMobile ? 80 : 92}
            tickCount={5}
          />
          <ReferenceLine y={0} stroke="var(--input)" strokeWidth={1.5} />
          {selectedDate ? (
            <ReferenceLine
              x={selectedDate}
              stroke="var(--forecast)"
              strokeDasharray="2 3"
              strokeWidth={1}
            />
          ) : null}
          {paydayInData ? (
            <ReferenceLine
              x={nextPayday}
              stroke="var(--foreground)"
              strokeWidth={1.5}
              label={(props: { viewBox?: { x?: number; y?: number } }) => (
                <PaydayLabel
                  viewBox={props.viewBox}
                  text={`Ngày lương · ${fmtDate(nextPayday, today)}`}
                />
              )}
            />
          ) : null}
          <Tooltip
            cursor={{ stroke: "var(--input)", strokeWidth: 1 }}
            content={(props: TooltipContentProps) => {
              const row = props.payload?.[0]?.payload as ForecastRow | undefined;
              return props.active && row ? (
                <TooltipBody row={row} today={today} compare={compare} />
              ) : null;
            }}
          />
          <Line
            type="linear"
            dataKey="actual"
            name="Thực tế"
            stroke={COLOR_ACTUAL}
            strokeWidth={2.5}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="linear"
            dataKey="forecast"
            name={compare ? "Dự báo gốc" : "Dự báo"}
            stroke={COLOR_FORECAST}
            strokeWidth={2.5}
            strokeDasharray="6 4"
            dot={(p: DotItemDotProps) => (
              <DueDot
                key={`due-${p.index}`}
                cx={typeof p.cx === "number" ? p.cx : undefined}
                cy={typeof p.cy === "number" ? p.cy : undefined}
                payload={p.payload as ForecastRow}
              />
            )}
            activeDot={{ r: 4, fill: COLOR_FORECAST }}
            connectNulls={false}
            isAnimationActive={false}
          />
          {compare ? (
            <Line
              type="linear"
              dataKey="after"
              name="Sau khi mua"
              stroke={COLOR_AFTER}
              strokeWidth={2.5}
              strokeDasharray="10 3 2 3"
              dot={false}
              activeDot={{ r: 4, fill: COLOR_AFTER }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ) : null}
          {lowest ? (
            <ReferenceDot
              x={lowest.date}
              y={lowest.balance}
              r={6}
              fill={lowest.balance < 0 ? "var(--negative)" : COLOR_FORECAST}
              stroke="var(--card)"
              strokeWidth={2}
              label={(props: {
                viewBox?: { x?: number; y?: number; width?: number; height?: number };
              }) => (
                <LowestLabel
                  viewBox={props.viewBox}
                  side={lowest.date < nextPayday ? "left" : "right"}
                  text={
                    isMobile
                      ? `Thấp nhất · ${fmtDate(lowest.date, today)}`
                      : `Thấp nhất · ${fmtDate(lowest.date, today)} · ${money.format(lowest.balance)}`
                  }
                />
              )}
            />
          ) : null}
          {compare && lowestAfter ? (
            <ReferenceDot
              x={lowestAfter.date}
              y={lowestAfter.balance}
              r={6}
              fill={lowestAfter.balance < 0 ? "var(--negative)" : COLOR_AFTER}
              stroke="var(--card)"
              strokeWidth={2}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function SquareSwatch({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <svg width="24" height="12" aria-hidden="true" className="shrink-0">
        <rect
          x="7"
          y="1"
          width="10"
          height="10"
          fill="var(--card)"
          stroke={COLOR_FORECAST}
          strokeWidth="2"
        />
      </svg>
      {label}
    </span>
  );
}

export function ForecastLegend({ compare = false }: { compare?: boolean }) {
  return (
    <>
      <LegendSwatch label="Thực tế" color={COLOR_ACTUAL} />
      <LegendSwatch label={compare ? "Dự báo gốc" : "Dự báo"} color={COLOR_FORECAST} dashed />
      {compare ? (
        <span className="inline-flex items-center gap-1.5">
          <svg width="24" height="12" aria-hidden="true" className="shrink-0">
            <line
              x1="1"
              y1="6"
              x2="23"
              y2="6"
              stroke={COLOR_AFTER}
              strokeWidth="2.5"
              strokeDasharray="7 2 2 2"
            />
          </svg>
          Sau khi mua
        </span>
      ) : null}
      <LegendSwatch label="Khoản đến hạn" color={COLOR_FORECAST} shape="diamond" />
      <SquareSwatch label="Trả thẻ" />
      <LegendSwatch label="Thấp nhất" color={COLOR_FORECAST} shape="circle" />
      <LegendSwatch label="Ngày lương" color="var(--foreground)" shape="vline" />
    </>
  );
}

/** Bảng tương đương: Ngày, Đầu ngày, Tiền vào, Tiền ra, Cuối ngày (và Sau khi mua), Mốc. */
export function ForecastTable({
  rows,
  today,
  onSelect,
  selectedDate,
  compare = false,
  caption = "Số dư theo ngày: thực tế và dự báo",
}: {
  rows: ForecastRow[];
  today: LocalDate;
  onSelect?: (date: LocalDate) => void;
  selectedDate?: LocalDate | null;
  compare?: boolean;
  caption?: string;
}) {
  const money = useMoney();
  return (
    <div
      className="max-h-96 overflow-auto rounded-lg border border-border"
      tabIndex={0}
      role="region"
      aria-label="Bảng số dư theo ngày"
      data-testid="forecast-table"
    >
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-muted">
          <tr className="text-left">
            <th scope="col" className="px-3 py-2 font-semibold">
              Ngày
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Thực tế
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Đầu ngày
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Tiền vào
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Tiền ra
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              {compare ? "Dự báo gốc" : "Cuối ngày"}
            </th>
            {compare ? (
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Sau khi mua
              </th>
            ) : null}
            <th scope="col" className="px-3 py-2 font-semibold">
              Mốc
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const prev = rows[i - 1];
            const opening = r.forecast === null ? null : (prev?.forecast ?? prev?.actual ?? null);
            const inflow = r.events.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
            const outflow =
              r.events.filter((e) => e.amount < 0).reduce((s, e) => s - e.amount, 0) +
              (r.cardPayments ?? []).reduce((s, c) => s + Math.abs(c.amount), 0);
            const selected = selectedDate === r.date;
            return (
              <tr
                key={r.date}
                className={cn("border-t border-border", selected && "bg-forecast-surface")}
              >
                <th scope="row" className="px-3 py-1 text-left font-medium">
                  {onSelect && r.forecast !== null ? (
                    <button
                      type="button"
                      onClick={() => onSelect(r.date)}
                      className="num min-h-11 underline-offset-4 hover:underline"
                      aria-pressed={selected}
                    >
                      {fmtDate(r.date, today)}
                    </button>
                  ) : (
                    <span className="num">{fmtDate(r.date, today)}</span>
                  )}
                </th>
                <td className="num px-3 py-1 text-right">
                  {r.actual === null ? "—" : money.format(r.actual)}
                </td>
                <td className="num px-3 py-1 text-right">
                  {opening === null ? "—" : money.format(opening)}
                </td>
                <td className="num px-3 py-1 text-right">
                  {r.forecast === null || !inflow ? "—" : money.format(inflow)}
                </td>
                <td className="num px-3 py-1 text-right">
                  {r.forecast === null || !outflow ? "—" : money.format(-outflow)}
                </td>
                <td
                  className={cn(
                    "num px-3 py-1 text-right",
                    r.forecast !== null && r.forecast < 0 && "text-negative",
                  )}
                >
                  {r.forecast === null ? "—" : money.format(r.forecast)}
                </td>
                {compare ? (
                  <td
                    className={cn(
                      "num px-3 py-1 text-right",
                      (r.after ?? 0) < 0 && "text-negative",
                    )}
                  >
                    {r.after == null ? "—" : money.format(r.after)}
                  </td>
                ) : null}
                <td className="px-3 py-1 text-muted-foreground">
                  {rowMarks(r, money.format).join(" · ")}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Bộ chọn ngày cho biểu đồ: phím ←/→, Home/End, nút "Ngày trước"/"Ngày sau", thông báo lịch sự
 * ngày và giá trị đang chọn (charts.md "Tương tác và khả năng tiếp cận").
 */
export function DayStepper({
  rows,
  selected,
  onSelect,
  today,
  onOpenDay,
  children,
}: {
  rows: ForecastRow[];
  selected: LocalDate | null;
  onSelect: (d: LocalDate) => void;
  today: LocalDate;
  onOpenDay?: (d: LocalDate) => void;
  children?: React.ReactNode;
}) {
  const money = useMoney();
  const id = useId();
  const forecastRows = rows.filter((r) => r.forecast !== null);
  const idx = Math.max(
    0,
    forecastRows.findIndex((r) => r.date === selected),
  );
  const row = forecastRows[idx];
  const marks = row ? rowMarks(row, money.format).join(" · ") : "";
  const go = (i: number) => {
    const r = forecastRows[Math.min(forecastRows.length - 1, Math.max(0, i))];
    if (r) onSelect(r.date);
  };
  return (
    <div className="flex flex-col gap-2">
      <div
        tabIndex={0}
        role="group"
        aria-roledescription="biểu đồ"
        aria-label="Biểu đồ dự báo. Dùng phím mũi tên trái phải để chọn ngày, Home và End để tới đầu hoặc cuối."
        aria-describedby={`${id}-live`}
        className="rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") go(idx - 1);
          else if (e.key === "ArrowRight") go(idx + 1);
          else if (e.key === "Home") go(0);
          else if (e.key === "End") go(forecastRows.length - 1);
          else if (e.key === "Enter" && row && onOpenDay) onOpenDay(row.date);
          else return;
          e.preventDefault();
        }}
      >
        {children}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Ngày trước"
          onClick={() => go(idx - 1)}
          disabled={idx <= 0}
        >
          <ChevronLeft aria-hidden="true" />
        </Button>
        <p
          id={`${id}-live`}
          aria-live="polite"
          className="num min-w-0 flex-1 text-sm font-medium"
          data-testid="selected-day"
        >
          {row ? (
            <>
              {fmtDate(row.date, today)} · Cuối ngày{" "}
              <span className={cn(row.forecast !== null && row.forecast < 0 && "text-negative")}>
                {money.format(row.forecast ?? 0)}
              </span>
              {marks ? <span className="text-muted-foreground"> · {marks}</span> : null}
            </>
          ) : (
            "Chưa đủ dữ liệu cho khoảng này."
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Ngày sau"
          onClick={() => go(idx + 1)}
          disabled={idx >= forecastRows.length - 1}
        >
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}
