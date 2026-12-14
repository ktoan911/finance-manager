"use client";

import { useMoney } from "@/components/providers/currency-provider";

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
import type { LocalDate } from "@/domain/dates";
import { fmtDate } from "@/lib/ui/format";
import type { BalanceRow } from "@/lib/ui/balance-series";
import { useMediaQuery } from "@/hooks/use-media-query";
import { axisMoney } from "@/lib/ui/money";
import { cn } from "@/lib/utils";
import { LegendSwatch } from "./chart-frame";

const COLOR_ACTUAL = "var(--chart-1)";
const COLOR_FORECAST = "var(--forecast)";

/**
 * UI-13: nhãn "Ngày lương" có nền `--card` và được vẽ sau đường chọn ngày, nên đường đứt của ngày
 * đang chọn không cắt qua chữ. Đặt sát bên trái đường ngày lương, ở mép trên vùng vẽ.
 */
export function PaydayLabel({
  viewBox,
  text,
}: {
  viewBox?: { x?: number; y?: number };
  text: string;
}) {
  if (!viewBox || viewBox.x === undefined || viewBox.y === undefined) return null;
  const w = text.length * 6.4 + 12;
  const x = viewBox.x - w - 4;
  const y = viewBox.y + 2;
  return (
    <g>
      <rect x={x} y={y} width={w} height={20} rx={4} fill="var(--card)" />
      <text x={x + w / 2} y={y + 14} textAnchor="middle" fontSize={12} fill="var(--foreground)">
        {text}
      </text>
    </g>
  );
}

/**
 * Nhãn điểm thấp nhất có nền `--card`, đặt về phía còn trống: bên trái chấm khi ngày thấp nhất
 * nằm trước ngày lương (đường dọc ở bên phải), ngược lại bên phải (UI-8).
 */
export function LowestLabel({
  viewBox,
  text,
  side,
  bounds,
}: {
  viewBox?: { x?: number; y?: number; width?: number; height?: number };
  text: string;
  side: "left" | "right";
  /** Mép vùng vẽ (px): khi có, nhãn được kẹp trong vùng và lật lên trên chấm nếu chạm đáy. */
  bounds?: { left: number; right: number; bottom: number };
}) {
  if (!viewBox || viewBox.x === undefined || viewBox.y === undefined) return null;
  const cx = viewBox.x + (viewBox.width ?? 0) / 2;
  const cy = viewBox.y + (viewBox.height ?? 0) / 2;
  const w = text.length * 6.6 + 12;
  const h = 20;
  const gap = 12;
  let x = side === "left" ? cx - gap - w : cx + gap;
  let y = cy + 6;
  if (bounds) {
    x = Math.min(Math.max(x, bounds.left), bounds.right - w);
    if (y + h > bounds.bottom) y = cy - 6 - h;
  }
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={4} fill="var(--card)" stroke="var(--border)" />
      <text
        x={x + w / 2}
        y={y + 14}
        textAnchor="middle"
        fontSize={12}
        fontWeight={600}
        fill="var(--foreground)"
      >
        {text}
      </text>
    </g>
  );
}

/** Tooltip: tiêu đề là ngày; chỉ hiện mục có dữ liệu (charts.md). */
export function BalanceTooltipBody({ row, today }: { row: BalanceRow; today: LocalDate }) {
  const money = useMoney();
  return (
    <div className="min-w-48 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md">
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
            <dt className="text-forecast">Dự kiến cuối ngày</dt>
            <dd className="num text-right font-medium text-forecast">
              {money.format(row.forecast)}
            </dd>
          </>
        ) : null}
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

function DueDot(props: { cx?: number; cy?: number; payload?: BalanceRow }) {
  const { cx, cy, payload } = props;
  if (cx === undefined || cy === undefined || !payload?.hasDue) return <g />;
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
 * Đường số dư cuối ngày: Thực tế nét liền `--chart-1`, Dự báo nét đứt `--forecast`,
 * hình thoi rỗng cho ngày đến hạn, vòng tròn + nhãn cho ngày thấp nhất, đường dọc ngày lương.
 * Phần hình ẩn với công nghệ hỗ trợ; bảng số liệu là cách đọc chính.
 */
export function BalanceChart({
  rows,
  today,
  nextPayday,
  lowest,
  selectedDate,
  className,
  compact = false,
}: {
  rows: BalanceRow[];
  today: LocalDate;
  nextPayday: LocalDate;
  lowest: { date: LocalDate; balance: number } | null;
  selectedDate?: LocalDate | null;
  className?: string;
  compact?: boolean;
}) {
  const money = useMoney();
  const paydayInData = rows.some((r) => r.date === nextPayday);
  const isMobile = useMediaQuery("(max-width: 767px)");
  const small = compact || isMobile;
  const lowIndex = lowest ? rows.findIndex((r) => r.date === lowest.date) : -1;
  // Trước ngày lương → nhãn bên trái chấm; nếu chấm quá sát mép trái thì đặt bên phải.
  const lowSide: "left" | "right" =
    lowest && lowest.date <= nextPayday && lowIndex > rows.length * 0.3 ? "left" : "right";
  return (
    <div
      className={cn("h-60 w-full lg:h-80", className)}
      aria-hidden="true"
      data-testid="balance-chart"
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
            minTickGap={small ? 28 : 16}
            interval="preserveStartEnd"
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
              const row = props.payload?.[0]?.payload as BalanceRow | undefined;
              return props.active && row ? <BalanceTooltipBody row={row} today={today} /> : null;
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
            name="Dự báo"
            stroke={COLOR_FORECAST}
            strokeWidth={2.5}
            strokeDasharray="6 4"
            dot={(p: DotItemDotProps) => (
              <DueDot
                key={`due-${p.index}`}
                cx={typeof p.cx === "number" ? p.cx : undefined}
                cy={typeof p.cy === "number" ? p.cy : undefined}
                payload={p.payload as BalanceRow}
              />
            )}
            activeDot={{ r: 4, fill: COLOR_FORECAST }}
            connectNulls={false}
            isAnimationActive={false}
          />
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
                  side={lowSide}
                  text={
                    small
                      ? `Thấp nhất · ${fmtDate(lowest.date, today)}`
                      : `Thấp nhất · ${fmtDate(lowest.date, today)} · ${money.format(lowest.balance)}`
                  }
                />
              )}
            />
          ) : null}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

export function BalanceLegend({ showDue = true }: { showDue?: boolean }) {
  return (
    <>
      <LegendSwatch label="Thực tế" color={COLOR_ACTUAL} />
      <LegendSwatch label="Dự báo" color={COLOR_FORECAST} dashed />
      {showDue ? (
        <LegendSwatch label="Ngày đến hạn" color={COLOR_FORECAST} shape="diamond" />
      ) : null}
      <LegendSwatch label="Thấp nhất" color={COLOR_FORECAST} shape="circle" />
      <LegendSwatch label="Ngày lương" color="var(--foreground)" shape="vline" />
    </>
  );
}

/** Bảng tương đương: Ngày, Thực tế, Dự báo, Mốc. Bấm ngày để chọn (Dòng tiền). */
export function BalanceTable({
  rows,
  today,
  onSelect,
  selectedDate,
}: {
  rows: BalanceRow[];
  today: LocalDate;
  onSelect?: (date: LocalDate) => void;
  selectedDate?: LocalDate | null;
}) {
  const money = useMoney();
  return (
    <div
      className="max-h-96 overflow-auto rounded-lg border border-border"
      tabIndex={0}
      role="region"
      aria-label="Bảng số dư theo ngày"
    >
      <table className="w-full text-sm">
        <caption className="sr-only">Số dư cuối ngày thực tế và dự báo</caption>
        <thead className="sticky top-0 bg-muted">
          <tr className="text-left">
            <th scope="col" className="px-3 py-2 font-semibold">
              Ngày
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Thực tế
            </th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">
              Dự báo
            </th>
            <th scope="col" className="px-3 py-2 font-semibold">
              Mốc
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const marks = [
              r.isToday ? "Hôm nay" : null,
              r.isLowest ? "Thấp nhất" : null,
              r.isPayday ? "Ngày lương" : null,
              ...r.events.map(
                (e) =>
                  `${e.label} ${money.format(e.amount, { sign: "always" })}${e.overdue ? " · Quá hạn" : ""}`,
              ),
            ].filter(Boolean);
            const selected = selectedDate === r.date;
            return (
              <tr
                key={r.date}
                className={cn("border-t border-border", selected && "bg-forecast-surface")}
                aria-selected={onSelect ? selected : undefined}
              >
                <th scope="row" className="px-3 py-2 text-left font-medium">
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
                <td className="num px-3 py-2 text-right">
                  {r.actual === null ? "—" : money.format(r.actual)}
                </td>
                <td
                  className={cn(
                    "num px-3 py-2 text-right",
                    r.forecast !== null && r.forecast < 0 && "text-negative",
                  )}
                >
                  {r.forecast === null ? "—" : money.format(r.forecast)}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{marks.join(" · ")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
