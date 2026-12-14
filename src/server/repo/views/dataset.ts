/**
 * Dữ liệu cho view-model (BE-3): các bảng nhỏ (cài đặt, tài khoản, danh mục, kỳ, hạn mức, sổ cái
 * ngân sách, kế hoạch, cờ, snapshot) nạp đủ; giao dịch CHỈ nạp trong một khoảng ngày liền mạch mà
 * trang cần (`span`), còn số dư trước khoảng đó tính bằng SUM ở SQL. Mọi phép tính đi qua
 * `src/domain/*`.
 *
 * Không import `server-only` để script (in OverviewVM) dùng được; query gọi qua `requireOwner()`.
 */
import { asc, isNull, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import {
  computeBudgetPeriod,
  findPeriodContaining,
  nextPeriodAfter,
  planPeriodsToCover,
  previousPeriodBefore,
  prorateLimit,
  transitionProration,
  type BaseMovementKind,
  type BudgetMovement,
  type BudgetPeriodComputation,
  type PaySchedule,
  type PeriodShape,
} from "@/domain/budget";
import type { CashflowAccount, GoalReserve, PlannedFlow } from "@/domain/cashflow";
import { addDays, maxDate, minDate, type DateRange, type LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import { spendingByCategory } from "@/domain/spending";
import type { LedgerTransaction } from "@/domain/transactions";
import type { Executor } from "../executor";
import {
  toBudgetCategory,
  toBudgetMovement,
  toCashflowAccount,
  toLocalDate,
  toPlannedFlow,
} from "../mappers";
import { BASELINE_EFFECTIVE_FROM, DEFAULT_SETTINGS } from "../settings";
import { loadLedger, sumEffectsBefore } from "../transactions";
import {
  loadCashflowPlanning,
  type CardPaymentFlow,
  type VirtualOccurrence,
} from "./planning-flows";

/** Các bảng nhỏ, nạp đủ (không phụ thuộc số giao dịch). */
export interface CoreData {
  today: LocalDate;
  settings: {
    payDay: number;
    budgetMode: s.SettingsRow["budgetMode"];
    reserveAmount: number;
    forecastExtraDays: number;
    /** D18. */
    currency: s.SettingsRow["currency"];
    moneyEpoch: number;
    /** #33: ngày tiền lương về lùi về ngày làm việc trước. */
    paydayEarly: boolean;
    onboardingCompleted: boolean;
    createdAt: number | null;
  };
  scheduleRows: s.PayScheduleRow[];
  schedules: PaySchedule[];
  accounts: s.AccountRow[];
  categories: s.CategoryRow[];
  goals: s.GoalRow[];
  periods: s.BudgetPeriodRow[];
  allocations: s.BudgetAllocationRow[];
  movementRows: s.BudgetMovementRow[];
  movements: BudgetMovement[];
  plannedRows: s.PlannedItemRow[];
  reviewFlags: s.PeriodReviewFlagRow[];
  /** Snapshot lúc chốt kỳ (bất biến). */
  snapshots: s.PeriodSnapshotRow[];
  accountById: Map<string, s.AccountRow>;
  categoryById: Map<string, s.CategoryRow>;
  goalById: Map<string, s.GoalRow>;
  periodById: Map<string, s.BudgetPeriodRow>;
  plannedFlows: PlannedFlow[];
  /** Ngày giao dịch (còn hiệu lực) sớm nhất; null nếu chưa có. */
  firstTransactionDate: LocalDate | null;
  /** FE-6: min(ngày số dư đầu các tài khoản, giao dịch đầu tiên); null nếu chưa có gì. */
  dataStartDate: LocalDate | null;
}

export interface DataSet extends CoreData {
  /** Khoảng `[start, endExclusive)` đã nạp giao dịch; builder chỉ được đọc ledger trong khoảng này. */
  span: DateRange;
  /** Giao dịch còn hiệu lực có ngày trong `span`. */
  ledger: LedgerTransaction[];
  /**
   * Tài khoản với số dư "đầu" dời tới trước `span` (số dư đầu + Σ tác động trước `span.start`,
   * tính bằng SQL), để `accountBalances(cashflowAccounts, ledger, d)` đúng với mọi d ≥ span.start − 1.
   */
  cashflowAccounts: CashflowAccount[];
  hasTransactions: boolean;
  /** Đợt 2 (D7, D14.1): tiền giữ cho quỹ, đã trừ goal_spendings. */
  goalReserve: GoalReserve;
  /** Kỳ sao kê thẻ: còn phải trả (đã trừ phần đã trả), dùng cho mốc trả thẻ. */
  cardPayments: CardPaymentFlow[];
  /** Lần định kỳ chưa sinh kế hoạch, hiện dạng ảo trong dự báo. */
  virtualOccurrences: VirtualOccurrence[];
  /** D19: số tiền tính khi đọc của kế hoạch trả thẻ (0 = đã trả đủ). */
  plannedAmountOverrides: Map<string, Yen>;
}

export async function loadCore(ex: Executor, today: LocalDate): Promise<CoreData> {
  const [
    settingsRows,
    scheduleRows,
    accounts,
    categories,
    goals,
    periods,
    allocations,
    movementRows,
    plannedRows,
    reviewFlags,
    snapshots,
    firstTx,
  ] = await Promise.all([
    ex.select().from(s.settings),
    ex.select().from(s.payScheduleHistory).orderBy(asc(s.payScheduleHistory.effectiveFrom)),
    ex.select().from(s.accounts).orderBy(asc(s.accounts.sortOrder), asc(s.accounts.name)),
    ex.select().from(s.categories).orderBy(asc(s.categories.sortOrder), asc(s.categories.name)),
    ex.select().from(s.goals).orderBy(asc(s.goals.sortOrder), asc(s.goals.name)),
    ex.select().from(s.budgetPeriods).orderBy(asc(s.budgetPeriods.start)),
    ex.select().from(s.budgetAllocations),
    ex.select().from(s.budgetMovements).orderBy(asc(s.budgetMovements.createdAt)),
    ex
      .select()
      .from(s.plannedItems)
      .orderBy(asc(s.plannedItems.date), asc(s.plannedItems.createdAt)),
    ex.select().from(s.periodReviewFlags).orderBy(asc(s.periodReviewFlags.createdAt)),
    ex.select().from(s.periodSnapshots),
    ex
      .select({ date: sql<string | null>`min(${s.transactions.date})` })
      .from(s.transactions)
      .where(isNull(s.transactions.deletedAt)),
  ]);
  const firstTransactionDate = (firstTx[0]?.date ?? null) as LocalDate | null;
  const dataStartDate = [
    ...accounts.map((a) => a.openingDate as LocalDate),
    ...(firstTransactionDate ? [firstTransactionDate] : []),
  ].reduce<LocalDate | null>((m, d) => (m === null || d < m ? d : m), null);

  const row = settingsRows[0];
  const settings: CoreData["settings"] = {
    payDay: row?.payDay ?? DEFAULT_SETTINGS.payDay,
    budgetMode: row?.budgetMode ?? DEFAULT_SETTINGS.budgetMode,
    reserveAmount: row?.reserveAmount ?? DEFAULT_SETTINGS.reserveAmount,
    forecastExtraDays: row?.forecastExtraDays ?? DEFAULT_SETTINGS.forecastExtraDays,
    currency: row?.currency ?? DEFAULT_SETTINGS.currency,
    moneyEpoch: row?.moneyEpoch ?? DEFAULT_SETTINGS.moneyEpoch,
    paydayEarly: row?.paydayEarly ?? DEFAULT_SETTINGS.paydayEarly,
    onboardingCompleted: row?.onboardingCompleted ?? false,
    createdAt: row?.createdAt ?? null,
  };
  const schedules: PaySchedule[] =
    scheduleRows.length > 0
      ? scheduleRows.map((r) => ({
          payDay: r.payDay,
          budgetMode: r.budgetMode,
          effectiveFrom: toLocalDate(r.effectiveFrom),
        }))
      : [
          {
            payDay: settings.payDay,
            budgetMode: settings.budgetMode,
            effectiveFrom: BASELINE_EFFECTIVE_FROM,
          },
        ];

  const movementById = new Map(movementRows.map((m) => [m.id, m]));
  const movements = movementRows.map((m) =>
    toBudgetMovement(
      m,
      m.kind === "reversal" && m.reversesMovementId
        ? ((movementById.get(m.reversesMovementId)?.kind ?? null) as BaseMovementKind | null)
        : null,
    ),
  );

  return {
    today,
    settings,
    scheduleRows,
    schedules,
    accounts,
    categories,
    goals,
    periods,
    allocations,
    movementRows,
    movements,
    plannedRows,
    reviewFlags,
    snapshots,
    accountById: new Map(accounts.map((a) => [a.id, a])),
    categoryById: new Map(categories.map((c) => [c.id, c])),
    goalById: new Map(goals.map((g) => [g.id, g])),
    periodById: new Map(periods.map((p) => [p.id, p])),
    plannedFlows: plannedRows.map(toPlannedFlow),
    firstTransactionDate,
    dataStartDate,
  };
}

/** Khoảng rỗng ngay sau hôm nay: không nạp giao dịch, số dư = số dư cuối ngày hôm nay. */
export const emptySpan = (today: LocalDate): DateRange => {
  const d = addDays(today, 1);
  return { start: d, endExclusive: d };
};

/** Bao các khoảng (bỏ khoảng rỗng) thành một khoảng liền mạch; luôn chứa `[x, x)` của `floor`. */
export function coverRanges(ranges: readonly DateRange[], floor: DateRange): DateRange {
  let start = floor.start;
  let end = floor.endExclusive;
  for (const r of ranges) {
    if (r.endExclusive <= r.start) continue;
    start = minDate(start, r.start);
    end = maxDate(end, r.endExclusive);
  }
  return { start, endExclusive: maxDate(start, end) };
}

/**
 * Nạp core rồi giao dịch trong `span(core)` (mặc định: rỗng, chỉ có số dư đến hết hôm nay).
 * Tổng cộng: 12 câu đọc bảng nhỏ (gồm ngày giao dịch đầu tiên) + 2 câu SUM số dư + 1 câu giao dịch
 * (JOIN dòng tách), chạy song song.
 */
export async function loadDataSet(
  ex: Executor,
  today: LocalDate,
  span?: (core: CoreData) => DateRange,
  /** `planning: false` khi trang không dùng dòng tiền (bỏ nạp quỹ/định kỳ/thẻ). */
  opts: { planning?: boolean } = {},
): Promise<DataSet> {
  const core = await loadCore(ex, today);
  const range = coverRanges([span ? span(core) : emptySpan(today)], emptySpan(today));
  const horizon = addDays(
    resolvePeriod(core, today).shape.endExclusive,
    Math.max(0, core.settings.forecastExtraDays),
  );
  const [before, ledger, planning] = await Promise.all([
    sumEffectsBefore(ex, range.start),
    range.endExclusive > range.start ? loadLedger(ex, { range }) : Promise.resolve([]),
    opts.planning === false
      ? Promise.resolve({
          goalReserve: { total: yen(0), byGoal: new Map<string, Yen>() },
          plannedAmountOverrides: new Map<string, Yen>(),
          plannedFlows: core.plannedFlows,
          cardPayments: [],
          virtualOccurrences: [],
        })
      : loadCashflowPlanning(ex, core, today, horizon),
  ]);
  const hasTransactions = core.firstTransactionDate !== null;
  const cashflowAccounts = core.accounts.map((a) => {
    const acc = toCashflowAccount(a);
    return { ...acc, openingBalance: yen(acc.openingBalance + (before.get(a.id) ?? 0)) };
  });
  return {
    ...core,
    plannedFlows: planning.plannedFlows,
    span: range,
    ledger,
    cashflowAccounts,
    hasTransactions,
    goalReserve: planning.goalReserve,
    cardPayments: planning.cardPayments,
    virtualOccurrences: planning.virtualOccurrences,
    plannedAmountOverrides: planning.plannedAmountOverrides,
  };
}

// ---------------------------------------------------------------------------
// Kỳ: đã lưu hoặc dự kiến (query đọc không tạo kỳ, D6a)
// ---------------------------------------------------------------------------

export interface ResolvedPeriod {
  row: s.BudgetPeriodRow | null;
  shape: PeriodShape;
}

const shapeOf = (p: s.BudgetPeriodRow): PeriodShape => ({
  start: toLocalDate(p.start),
  endExclusive: toLocalDate(p.endExclusive),
  mode: p.mode,
  isTransition: p.isTransition,
});

const storedRanges = (ds: CoreData) =>
  ds.periods.map((p) => ({
    start: toLocalDate(p.start),
    endExclusive: toLocalDate(p.endExclusive),
  }));

/** Kỳ chứa `date`: bản ghi đã lưu, hoặc hình dạng kỳ sẽ được tạo theo lịch hiện hành. */
export function resolvePeriod(ds: CoreData, date: LocalDate): ResolvedPeriod {
  const stored = findPeriodContaining(ds.periods, date);
  if (stored) return { row: stored, shape: shapeOf(stored) };
  const planned = planPeriodsToCover(storedRanges(ds), ds.schedules, date);
  const shape = findPeriodContaining(planned, date);
  if (!shape) throw new Error(`Không lập được kỳ chứa ${date}`);
  return { row: null, shape };
}

export function resolveNextPeriod(ds: CoreData, period: ResolvedPeriod): ResolvedPeriod {
  const stored = ds.periods.find((p) => p.start === period.shape.endExclusive);
  if (stored) return { row: stored, shape: shapeOf(stored) };
  if (period.row) return { row: null, shape: nextPeriodAfter(period.shape, ds.schedules) };
  return resolvePeriod(ds, period.shape.endExclusive);
}

export function resolvePreviousPeriod(ds: CoreData, period: ResolvedPeriod): ResolvedPeriod {
  const stored = ds.periods.find((p) => p.endExclusive === period.shape.start);
  if (stored) return { row: stored, shape: shapeOf(stored) };
  if (ds.periods.length === 0 || period.row) {
    return { row: null, shape: previousPeriodBefore(period.shape, ds.schedules) };
  }
  // Kỳ dự kiến ở tương lai: kỳ trước nó cũng là kỳ dự kiến (hoặc đã lưu) trong chuỗi liên tục.
  return resolvePeriod(ds, addDays(period.shape.start, -1));
}

// ---------------------------------------------------------------------------
// Ngân sách: luôn qua `computeBudgetPeriod`
// ---------------------------------------------------------------------------

export function budgetCategories(ds: CoreData) {
  return ds.categories.filter((c) => c.kind === "expense").map(toBudgetCategory);
}

export function rangeOf(p: ResolvedPeriod): DateRange {
  return { start: p.shape.start, endExclusive: p.shape.endExclusive };
}

/**
 * Tính ngân sách kỳ đã lưu; kỳ chưa tạo thì xem trước với base = `default_limit` (D6a), không có
 * movement nào (movement luôn trỏ tới kỳ đã lưu).
 */
export function computeBudget(ds: DataSet, period: ResolvedPeriod): BudgetPeriodComputation {
  const range = rangeOf(period);
  const spending = spendingByCategory(ds.ledger, range);
  if (period.row) {
    const id = period.row.id;
    return computeBudgetPeriod(
      { id, ...range },
      {
        categories: budgetCategories(ds),
        allocations: ds.allocations
          .filter((a) => a.periodId === id)
          .map((a) => ({ categoryId: a.categoryId, amount: yen(a.amount) })),
        movements: ds.movements.filter((m) => m.fromPeriodId === id || m.toPeriodId === id),
        spending,
      },
    );
  }
  return computeBudgetPeriod(
    { id: `preview:${range.start}`, ...range },
    {
      categories: budgetCategories(ds),
      allocations: defaultAllocations(ds, period.shape),
      movements: [],
      spending,
    },
  );
}

/** Hạn mức mặc định của các danh mục chi đang hoạt động (D6a). */
export function defaultAllocations(ds: CoreData, shape?: PeriodShape) {
  const proration = shape ? transitionProration(shape, ds.schedules) : null;
  return ds.categories
    .filter((c) => c.kind === "expense" && c.archivedAt === null && c.defaultLimit !== null)
    .map((c) => ({ categoryId: c.id, amount: yen(prorateLimit(c.defaultLimit!, proration)) }));
}
