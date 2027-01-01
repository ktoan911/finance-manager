/**
 * Dựng view-model từ fixture cho các query STUB (và để frontend có dữ liệu thật hình dạng).
 *
 * ⚠️ Đây KHÔNG phải engine ngân sách/dòng tiền. Phép tính ở đây cố ý đơn giản, chỉ đủ để số
 * liệu khớp fixture (ca bắt buộc D6 cho ra 36.000 / 0 / 26.000). Backend thay bằng
 * `src/domain/budget` + `src/domain/cashflow` và repo DB thật, giữ nguyên kiểu trả về.
 */
import { DEFAULT_WORK_CALENDAR } from "@/domain/work-calendar";
import type {
  AccountRef,
  AccountsVM,
  AccountVM,
  AdvanceSummaryVM,
  AvailableComponentVM,
  BalancePointVM,
  BudgetLineAmounts,
  BudgetLineVM,
  BudgetMovementSideVM,
  BudgetMovementVM,
  BudgetPeriodRefVM,
  BudgetPeriodVM,
  CashflowMilestoneVM,
  CashflowVM,
  CategoryRef,
  CategorySettingsVM,
  CategorySpendComparisonVM,
  ForecastEventVM,
  FormOptionsVM,
  GoalRef,
  MoneyComparison,
  OverviewVM,
  PeriodRefVM,
  PlannedItemRef,
  SettingsVM,
  TimeFilter,
  TransactionListQueryData,
  TransactionListVM,
  TransactionRowVM,
} from "@/contracts";
import {
  AppError,
  defaultTimeFilter,
  resolveTimeFilter,
  shiftTimeFilter,
  toDateRangeVM,
  yearOf,
} from "@/contracts";
import {
  addDays,
  diffDays,
  eachDayOfRange,
  maxDate,
  minDate,
  payPeriodContaining,
  periodContaining,
  rangeContains,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import { negativeBalanceWarnings } from "@/domain/cashflow";
import { sumYen, yen, type Yen } from "@/domain/money";
import type {
  AccountRow,
  BudgetMovementRow,
  BudgetPeriodRow,
  CategoryRow,
  PlannedItemRow,
  TransactionRow,
} from "@/db/schema";
import type { Fixture } from "./build-fixture";

// ---------------------------------------------------------------------------
// Tham chiếu
// ---------------------------------------------------------------------------

const accountRef = (a: AccountRow): AccountRef => ({
  id: a.id,
  name: a.name,
  type: a.type,
  archived: a.archivedAt !== null,
});

const categoryRef = (c: CategoryRow): CategoryRef => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  spendingGroup: c.spendingGroup,
  archived: c.archivedAt !== null,
});

function lookup(fx: Fixture) {
  const accounts = new Map(fx.accounts.map((a) => [a.id, a]));
  const categories = new Map(fx.categories.map((c) => [c.id, c]));
  const goals = new Map(fx.goals.map((g) => [g.id, g]));
  const periods = new Map(fx.budgetPeriods.map((p) => [p.id, p]));
  const must = <T>(map: Map<string, T>, id: string, what: string): T => {
    const v = map.get(id);
    if (!v) throw new Error(`fixture: thiếu ${what} ${id}`);
    return v;
  };
  return {
    account: (id: string) => must(accounts, id, "account"),
    category: (id: string) => must(categories, id, "category"),
    goal: (id: string) => must(goals, id, "goal"),
    period: (id: string) => must(periods, id, "period"),
  };
}

const ref = (fx: Fixture) => yearOf(fx.today);
const liveTx = (fx: Fixture) => fx.transactions.filter((t) => t.deletedAt === null);

function periodRef(fx: Fixture, range: DateRange, row?: BudgetPeriodRow): PeriodRefVM {
  return {
    ...toDateRangeVM(range, ref(fx)),
    periodId: row?.id ?? null,
    mode: row?.mode ?? fx.settings.budgetMode,
    isTransition: row?.isTransition ?? false,
  };
}

function compare(current: Yen, previous: Yen): MoneyComparison {
  const delta = yen(current - previous);
  return {
    current,
    previous,
    delta,
    deltaPct: previous === 0 ? null : Math.round((delta / previous) * 1000) / 10,
  };
}

// ---------------------------------------------------------------------------
// Số dư & chi tiêu
// ---------------------------------------------------------------------------

/** Tác động có dấu của giao dịch lên một tài khoản (D5). */
function effectOn(t: TransactionRow, accountId: string): number {
  switch (t.type) {
    case "income":
    case "refund":
      return t.accountId === accountId ? t.amount : 0;
    case "expense":
      return t.accountId === accountId ? -t.amount : 0;
    case "adjustment":
      return t.accountId === accountId ? t.amount : 0;
    case "transfer":
      return (
        (t.accountId === accountId ? -t.amount : 0) + (t.toAccountId === accountId ? t.amount : 0)
      );
  }
}

function balanceAt(fx: Fixture, account: AccountRow, endInclusive: LocalDate): Yen {
  let balance = account.openingBalance;
  for (const t of liveTx(fx)) {
    if (t.date >= account.openingDate && t.date <= endInclusive) balance += effectOn(t, account.id);
  }
  return yen(balance);
}

const liquidAccounts = (fx: Fixture) =>
  fx.accounts.filter((a) => a.includeInCashflow && a.archivedAt === null);

const liquidBalanceAt = (fx: Fixture, date: LocalDate) =>
  sumYen(liquidAccounts(fx).map((a) => balanceAt(fx, a, date)));

/** Chi theo danh mục trong khoảng = Σ expense splits − Σ refund splits (D5). */
function spentByCategory(fx: Fixture, range: DateRange): Map<string, number> {
  const txById = new Map(liveTx(fx).map((t) => [t.id, t]));
  const out = new Map<string, number>();
  for (const s of fx.transactionSplits) {
    const t = txById.get(s.transactionId);
    if (!t || !rangeContains(range, t.date)) continue;
    const sign = t.type === "expense" ? 1 : t.type === "refund" ? -1 : 0;
    if (sign !== 0) out.set(s.categoryId, (out.get(s.categoryId) ?? 0) + sign * s.amount);
  }
  return out;
}

const totalSpent = (m: Map<string, number>) => yen([...m.values()].reduce((a, b) => a + b, 0));

function incomeIn(fx: Fixture, range: DateRange): Yen {
  return yen(
    liveTx(fx)
      .filter((t) => t.type === "income" && rangeContains(range, t.date))
      .reduce((sum, t) => sum + t.amount, 0),
  );
}

// ---------------------------------------------------------------------------
// Ngân sách (tính ngây thơ theo công thức D6; backend thay bằng computeBudgetPeriod)
// ---------------------------------------------------------------------------

const zeroAmounts = (): Record<keyof BudgetLineAmounts, number> => ({
  base: 0,
  adjustments: 0,
  transferIn: 0,
  transferOut: 0,
  advanceIn: 0,
  advanceOut: 0,
  rolloverIn: 0,
  rolloverOut: 0,
  adjustedLimit: 0,
  spent: 0,
  remaining: 0,
});

function finalize(a: Record<keyof BudgetLineAmounts, number>): BudgetLineAmounts {
  const adjustedLimit =
    a.base +
    a.adjustments +
    a.transferIn -
    a.transferOut +
    a.advanceIn -
    a.advanceOut +
    a.rolloverIn -
    a.rolloverOut;
  return {
    base: yen(a.base),
    adjustments: yen(a.adjustments),
    transferIn: yen(a.transferIn),
    transferOut: yen(a.transferOut),
    advanceIn: yen(a.advanceIn),
    advanceOut: yen(a.advanceOut),
    rolloverIn: yen(a.rolloverIn),
    rolloverOut: yen(a.rolloverOut),
    adjustedLimit: yen(adjustedLimit),
    spent: yen(a.spent),
    remaining: yen(adjustedLimit - a.spent),
  };
}

/** key = categoryId hoặc "" cho Chưa phân bổ. */
function computeStubBudget(fx: Fixture, period: BudgetPeriodRow) {
  const rows = new Map<string, Record<keyof BudgetLineAmounts, number>>();
  const row = (categoryId: string | null) => {
    const key = categoryId ?? "";
    let r = rows.get(key);
    if (!r) rows.set(key, (r = zeroAmounts()));
    return r;
  };
  for (const c of fx.categories) if (c.kind === "expense") row(c.id);
  row(null);
  if (period.id === "") {
    // Kỳ chưa tạo (D6a): xem trước base = default_limit.
    for (const c of fx.categories) {
      if (c.kind === "expense" && c.archivedAt === null && c.defaultLimit !== null) {
        row(c.id).base += c.defaultLimit;
      }
    }
  } else {
    for (const a of fx.budgetAllocations) {
      if (a.periodId === period.id) row(a.categoryId).base += a.amount;
    }
  }

  const byId = new Map(fx.budgetMovements.map((m) => [m.id, m]));
  for (const m of fx.budgetMovements) {
    const original =
      m.kind === "reversal" && m.reversesMovementId ? byId.get(m.reversesMovementId) : m;
    if (!original) continue;
    const sign = m.kind === "reversal" ? -1 : 1;
    const amt = sign * m.amount;
    const fromHere = m.fromPeriodId === period.id;
    const toHere = m.toPeriodId === period.id;
    switch (original.kind) {
      case "adjustment":
        if (toHere) row(m.toCategoryId).adjustments += amt;
        if (fromHere) row(m.fromCategoryId).adjustments -= amt;
        break;
      case "transfer":
      case "goal_hold":
      case "goal_release":
        if (fromHere) row(m.fromCategoryId).transferOut += amt;
        if (toHere) row(m.toCategoryId).transferIn += amt;
        break;
      case "advance":
        if (fromHere) row(m.fromCategoryId).advanceOut += amt;
        if (toHere) row(m.toCategoryId).advanceIn += amt;
        break;
      case "rollover":
        if (fromHere) row(m.fromCategoryId).rolloverOut += amt;
        if (toHere) row(m.toCategoryId).rolloverIn += amt;
        break;
      case "reversal":
        break;
    }
  }
  const spent = spentByCategory(fx, { start: period.start, endExclusive: period.endExclusive });
  for (const [categoryId, amount] of spent) {
    if (rows.has(categoryId)) row(categoryId).spent += amount;
  }
  const result = new Map<string, BudgetLineAmounts>();
  for (const [key, r] of rows) result.set(key, finalize(r));
  return result;
}

function budgetLines(
  fx: Fixture,
  period: BudgetPeriodRow,
): { lines: BudgetLineVM[]; unassigned: BudgetLineAmounts } {
  const L = lookup(fx);
  const computed = computeStubBudget(fx, period);
  const lines: BudgetLineVM[] = fx.categories
    .filter((c) => c.kind === "expense" && c.archivedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => {
      const amounts = computed.get(c.id) ?? finalize(zeroAmounts());
      const usedPct =
        amounts.adjustedLimit > 0
          ? Math.round((amounts.spent / amounts.adjustedLimit) * 100)
          : null;
      const status: BudgetLineVM["status"] =
        amounts.remaining < 0
          ? "over"
          : amounts.remaining === 0 && amounts.spent > 0
            ? "exact"
            : usedPct !== null && usedPct >= 85
              ? "near_limit"
              : "ok";
      const goal = c.rolloverGoalId ? L.goal(c.rolloverGoalId) : null;
      return {
        ...amounts,
        category: {
          ...categoryRef(c),
          rolloverPolicy: c.rolloverPolicy,
          rolloverGoal: goal ? { id: goal.id, name: goal.name } : null,
        },
        status,
        usedPct,
      };
    });
  return { lines, unassigned: computed.get("") ?? finalize(zeroAmounts()) };
}

function sumLines(lines: BudgetLineAmounts[]): BudgetLineAmounts {
  const acc = zeroAmounts();
  for (const l of lines)
    for (const k of Object.keys(acc) as (keyof BudgetLineAmounts)[]) acc[k] += l[k];
  return finalize(acc);
}

const periodRowContaining = (fx: Fixture, date: LocalDate) =>
  fx.budgetPeriods.find((p) => p.start <= date && date < p.endExclusive);

function movementVM(fx: Fixture, m: BudgetMovementRow): BudgetMovementVM {
  const L = lookup(fx);
  const side = (
    periodId: string | null,
    categoryId: string | null,
    goalId: string | null,
  ): BudgetMovementSideVM | null => {
    if (!periodId && !goalId) return null;
    const p = periodId ? L.period(periodId) : null;
    const g = goalId ? L.goal(goalId) : null;
    return {
      period: p ? { ...toDateRangeVM(p, ref(fx)), periodId: p.id } : null,
      category: categoryId ? categoryRef(L.category(categoryId)) : null,
      goal: g ? ({ id: g.id, name: g.name } satisfies GoalRef) : null,
    };
  };
  const reversedBy = fx.budgetMovements.find((x) => x.reversesMovementId === m.id) ?? null;
  const touchesClosed = [m.fromPeriodId, m.toPeriodId].some(
    (id) => id !== null && L.period(id).status === "closed",
  );
  return {
    id: m.id,
    kind: m.kind,
    amount: yen(m.amount),
    reason: m.reason,
    from: side(m.fromPeriodId, m.fromCategoryId, m.fromGoalId),
    to: side(m.toPeriodId, m.toCategoryId, m.toGoalId),
    createdAt: m.createdAt,
    reversesMovementId: m.reversesMovementId,
    reversedByMovementId: reversedBy?.id ?? null,
    canReverse: m.kind !== "reversal" && reversedBy === null,
    touchesClosedPeriod: touchesClosed,
  };
}

// ---------------------------------------------------------------------------
// Kế hoạch & dòng tiền (ngây thơ; backend thay bằng domain/cashflow)
// ---------------------------------------------------------------------------

function plannedRef(fx: Fixture, p: PlannedItemRow): PlannedItemRef {
  const L = lookup(fx);
  return {
    id: p.id,
    date: p.date,
    label: p.label,
    direction: p.direction,
    amount: yen(p.amount),
    account: accountRef(L.account(p.accountId)),
    category: p.categoryId ? categoryRef(L.category(p.categoryId)) : null,
    confirmed: p.confirmed,
    overdue: p.status === "planned" && p.date < fx.today,
    daysFromToday: diffDays(fx.today, p.date),
  };
}

/** Khoản planned trên tài khoản thanh khoản, có tác động dòng tiền (thu phải confirmed). */
function cashflowPlanned(fx: Fixture, endExclusive: LocalDate) {
  const liquid = new Set(liquidAccounts(fx).map((a) => a.id));
  return fx.plannedItems
    .filter((p) => p.status === "planned" && liquid.has(p.accountId) && p.date < endExclusive)
    .filter((p) => p.direction === "out" || p.confirmed)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
}

/** Bộ lọc mặc định theo budgetMode (D4a); `elapsed` = phần ≤ hôm nay (rỗng nếu ở tương lai). */
function resolveStubFilter(fx: Fixture, time?: TimeFilter) {
  const ctx = { payDay: fx.settings.payDay };
  const filterTime = time ?? defaultTimeFilter(fx.today, fx.settings.budgetMode);
  const range = resolveTimeFilter(filterTime, ctx);
  const end = minDate(range.endExclusive, addDays(fx.today, 1));
  const elapsed = { start: range.start, endExclusive: end > range.start ? end : range.start };
  const anchor = filterTime.kind === "custom" ? filterTime.start : filterTime.anchor;
  return { time: filterTime, range, elapsed, anchor };
}

function buildCashflow(fx: Fixture, time?: TimeFilter): CashflowVM {
  const today = fx.today;
  const filter = resolveStubFilter(fx, time);
  const nextPayday = payPeriodContaining(today, fx.settings.payDay).endExclusive;
  const horizonEndExclusive = addDays(nextPayday, fx.settings.forecastExtraDays);
  const currentBalance = liquidBalanceAt(fx, today);
  const reserve = yen(fx.settings.reserveAmount);

  const components: AvailableComponentVM[] = [
    {
      kind: "current_balance",
      label: "Số dư hiện tại",
      date: null,
      amount: currentBalance,
      overdue: false,
      plannedItemId: null,
      accountId: null,
    },
  ];
  for (const p of cashflowPlanned(fx, nextPayday)) {
    components.push({
      kind: p.direction === "in" ? "confirmed_income" : "planned_expense",
      label: p.label,
      date: p.date,
      amount: yen(p.direction === "in" ? p.amount : -p.amount),
      overdue: p.date < today,
      plannedItemId: p.id,
      accountId: p.accountId,
    });
  }
  if (reserve > 0) {
    components.push({
      kind: "reserve",
      label: "Dự phòng cần giữ",
      date: null,
      amount: yen(-reserve),
      overdue: false,
      plannedItemId: null,
      accountId: null,
    });
  }
  const availableUntilPayday = sumYen(components.map((c) => c.amount));

  // Chuỗi thực tế: khoảng lọc, cắt tại hết hôm nay (bộ lọc chỉ áp vào phần lịch sử).
  const series: BalancePointVM[] = eachDayOfRange(filter.elapsed).map((date) => {
    const dayTx = liveTx(fx).filter((t) => t.date === date);
    const liquid = liquidAccounts(fx);
    let inflow = 0;
    let outflow = 0;
    for (const t of dayTx) {
      const net = liquid.reduce((s, a) => s + effectOn(t, a.id), 0);
      if (net > 0) inflow += net;
      if (net < 0) outflow -= net;
    }
    return {
      date,
      balance: liquidBalanceAt(fx, date),
      kind: "actual",
      inflow: yen(inflow),
      outflow: yen(outflow),
      events: [],
    };
  });

  // Dự báo: hôm nay (gồm khoản quá hạn) → horizon, số dư cuối ngày.
  const planned = cashflowPlanned(fx, horizonEndExclusive);
  let running: number = currentBalance;
  let lowest = { date: today, balance: currentBalance };
  for (const date of eachDayOfRange({ start: today, endExclusive: horizonEndExclusive })) {
    const items = planned.filter((p) => (date === today ? p.date <= today : p.date === date));
    const events: ForecastEventVM[] = items.map((p) => ({
      label: p.label,
      amount: yen(p.direction === "in" ? p.amount : -p.amount),
      plannedItemId: p.id,
      overdue: p.date < today,
    }));
    const inflow = events.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
    const outflow = -events.filter((e) => e.amount < 0).reduce((s, e) => s + e.amount, 0);
    running += inflow - outflow;
    const point: BalancePointVM = {
      date,
      balance: yen(running),
      kind: "forecast",
      inflow: yen(inflow),
      outflow: yen(outflow),
      events,
    };
    series.push(point);
    if (point.balance < lowest.balance) lowest = { date, balance: point.balance };
  }
  const beforePayday = series.filter((p) => p.kind === "forecast" && p.date < nextPayday).at(-1);

  const milestones: CashflowMilestoneVM[] = [
    { date: today, kind: "today", label: "Hôm nay", amount: currentBalance, plannedItemId: null },
    ...planned
      .filter((p) => p.direction === "out" && p.date >= today)
      .map((p): CashflowMilestoneVM => ({
        date: p.date,
        kind: "due",
        label: p.label,
        amount: yen(p.amount),
        plannedItemId: p.id,
      })),
    { date: nextPayday, kind: "payday", label: "Ngày lương", amount: null, plannedItemId: null },
    {
      date: lowest.date,
      kind: "lowest",
      label: "Số dư thấp nhất",
      amount: lowest.balance,
      plannedItemId: null,
    },
  ];

  const shortfall =
    availableUntilPayday < 0
      ? {
          amount: yen(-availableUntilPayday),
          date: lowest.date,
          causes: planned
            .filter((p) => p.direction === "out" && p.date <= lowest.date)
            .map((p) => ({
              label: p.label,
              date: p.date,
              amount: yen(p.amount),
              plannedItemId: p.id,
            })),
        }
      : null;

  const plannedItems = fx.plannedItems
    .filter((p) => p.status === "planned" && p.date < horizonEndExclusive)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((p) => plannedRef(fx, p));

  return {
    today,
    historyRange: toDateRangeVM(filter.elapsed, yearOf(today)),
    nextPayday,
    daysUntilPayday: diffDays(today, nextPayday),
    horizonEndExclusive,
    liquidAccounts: liquidAccounts(fx).map((a) => ({
      ...accountRef(a),
      balance: balanceAt(fx, a, today),
    })),
    currentBalance,
    availableUntilPayday,
    components,
    shortfall,
    series,
    lowestPoint: lowest,
    projectedBalanceBeforePayday: beforePayday?.balance ?? currentBalance,
    milestones,
    plannedItems,
    overdueCount: plannedItems.filter((p) => p.overdue).length,
  };
}

/** Tóm tắt ứng từ kỳ kế vào kỳ `row` (advance chưa bị đảo). */
function advanceSummaryFor(fx: Fixture, row: BudgetPeriodRow | undefined): AdvanceSummaryVM | null {
  if (!row) return null;
  const nextRange = payPeriodContaining(row.endExclusive, fx.settings.payDay);
  const nextRow = fx.budgetPeriods.find((p) => p.start === row.endExclusive);
  if (!nextRow) return null;
  const advances = fx.budgetMovements.filter(
    (m) =>
      m.kind === "advance" &&
      m.toPeriodId === row.id &&
      m.fromPeriodId === nextRow.id &&
      !fx.budgetMovements.some((r) => r.reversesMovementId === m.id),
  );
  if (advances.length === 0) return null;
  const nextBudget = computeStubBudget(fx, nextRow);
  const L = lookup(fx);
  const perCategory = new Map<string, number>();
  for (const m of advances) {
    const key = m.fromCategoryId ?? "";
    perCategory.set(key, (perCategory.get(key) ?? 0) + m.amount);
  }
  const items = [...perCategory].map(([key, amount]) => {
    const line = nextBudget.get(key);
    return {
      category: key ? categoryRef(L.category(key)) : null,
      amount: yen(amount),
      nextPeriodBase: line?.base ?? yen(0),
      nextPeriodRemaining: line?.remaining ?? yen(0),
    };
  });
  return {
    nextPeriod: {
      ...toDateRangeVM(
        { start: nextRow.start, endExclusive: nextRow.endExclusive ?? nextRange.endExclusive },
        yearOf(fx.today),
      ),
      periodId: nextRow.id,
    },
    owedToNextPeriod: sumYen(items.map((i) => i.amount)),
    nextPeriodRemaining: sumYen(items.map((i) => i.nextPeriodRemaining)),
    items,
  };
}

/** Kỳ ngân sách chứa `anchor`: bản ghi đã lưu, hoặc kỳ ảo (id "") để xem trước theo mặc định. */
function budgetPeriodAt(
  fx: Fixture,
  anchor: LocalDate,
): { row: BudgetPeriodRow | undefined; period: BudgetPeriodRow } {
  const row = periodRowContaining(fx, anchor);
  if (row) return { row, period: row };
  const range =
    fx.settings.budgetMode === "calendar_month"
      ? periodContaining("month", anchor, { payDay: fx.settings.payDay })
      : payPeriodContaining(anchor, fx.settings.payDay);
  return {
    row: undefined,
    period: {
      id: "",
      start: range.start,
      endExclusive: range.endExclusive,
      mode: fx.settings.budgetMode,
      isTransition: false,
      status: "open",
      closedAt: null,
      createdAt: 0,
    },
  };
}

function budgetPeriodRefFor(fx: Fixture, at: ReturnType<typeof budgetPeriodAt>): BudgetPeriodRefVM {
  return { ...periodRef(fx, at.period, at.row), status: at.row?.status ?? "not_created" };
}

// ---------------------------------------------------------------------------
// View-model công khai
// ---------------------------------------------------------------------------

export function fixtureCashflowVM(fx: Fixture, time?: TimeFilter): CashflowVM {
  return buildCashflow(fx, time);
}

export function fixtureOverviewVM(fx: Fixture, time?: TimeFilter): OverviewVM {
  const { current } = fx.periods;
  const ctx = { payDay: fx.settings.payDay };
  const filter = resolveStubFilter(fx, time);
  const cashflow = buildCashflow(fx, filter.time);

  // Chi tiêu: phần đã trôi qua của khoảng lọc, so với cùng mốc kỳ trước cùng loại.
  const elapsedDays = diffDays(filter.elapsed.start, filter.elapsed.endExclusive);
  const prevFull = resolveTimeFilter(shiftTimeFilter(filter.time, -1, ctx), ctx);
  const prevRange = {
    start: prevFull.start,
    endExclusive: minDate(addDays(prevFull.start, Math.max(elapsedDays, 0)), prevFull.endExclusive),
  };
  const spentNow = spentByCategory(fx, filter.elapsed);
  const spentPrev = spentByCategory(fx, prevRange);
  const byCategory: CategorySpendComparisonVM[] = fx.categories
    .filter((c) => c.kind === "expense")
    .map((c) => ({
      category: categoryRef(c),
      ...compare(yen(spentNow.get(c.id) ?? 0), yen(spentPrev.get(c.id) ?? 0)),
    }))
    .filter((c) => c.current !== 0 || c.previous !== 0)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  // Ngân sách + advanceSummary: kỳ đã lưu chứa ngày neo của bộ lọc (D4a).
  const at = budgetPeriodAt(fx, filter.anchor);
  const { lines } = budgetLines(fx, at.period);
  const totals = sumLines(lines);

  return {
    today: fx.today,
    period: periodRef(fx, current, periodRowContaining(fx, fx.today)),
    nextPayday: cashflow.nextPayday,
    daysUntilPayday: cashflow.daysUntilPayday,
    filter: {
      time: filter.time,
      range: toDateRangeVM(filter.range, yearOf(fx.today)),
      anchor: filter.anchor,
    },
    headline: {
      availableUntilPayday: cashflow.availableUntilPayday,
      currentBalance: cashflow.currentBalance,
      lowestProjected: cashflow.lowestPoint,
    },
    shortfall: cashflow.shortfall,
    accountWarnings: fixtureAccountsVM(fx).warnings,
    spending: {
      range: toDateRangeVM(filter.elapsed, yearOf(fx.today)),
      thisPeriod: compare(totalSpent(spentNow), totalSpent(spentPrev)),
      previousPeriod: toDateRangeVM(prevRange, yearOf(fx.today)),
      byCategory,
    },
    incomeInRange: incomeIn(fx, filter.elapsed),
    cashflowSeries: cashflow.series,
    budget: {
      period: budgetPeriodRefFor(fx, at),
      isPreview: at.row === undefined,
      lines,
      totals: {
        adjustedLimit: totals.adjustedLimit,
        spent: totals.spent,
        remaining: totals.remaining,
      },
      overspentCount: lines.filter((l) => l.status === "over").length,
    },
    advanceSummary: advanceSummaryFor(fx, at.row),
    spentToday: [
      ...spentByCategory(fx, { start: fx.today, endExclusive: addDays(fx.today, 1) }),
    ].map(([categoryId, amount]) => ({ categoryId, amount: yen(amount) })),
    spentByDay: [
      ...spentByCategory(fx, { start: fx.today, endExclusive: addDays(fx.today, 1) }),
    ].map(([categoryId, amount]) => ({ date: fx.today, categoryId, amount: yen(amount) })),
    workCalendar: DEFAULT_WORK_CALENDAR,
    upcoming: cashflow.plannedItems.filter((p) => p.date < cashflow.nextPayday),
    isEmpty: fx.transactions.length === 0,
  };
}

function transactionRow(
  fx: Fixture,
  t: TransactionRow,
  perspectiveAccountId?: string,
): TransactionRowVM {
  const L = lookup(fx);
  const splits = fx.transactionSplits
    .filter((s) => s.transactionId === t.id)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s) => ({
      id: s.id,
      category: categoryRef(L.category(s.categoryId)),
      amount: yen(s.amount),
      note: s.note,
    }));
  const feeTx =
    t.type === "transfer" ? liveTx(fx).find((x) => x.feeOfTransactionId === t.id) : undefined;
  const feeSplit = feeTx
    ? fx.transactionSplits.find((s) => s.transactionId === feeTx.id)
    : undefined;
  const closed = fx.budgetPeriods.some(
    (p) => p.status === "closed" && p.start <= t.date && t.date < p.endExclusive,
  );
  return {
    id: t.id,
    type: t.type,
    date: t.date,
    amount: yen(t.amount),
    signedAmount: yen(effectOn(t, perspectiveAccountId ?? t.accountId)),
    account: accountRef(L.account(t.accountId)),
    toAccount: t.toAccountId ? accountRef(L.account(t.toAccountId)) : null,
    merchant: t.merchant,
    note: t.note,
    splits,
    primaryCategory: splits.length === 1 ? (splits[0]?.category ?? null) : null,
    fee:
      feeTx && feeSplit
        ? {
            transactionId: feeTx.id,
            amount: yen(feeTx.amount),
            account: accountRef(L.account(feeTx.accountId)),
            category: categoryRef(L.category(feeSplit.categoryId)),
          }
        : null,
    feeOfTransactionId: t.feeOfTransactionId,
    matchedPlannedItemId: fx.plannedItems.find((p) => p.matchedTransactionId === t.id)?.id ?? null,
    inClosedPeriod: closed,
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function fixtureTransactionRowVM(fx: Fixture, id: string): TransactionRowVM | null {
  const t = liveTx(fx).find((x) => x.id === id);
  return t ? transactionRow(fx, t) : null;
}

export function fixtureFormOptions(fx: Fixture): FormOptionsVM {
  return {
    accounts: [...fx.accounts].sort((a, b) => a.sortOrder - b.sortOrder).map(accountRef),
    categories: [...fx.categories].sort((a, b) => a.sortOrder - b.sortOrder).map(categoryRef),
    goals: fx.goals.filter((g) => g.archivedAt === null).map((g) => ({ id: g.id, name: g.name })),
  };
}

/** Tham chiếu theo id; id lạ → AppError NOT_FOUND (để stub action trả lỗi giống thật). */
export function fixtureAccountRef(fx: Fixture, id: string): AccountRef {
  const a = fx.accounts.find((x) => x.id === id);
  if (!a) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản");
  return accountRef(a);
}

export function fixtureCategoryRef(fx: Fixture, id: string): CategoryRef {
  const c = fx.categories.find((x) => x.id === id);
  if (!c) throw new AppError("NOT_FOUND", "Không tìm thấy danh mục");
  return categoryRef(c);
}

export function fixturePlannedRef(fx: Fixture, p: PlannedItemRow): PlannedItemRef {
  return plannedRef(fx, p);
}

export function fixtureMovementVM(fx: Fixture, m: BudgetMovementRow): BudgetMovementVM {
  return movementVM(fx, m);
}

export function fixtureTransactionListVM(
  fx: Fixture,
  query: TransactionListQueryData,
): TransactionListVM {
  const time = query.time ?? defaultTimeFilter(fx.today, fx.settings.budgetMode);
  const range = resolveTimeFilter(time, { payDay: fx.settings.payDay });
  const q = query.q?.toLowerCase();
  const matching = liveTx(fx)
    .filter((t) => rangeContains(range, t.date))
    .filter(
      (t) =>
        !query.accountId || t.accountId === query.accountId || t.toAccountId === query.accountId,
    )
    .filter((t) => !query.type || t.type === query.type)
    .filter(
      (t) =>
        !query.categoryId ||
        fx.transactionSplits.some(
          (s) => s.transactionId === t.id && s.categoryId === query.categoryId,
        ),
    )
    .filter((t) => !q || `${t.merchant ?? ""} ${t.note ?? ""}`.toLowerCase().includes(q))
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt));

  const totalItems = matching.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const items = matching
    .slice((page - 1) * query.pageSize, page * query.pageSize)
    .map((t) => transactionRow(fx, t, query.accountId));

  return {
    dailySpending: [],
    query: { ...query, time, page },
    range: toDateRangeVM(range, yearOf(fx.today)),
    items,
    pagination: { page, pageSize: query.pageSize, totalItems, totalPages },
    totals: {
      income: yen(matching.filter((t) => t.type === "income").reduce((s, t) => s + t.amount, 0)),
      spending: yen(
        matching.reduce(
          (s, t) => s + (t.type === "expense" ? t.amount : t.type === "refund" ? -t.amount : 0),
          0,
        ),
      ),
      transferCount: matching.filter((t) => t.type === "transfer").length,
    },
    options: fixtureFormOptions(fx),
  };
}

export function fixtureAccountsVM(fx: Fixture): AccountsVM {
  const accounts: AccountVM[] = [...fx.accounts]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((a) => {
      const txs = liveTx(fx).filter((t) => t.accountId === a.id || t.toAccountId === a.id);
      const last = txs.reduce<LocalDate | null>(
        (m, t) => (m === null ? t.date : maxDate(m, t.date)),
        null,
      );
      return {
        id: a.id,
        name: a.name,
        type: a.type,
        balance: balanceAt(fx, a, fx.today),
        openingBalance: yen(a.openingBalance),
        openingDate: a.openingDate,
        includeInCashflow: a.includeInCashflow,
        sortOrder: a.sortOrder,
        archived: a.archivedAt !== null,
        archivedAt: a.archivedAt,
        hasHistory: txs.length > 0 || fx.plannedItems.some((p) => p.accountId === a.id),
        transactionCount: txs.length,
        pendingPlannedCount: fx.plannedItems.filter(
          (p) => p.accountId === a.id && p.status === "planned",
        ).length,
        lastActivityDate: last,
      };
    });
  const active = accounts.filter((a) => !a.archived);
  return {
    asOf: fx.today,
    accounts,
    warnings: negativeBalanceWarnings(accounts, "JPY"),
    totals: {
      liquid: sumYen(active.filter((a) => a.includeInCashflow).map((a) => a.balance)),
      creditCardDebt: sumYen(
        active.filter((a) => a.type === "credit_card" && a.balance < 0).map((a) => yen(-a.balance)),
      ),
      net: sumYen(active.map((a) => a.balance)),
    },
  };
}

export function fixtureBudgetPeriodVM(fx: Fixture, anchor: LocalDate = fx.today): BudgetPeriodVM {
  const payDay = fx.settings.payDay;
  const range = payPeriodContaining(anchor, payDay);
  const row = periodRowContaining(fx, anchor);
  const virtual: BudgetPeriodRow = row ?? {
    id: "",
    start: range.start,
    endExclusive: range.endExclusive,
    mode: fx.settings.budgetMode,
    isTransition: false,
    status: "open",
    closedAt: null,
    createdAt: 0,
  };
  const { lines, unassigned } = budgetLines(fx, virtual);
  const prevRange = payPeriodContaining(addDays(range.start, -1), payDay);
  const nextRange = payPeriodContaining(range.endExclusive, payDay);
  const prevRow = fx.budgetPeriods.find((p) => p.start === prevRange.start);
  const nextRow = fx.budgetPeriods.find((p) => p.start === nextRange.start);
  const movements = row
    ? fx.budgetMovements
        .filter((m) => m.fromPeriodId === row.id || m.toPeriodId === row.id)
        .sort((a, b) => b.createdAt - a.createdAt)
        .map((m) => movementVM(fx, m))
    : [];
  const ended = fx.today >= range.endExclusive;
  const status = row?.status ?? "not_created";
  const blockers: string[] = [];
  if (!ended) blockers.push("Kỳ chưa kết thúc");
  if (status === "closed") blockers.push("Kỳ đã chốt");
  if (status === "not_created") blockers.push("Kỳ chưa được tạo");

  const activeExpense = fx.categories.filter((c) => c.kind === "expense" && c.archivedAt === null);
  const setup = row
    ? null
    : {
        previewAllocations: activeExpense
          .filter((c) => c.defaultLimit !== null)
          .map((c) => ({ category: categoryRef(c), amount: yen(c.defaultLimit ?? 0) })),
        previewTotal: sumYen(activeExpense.map((c) => yen(c.defaultLimit ?? 0))),
        categoriesWithoutDefault: activeExpense
          .filter((c) => c.defaultLimit === null)
          .map(categoryRef),
      };

  return {
    today: fx.today,
    period: { ...periodRef(fx, range, row), status },
    isPreview: row === undefined,
    setup,
    previousPeriod: periodRef(fx, prevRange, prevRow),
    nextPeriod: periodRef(fx, nextRange, nextRow),
    lines,
    unassigned,
    totals: sumLines(lines),
    movements,
    advanceSummary: advanceSummaryFor(fx, row),
    warnings: [
      ...lines
        .filter((l) => l.remaining < 0)
        .map((l) => ({
          code: "CATEGORY_OVERSPENT" as const,
          message: `${l.category.name} vượt ${-l.remaining} yên`,
          categoryId: l.category.id,
          amount: yen(-l.remaining),
        })),
      ...(unassigned.remaining < 0
        ? [
            {
              code: "UNASSIGNED_NEGATIVE" as const,
              message: "Quỹ Chưa phân bổ đang âm",
              categoryId: null,
              amount: yen(-unassigned.remaining),
            },
          ]
        : []),
    ],
    reviewFlags: row
      ? fx.periodReviewFlags
          .filter((f) => f.periodId === row.id)
          .map((f) => ({
            id: f.id,
            reason: f.reason,
            message: f.message,
            transactionId: f.transactionId,
            movementId: f.movementId,
            createdAt: f.createdAt,
            resolvedAt: f.resolvedAt,
          }))
      : [],
    closing: {
      status,
      closedAt: row?.closedAt ?? null,
      canClose: blockers.length === 0,
      blockers,
      rolloverPreview: lines
        .filter((l) => l.remaining > 0)
        .map((l) => ({
          category: l.category,
          policy: l.category.rolloverPolicy,
          amount: l.remaining,
          destinationLabel:
            l.category.rolloverPolicy === "carry"
              ? `${l.category.name} · ${toDateRangeVM(nextRange, yearOf(fx.today)).label}`
              : l.category.rolloverPolicy === "return_unassigned"
                ? `Chưa phân bổ · ${toDateRangeVM(nextRange, yearOf(fx.today)).label}`
                : (l.category.rolloverGoal?.name ?? "Quỹ mục tiêu"),
        })),
      overspent: lines
        .filter((l) => l.remaining < 0)
        .map((l) => ({ category: l.category, remaining: l.remaining })),
    },
  };
}

export function fixtureSettingsVM(
  fx: Fixture,
  owner: { email: string; name: string | null },
): SettingsVM {
  const L = lookup(fx);
  const history = [...fx.payScheduleHistory]
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))
    .map((h) => ({
      payDay: h.payDay,
      budgetMode: h.budgetMode,
      effectiveFrom: h.effectiveFrom,
      createdAt: h.createdAt,
    }));
  const lastCreatedEnd = fx.budgetPeriods.reduce<LocalDate>(
    (m, p) => maxDate(m, p.endExclusive),
    fx.periods.current.endExclusive,
  );
  const categories: CategorySettingsVM[] = [...fx.categories]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((c) => {
      const goal = c.rolloverGoalId ? L.goal(c.rolloverGoalId) : null;
      return {
        ...categoryRef(c),
        rolloverPolicy: c.rolloverPolicy,
        rolloverGoal: goal ? { id: goal.id, name: goal.name } : null,
        defaultLimit: c.defaultLimit === null ? null : yen(c.defaultLimit),
        sortOrder: c.sortOrder,
        archivedAt: c.archivedAt,
        hasHistory:
          fx.transactionSplits.some((s) => s.categoryId === c.id) ||
          fx.budgetAllocations.some((a) => a.categoryId === c.id),
      };
    });
  return {
    owner,
    settings: {
      payDay: fx.settings.payDay,
      budgetMode: fx.settings.budgetMode,
      reserveAmount: yen(fx.settings.reserveAmount),
      forecastExtraDays: fx.settings.forecastExtraDays,
      paydayEarly: fx.settings.paydayEarly,
      currency: fx.settings.currency,
      onboardingCompleted: fx.settings.onboardingCompleted,
    },
    schedule: { current: history[0] ?? null, history, nextEffectiveFrom: lastCreatedEnd },
    currencyChanges: [],
    categories,
    goals: fx.goals.filter((g) => g.archivedAt === null).map((g) => ({ id: g.id, name: g.name })),
  };
}

/** Tiện cho test: dòng ngân sách thô của một kỳ fixture (key "" = Chưa phân bổ). */
export function fixtureBudgetAmounts(
  fx: Fixture,
  periodStart: LocalDate,
): Map<string, BudgetLineAmounts> {
  const row = fx.budgetPeriods.find((p) => p.start === periodStart);
  if (!row) throw new Error(`fixture: không có kỳ ${periodStart}`);
  return computeStubBudget(fx, row);
}
