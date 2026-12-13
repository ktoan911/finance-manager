import type { BalancePointVM, CashflowMilestoneVM, ForecastEventVM } from "@/contracts";
import type { LocalDate } from "@/domain/dates";

/** Một hàng của biểu đồ/bảng số dư theo ngày (charts.md "Số dư theo ngày"). */
export interface BalanceRow {
  date: LocalDate;
  /** Số dư cuối ngày thực tế (hôm nay: số dư hiện tại). */
  actual: number | null;
  /** Dự kiến cuối ngày. */
  forecast: number | null;
  events: ForecastEventVM[];
  hasDue: boolean;
  hasOverdue: boolean;
  isPayday: boolean;
  isLowest: boolean;
  isToday: boolean;
}

/**
 * Gộp chuỗi thực tế + dự báo theo ngày. Hôm nay xuất hiện ở cả hai chuỗi để nối liền
 * (hai điểm riêng nếu giá trị khác nhau). Ngày thiếu điểm giữ `null` để đường có khoảng trống.
 */
export function buildBalanceRows(
  series: readonly BalancePointVM[],
  opts: {
    today: LocalDate;
    nextPayday: LocalDate;
    lowestDate: LocalDate | null;
    milestones?: readonly CashflowMilestoneVM[];
  },
): BalanceRow[] {
  const byDate = new Map<LocalDate, BalanceRow>();
  const get = (date: LocalDate): BalanceRow => {
    let row = byDate.get(date);
    if (!row) {
      row = {
        date,
        actual: null,
        forecast: null,
        events: [],
        hasDue: false,
        hasOverdue: false,
        isPayday: date === opts.nextPayday,
        isLowest: date === opts.lowestDate,
        isToday: date === opts.today,
      };
      byDate.set(date, row);
    }
    return row;
  };
  for (const p of series) {
    const row = get(p.date);
    if (p.kind === "actual") row.actual = p.balance;
    else row.forecast = p.balance;
    for (const e of p.events) {
      if (
        !row.events.some(
          (x) =>
            x.label === e.label && x.amount === e.amount && x.plannedItemId === e.plannedItemId,
        )
      ) {
        row.events.push(e);
      }
      if (e.plannedItemId) row.hasDue = true;
      if (e.overdue) row.hasOverdue = true;
    }
  }
  for (const m of opts.milestones ?? []) {
    if (m.kind === "due" && byDate.has(m.date)) get(m.date).hasDue = true;
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Ngày thấp nhất sớm nhất trên đường dự báo (nhiều ngày cùng thấp → chọn sớm nhất). */
export function earliestLowest(rows: readonly BalanceRow[]): BalanceRow | null {
  let best: BalanceRow | null = null;
  for (const r of rows) {
    if (r.forecast === null) continue;
    if (!best || r.forecast < (best.forecast ?? Infinity)) best = r;
  }
  return best;
}
