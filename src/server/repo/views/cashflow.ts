/** View-model dòng tiền (D7, D7a). Số liệu từ `src/domain/cashflow`. */
import type {
  AvailableComponentVM,
  BalancePointVM,
  CashflowMilestoneVM,
  CashflowVM,
  ForecastEventVM,
  ShortfallVM,
  TimeFilter,
} from "@/contracts";
import { defaultTimeFilter, normalizeTimeFilter, resolveTimeFilter } from "@/contracts";
import {
  computeAvailableUntilPayday,
  computeCurrentBalance,
  computeForecast,
  isLiquid,
  type AvailableUntilPayday,
  type CashflowInput,
  type CashflowItem,
  type Forecast,
} from "@/domain/cashflow";
import {
  addDays,
  diffDays,
  eachDayOfRange,
  minDate,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import { accountBalances, balanceEffects } from "@/domain/transactions";
import { resolvePeriod, type DataSet, type ResolvedPeriod } from "./dataset";
import { accountRef, plannedRef, rangeVM } from "./refs";

export interface ResolvedFilter {
  time: TimeFilter;
  range: DateRange;
  /** Phần đã trôi qua: [start, min(endExclusive, hôm nay + 1)); rỗng nếu ở tương lai. */
  elapsed: DateRange;
  anchor: LocalDate;
}

export function resolveFilter(ds: DataSet, today: LocalDate, time?: TimeFilter): ResolvedFilter {
  const ctx = { payDay: ds.settings.payDay };
  const raw = time ?? defaultTimeFilter(today, ds.settings.budgetMode);
  const normalized = normalizeTimeFilter(raw, ctx);
  const range = resolveTimeFilter(normalized, ctx);
  const end = minDate(range.endExclusive, addDays(today, 1));
  const elapsed = { start: range.start, endExclusive: end > range.start ? end : range.start };
  // Ngày neo cho khối ngân sách: ngày người dùng chọn (trước chuẩn hóa), tùy chọn → ngày bắt đầu.
  const anchor = raw.kind === "custom" ? raw.start : raw.anchor;
  return { time: normalized, range, elapsed, anchor };
}

export interface CashflowCore {
  today: LocalDate;
  period: ResolvedPeriod;
  nextPayday: LocalDate;
  horizonEndExclusive: LocalDate;
  input: CashflowInput;
  currentBalance: Yen;
  available: AvailableUntilPayday;
  forecast: Forecast;
}

/** Ba chỉ số D7 từ hôm nay: ngày lương kế = hết kỳ ngân sách (đã lưu hoặc dự kiến) chứa hôm nay. */
export function cashflowCore(ds: DataSet, today: LocalDate): CashflowCore {
  const period = resolvePeriod(ds, today);
  const nextPayday = period.shape.endExclusive;
  const input: CashflowInput = {
    accounts: ds.cashflowAccounts,
    transactions: ds.ledger,
    planned: ds.plannedFlows,
    today,
  };
  const current = computeCurrentBalance(input.accounts, input.transactions, today);
  const available = computeAvailableUntilPayday({
    ...input,
    nextPayday,
    reserve: yen(ds.settings.reserveAmount),
  });
  const forecast = computeForecast({
    ...input,
    nextPayday,
    extraDays: ds.settings.forecastExtraDays,
  });
  return {
    today,
    period,
    nextPayday,
    horizonEndExclusive: forecast.endExclusive,
    input,
    currentBalance: current.total,
    available,
    forecast,
  };
}

const plannedIdOf = (item: CashflowItem) => (item.source === "planned" ? item.id : null);

export function shortfallVM(core: CashflowCore): ShortfallVM | null {
  const sf = core.available.shortfall;
  if (!sf) return null;
  return {
    amount: yen(-sf.amount),
    date: sf.date,
    causes: sf.items.map((i) => ({
      label: i.label,
      date: i.dueDate,
      amount: yen(-i.amount),
      plannedItemId: plannedIdOf(i),
    })),
  };
}

/** Chuỗi thực tế (số dư thanh khoản cuối ngày) trên `range`, chỉ các ngày ≤ hôm nay. */
export function actualSeries(ds: DataSet, range: DateRange): BalancePointVM[] {
  if (range.endExclusive <= range.start) return [];
  const liquid = ds.cashflowAccounts.filter(isLiquid);
  const liquidIds = new Set(liquid.map((a) => a.id));
  const startBalances = accountBalances(liquid, ds.ledger, addDays(range.start, -1));
  let balance = 0;
  for (const v of startBalances.values()) balance += v;
  const byDate = new Map<LocalDate, typeof ds.ledger>();
  for (const t of ds.ledger) {
    if (t.date < range.start || t.date >= range.endExclusive) continue;
    const list = byDate.get(t.date) ?? [];
    list.push(t);
    byDate.set(t.date, list);
  }
  return eachDayOfRange(range).map((date) => {
    let inflow = 0;
    let outflow = 0;
    for (const t of byDate.get(date) ?? []) {
      let net = 0;
      for (const e of balanceEffects(t)) if (liquidIds.has(e.accountId)) net += e.amount;
      if (net > 0) inflow += net;
      else outflow += -net;
    }
    balance += inflow - outflow;
    return {
      date,
      balance: yen(balance),
      kind: "actual",
      inflow: yen(inflow),
      outflow: yen(outflow),
      events: [],
    };
  });
}

export function forecastSeries(core: CashflowCore): BalancePointVM[] {
  return core.forecast.points.map((p) => ({
    date: p.date,
    balance: p.balance,
    kind: "forecast",
    inflow: p.inflow,
    outflow: p.outflow,
    events: p.items.map((i): ForecastEventVM => ({
      label: i.label,
      amount: i.amount,
      plannedItemId: plannedIdOf(i),
      overdue: i.overdue,
    })),
  }));
}

export function components(core: CashflowCore): AvailableComponentVM[] {
  return core.available.lines.map((l) => {
    const kind: AvailableComponentVM["kind"] =
      l.kind === "current_balance"
        ? "current_balance"
        : l.kind === "reserve"
          ? "reserve"
          : l.kind === "income"
            ? "confirmed_income"
            : "planned_expense";
    const planned =
      l.source === "planned" ? core.input.planned.find((p) => p.id === l.refId) : undefined;
    return {
      kind,
      label: l.label,
      date: l.date,
      amount: l.amount,
      overdue: l.overdue ?? false,
      plannedItemId: planned?.id ?? null,
      accountId: planned?.accountId ?? null,
    };
  });
}

export function upcomingPlanned(ds: DataSet, today: LocalDate, endExclusive: LocalDate) {
  return ds.plannedRows
    .filter((p) => p.status === "planned" && p.date < endExclusive)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt))
    .map((p) => plannedRef(ds, p, today));
}

export function buildCashflowVM(ds: DataSet, today: LocalDate, time?: TimeFilter): CashflowVM {
  const filter = resolveFilter(ds, today, time);
  const core = cashflowCore(ds, today);
  const balances = accountBalances(ds.cashflowAccounts, ds.ledger, today);
  const series = [...actualSeries(ds, filter.elapsed), ...forecastSeries(core)];
  const shortfall = shortfallVM(core);
  const lowest = core.forecast.lowest;
  const beforePayday = core.forecast.points.filter((p) => p.date < core.nextPayday).at(-1);

  const milestones: CashflowMilestoneVM[] = [
    {
      date: today,
      kind: "today",
      label: "Hôm nay",
      amount: core.currentBalance,
      plannedItemId: null,
    },
  ];
  for (const m of core.forecast.milestones) {
    if (m.kind === "payday") {
      milestones.push({
        date: m.date,
        kind: "payday",
        label: "Ngày lương",
        amount: null,
        plannedItemId: null,
      });
    } else if (m.kind === "due" && m.amount !== null) {
      milestones.push({
        date: m.date,
        kind: "due",
        label: m.label,
        amount: yen(-m.amount),
        plannedItemId: m.plannedItemId,
      });
    }
  }
  milestones.push({
    date: lowest.date,
    kind: "lowest",
    label: "Số dư thấp nhất",
    amount: lowest.balance,
    plannedItemId: null,
  });
  if (shortfall) {
    milestones.push({
      date: shortfall.date,
      kind: "shortfall",
      label: "Thiếu hụt",
      amount: shortfall.amount,
      plannedItemId: null,
    });
  }
  milestones.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  const plannedItems = upcomingPlanned(ds, today, core.horizonEndExclusive);
  return {
    today,
    historyRange: rangeVM(ds, filter.elapsed, today),
    nextPayday: core.nextPayday,
    daysUntilPayday: diffDays(today, core.nextPayday),
    horizonEndExclusive: core.horizonEndExclusive,
    liquidAccounts: ds.accounts
      .filter((a) => a.includeInCashflow && a.archivedAt === null)
      .map((a) => ({ ...accountRef(a), balance: balances.get(a.id) ?? yen(0) })),
    currentBalance: core.currentBalance,
    availableUntilPayday: core.available.amount,
    components: components(core),
    shortfall,
    series,
    lowestPoint: lowest,
    projectedBalanceBeforePayday: beforePayday?.balance ?? core.currentBalance,
    milestones,
    plannedItems,
    overdueCount: plannedItems.filter((p) => p.overdue).length,
  };
}
