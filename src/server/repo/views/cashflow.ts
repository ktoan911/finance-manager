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
import {
  computeAvailableUntilPayday,
  computeCurrentBalance,
  computeForecast,
  isLiquid,
  type AvailableUntilPayday,
  type CashflowInput,
  type CashflowItem,
  type CurrentBalance,
  type Forecast,
} from "@/domain/cashflow";
import {
  addDays,
  diffDays,
  eachDayOfRange,
  salaryArrivalDate,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import { accountBalances, balanceEffects } from "@/domain/transactions";
import {
  coverRanges,
  loadDataSet,
  resolveNextPeriod,
  resolvePeriod,
  type CoreData,
  type DataSet,
  type ResolvedPeriod,
} from "./dataset";
import { filterNav, resolveFilter } from "./filter";
import type { Executor } from "../executor";
import { accountRef, plannedRef, rangeVM } from "./refs";

export interface CashflowCore {
  today: LocalDate;
  period: ResolvedPeriod;
  /** Ngày tiền lương về kế tiếp (#33: có thể sớm hơn mốc kỳ). */
  nextPayday: LocalDate;
  /** Mốc ngày lương danh nghĩa tương ứng (= `nextPayday` khi không dời). */
  nominalPayday: LocalDate;
  horizonEndExclusive: LocalDate;
  input: CashflowInput;
  currentBalance: Yen;
  /** Số dư từng tài khoản trong phạm vi dòng tiền, cuối ngày hôm nay (#30). */
  accountBalances: CurrentBalance["accounts"];
  available: AvailableUntilPayday;
  forecast: Forecast;
}

/**
 * Ngày lương kế cho D7 = **ngày tiền lương về** kế tiếp sau hôm nay (#33, D28).
 * - Mặc định: hết kỳ ngân sách (đã lưu hoặc dự kiến) chứa hôm nay.
 * - `paydayEarly` ở chế độ kỳ lương: mốc đó rơi vào ngày nghỉ ngân hàng Nhật thì tiền về ngày làm
 *   việc trước. Nếu hôm nay đã tới/qua ngày tiền về đó (lương đã về sớm, kỳ chưa đổi) thì lấy ngày
 *   tiền về của mốc kỳ sau. Ranh giới kỳ ngân sách không đổi (D4).
 */
export function nextSalaryArrival(
  core: CoreData,
  today: LocalDate,
): { date: LocalDate; nominal: LocalDate } {
  const period = resolvePeriod(core, today);
  const end = period.shape.endExclusive;
  if (!core.settings.paydayEarly || core.settings.budgetMode !== "pay_period")
    return { date: end, nominal: end };
  const arrival = salaryArrivalDate(end, true);
  if (arrival > today) return { date: arrival, nominal: end };
  const next = resolveNextPeriod(core, period).shape.endExclusive;
  return { date: salaryArrivalDate(next, true), nominal: next };
}

/** Ngày lương danh nghĩa nếu ngày tiền về bị dời sớm (#33), ngược lại `null`. */
export function paydayShiftedFrom(core: CashflowCore): LocalDate | null {
  return core.nominalPayday !== core.nextPayday ? core.nominalPayday : null;
}

/** Khoảng giao dịch cần cho ba chỉ số D7: từ hôm nay tới hết tầm dự báo (giao dịch ghi trước). */
export function cashflowSpan(core: CoreData, today: LocalDate): DateRange {
  const nextPayday = nextSalaryArrival(core, today).date;
  return {
    start: today,
    endExclusive: addDays(nextPayday, Math.max(0, core.settings.forecastExtraDays)),
  };
}

/** Yêu cầu: `ds.span` chứa `cashflowSpan(ds, today)`. */
export function cashflowCore(ds: DataSet, today: LocalDate): CashflowCore {
  const period = resolvePeriod(ds, today);
  const { date: nextPayday, nominal: nominalPayday } = nextSalaryArrival(ds, today);
  const input: CashflowInput = {
    accounts: ds.cashflowAccounts,
    transactions: ds.ledger,
    planned: ds.plannedFlows,
    today,
  };
  const current = computeCurrentBalance(input.accounts, input.transactions, today);
  // D7/D14.1: tiền giữ quỹ đã trừ goal_spendings và đã gồm rollover to_goal — không trừ lại.
  const available = computeAvailableUntilPayday({
    ...input,
    nextPayday,
    reserve: yen(ds.settings.reserveAmount),
    goalReserve: ds.goalReserve.total,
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
    nominalPayday,
    horizonEndExclusive: forecast.endExclusive,
    input,
    currentBalance: current.total,
    accountBalances: current.accounts,
    available,
    forecast,
  };
}

const plannedIdOf = (item: CashflowItem) => (item.source === "planned" ? item.id : null);
const occurrenceKeyOf = (item: CashflowItem) => (item.source === "recurring" ? item.id : null);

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

/** Chuỗi thực tế (số dư thanh khoản cuối ngày) trên `range` (⊂ `ds.span`), chỉ các ngày ≤ hôm nay. */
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
      source: i.source,
      occurrenceKey: occurrenceKeyOf(i),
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
          : l.kind === "goal_hold"
            ? "goal_hold"
            : l.kind === "income"
              ? "confirmed_income"
              : "planned_expense";
    const planned =
      l.source && l.source !== "transaction"
        ? core.input.planned.find((p) => p.id === l.refId)
        : undefined;
    return {
      kind,
      label: l.label,
      date: l.date,
      amount: l.amount,
      overdue: l.overdue ?? false,
      plannedItemId: l.source === "planned" ? (planned?.id ?? null) : null,
      accountId: planned?.accountId ?? null,
      ...(l.source ? { source: l.source } : {}),
      ...(l.source === "recurring" ? { occurrenceKey: l.refId ?? null } : {}),
    };
  });
}

export function upcomingPlanned(
  ds: CoreData & { plannedAmountOverrides?: ReadonlyMap<string, Yen> },
  today: LocalDate,
  endExclusive: LocalDate,
) {
  // D19: kế hoạch trả thẻ hiện số còn phải trả tính khi đọc; đã trả đủ thì không còn trong danh sách.
  const override = ds.plannedAmountOverrides ?? new Map<string, Yen>();
  return ds.plannedRows
    .filter((p) => p.status === "planned" && p.date < endExclusive)
    .filter((p) => override.get(p.id) !== 0)
    .map((p) => (override.has(p.id) ? { ...p, amount: override.get(p.id)! } : p))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt - b.createdAt))
    .map((p) => plannedRef(ds, p, today));
}

export async function buildCashflowVM(
  ex: Executor,
  today: LocalDate,
  time?: TimeFilter,
  /** UI2-3: chỉ các tài khoản thanh khoản này cho số dư, biểu đồ, thấp nhất (bỏ trống = tất cả). */
  accountIds?: readonly string[],
): Promise<CashflowVM> {
  const ds = await loadDataSet(ex, today, (c) =>
    coverRanges([resolveFilter(c, today, time).elapsed], cashflowSpan(c, today)),
  );
  const filter = resolveFilter(ds, today, time);
  const core = cashflowCore(ds, today);
  const balances = accountBalances(ds.cashflowAccounts, ds.ledger, today);
  // UI2-3: phạm vi tài khoản đang xem. "Còn tiêu được" và thiếu hụt vẫn tính trên toàn thanh khoản.
  const scopeIds = new Set(
    (accountIds ?? []).filter((id) => ds.cashflowAccounts.some((a) => a.id === id)),
  );
  const scopedDs: DataSet =
    scopeIds.size > 0 && scopeIds.size < ds.cashflowAccounts.length
      ? {
          ...ds,
          cashflowAccounts: ds.cashflowAccounts.filter((a) => scopeIds.has(a.id)),
          plannedFlows: ds.plannedFlows.filter((f) => scopeIds.has(f.accountId)),
        }
      : ds;
  const view = scopedDs === ds ? core : cashflowCore(scopedDs, today);
  const series = [...actualSeries(scopedDs, filter.elapsed), ...forecastSeries(view)];
  const shortfall = shortfallVM(core);
  const lowest = view.forecast.lowest;
  const beforePayday = view.forecast.points.filter((p) => p.date < view.nextPayday).at(-1);

  const milestones: CashflowMilestoneVM[] = [
    {
      date: today,
      kind: "today",
      label: "Hôm nay",
      amount: view.currentBalance,
      plannedItemId: null,
    },
  ];
  for (const m of view.forecast.milestones) {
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
    historyNav: filterNav(ds, filter),
    nextPayday: core.nextPayday,
    paydayShiftedFrom: paydayShiftedFrom(core),
    daysUntilPayday: diffDays(today, core.nextPayday),
    horizonEndExclusive: core.horizonEndExclusive,
    liquidAccounts: ds.accounts
      .filter((a) => a.includeInCashflow && a.archivedAt === null)
      .map((a) => ({ ...accountRef(a), balance: balances.get(a.id) ?? yen(0) })),
    currentBalance: view.currentBalance,
    accountScope: scopedDs === ds ? null : [...scopeIds],
    availableUntilPayday: core.available.amount,
    components: components(core),
    shortfall,
    series,
    lowestPoint: lowest,
    projectedBalanceBeforePayday: beforePayday?.balance ?? view.currentBalance,
    milestones,
    plannedItems,
    overdueCount: plannedItems.filter((p) => p.overdue).length,
    goalReserve: {
      total: ds.goalReserve.total,
      byGoal: [...ds.goalReserve.byGoal]
        .filter(([, amount]) => amount > 0)
        .map(([goalId, amount]) => {
          const g = ds.goalById.get(goalId);
          return { goal: { id: goalId, name: g?.name ?? goalId }, amount };
        }),
    },
    cardPayments: ds.cardPayments.map((c) => ({
      card: accountRef(ds.accountById.get(c.cardAccountId)!),
      statementKey: c.statementKey,
      statementRange: rangeVM(
        ds,
        { start: c.statementStart, endExclusive: c.statementEndExclusive },
        today,
      ),
      closeDate: c.closeDate,
      dueDate: c.dueDate,
      paymentAccount: ds.accountById.get(c.paymentAccountId)
        ? accountRef(ds.accountById.get(c.paymentAccountId)!)
        : null,
      due: c.due,
      paid: c.paid,
      outstanding: c.outstanding,
      closed: c.closed,
      overdue: c.overdue,
      settlement: c.settlement,
      plannedItemId: c.plannedItemId,
      virtual: c.virtual,
    })),
    virtualOccurrences: ds.virtualOccurrences
      .filter((v) => ds.accountById.has(v.accountId))
      .map((v) => ({
        occurrenceKey: v.occurrenceKey,
        ruleId: v.ruleId,
        label: v.ruleName,
        date: v.date,
        originalDate: v.originalDate,
        direction: v.direction,
        amount: v.amount,
        account: accountRef(ds.accountById.get(v.accountId)!),
        confirmed: v.confirmed,
      })),
  };
}
