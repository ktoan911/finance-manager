/**
 * Nạp một lần toàn bộ dữ liệu nghiệp vụ (một chủ tài khoản, quy mô cá nhân) để dựng view-model
 * nhất quán trong cùng một lần đọc. Mọi phép tính đi qua `src/domain/*`.
 *
 * Không import `server-only` để script (in OverviewVM) dùng được; query gọi qua `requireOwner()`.
 */
import { asc } from "drizzle-orm";
import * as s from "@/db/schema";
import {
  computeBudgetPeriod,
  findPeriodContaining,
  nextPeriodAfter,
  planPeriodsToCover,
  previousPeriodBefore,
  type BaseMovementKind,
  type BudgetMovement,
  type BudgetPeriodComputation,
  type PaySchedule,
  type PeriodShape,
} from "@/domain/budget";
import type { CashflowAccount, PlannedFlow } from "@/domain/cashflow";
import { addDays, type DateRange, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { spendingByCategory } from "@/domain/spending";
import type { LedgerTransaction } from "@/domain/transactions";
import type { Executor } from "../executor";
import {
  toBudgetCategory,
  toBudgetMovement,
  toCashflowAccount,
  toLedgerTransaction,
  toLocalDate,
  toPlannedFlow,
} from "../mappers";
import { BASELINE_EFFECTIVE_FROM, DEFAULT_SETTINGS } from "../settings";

export interface DataSet {
  settings: {
    payDay: number;
    budgetMode: s.SettingsRow["budgetMode"];
    reserveAmount: number;
    forecastExtraDays: number;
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
  /** Mọi giao dịch (kể cả đã xóa mềm) và dòng tách. */
  transactionRows: s.TransactionRow[];
  splitsByTx: Map<string, s.TransactionSplitRow[]>;
  /** Giao dịch còn hiệu lực, dạng domain. */
  ledger: LedgerTransaction[];
  plannedRows: s.PlannedItemRow[];
  reviewFlags: s.PeriodReviewFlagRow[];
  /** Đếm nhanh để biết danh mục/tài khoản đã có lịch sử chưa. */
  snapshotCategoryIds: Set<string>;
  /** Snapshot lúc chốt kỳ (bất biến). */
  snapshots: s.PeriodSnapshotRow[];
  // Tra cứu
  accountById: Map<string, s.AccountRow>;
  categoryById: Map<string, s.CategoryRow>;
  goalById: Map<string, s.GoalRow>;
  periodById: Map<string, s.BudgetPeriodRow>;
  cashflowAccounts: CashflowAccount[];
  plannedFlows: PlannedFlow[];
}

export async function loadDataSet(ex: Executor): Promise<DataSet> {
  const [
    settingsRows,
    scheduleRows,
    accounts,
    categories,
    goals,
    periods,
    allocations,
    movementRows,
    transactionRows,
    splitRows,
    plannedRows,
    reviewFlags,
    snapshots,
  ] = await Promise.all([
    ex.select().from(s.settings),
    ex.select().from(s.payScheduleHistory).orderBy(asc(s.payScheduleHistory.effectiveFrom)),
    ex.select().from(s.accounts).orderBy(asc(s.accounts.sortOrder), asc(s.accounts.name)),
    ex.select().from(s.categories).orderBy(asc(s.categories.sortOrder), asc(s.categories.name)),
    ex.select().from(s.goals).orderBy(asc(s.goals.sortOrder), asc(s.goals.name)),
    ex.select().from(s.budgetPeriods).orderBy(asc(s.budgetPeriods.start)),
    ex.select().from(s.budgetAllocations),
    ex.select().from(s.budgetMovements).orderBy(asc(s.budgetMovements.createdAt)),
    ex.select().from(s.transactions),
    ex.select().from(s.transactionSplits),
    ex
      .select()
      .from(s.plannedItems)
      .orderBy(asc(s.plannedItems.date), asc(s.plannedItems.createdAt)),
    ex.select().from(s.periodReviewFlags).orderBy(asc(s.periodReviewFlags.createdAt)),
    ex.select().from(s.periodSnapshots),
  ]);

  const row = settingsRows[0];
  const settings: DataSet["settings"] = {
    payDay: row?.payDay ?? DEFAULT_SETTINGS.payDay,
    budgetMode: row?.budgetMode ?? DEFAULT_SETTINGS.budgetMode,
    reserveAmount: row?.reserveAmount ?? DEFAULT_SETTINGS.reserveAmount,
    forecastExtraDays: row?.forecastExtraDays ?? DEFAULT_SETTINGS.forecastExtraDays,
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

  const splitsByTx = new Map<string, s.TransactionSplitRow[]>();
  for (const sp of splitRows) {
    const list = splitsByTx.get(sp.transactionId) ?? [];
    list.push(sp);
    splitsByTx.set(sp.transactionId, list);
  }
  for (const list of splitsByTx.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);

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
    transactionRows,
    splitsByTx,
    ledger: transactionRows
      .filter((t) => t.deletedAt === null)
      .map((t) => toLedgerTransaction(t, splitsByTx.get(t.id) ?? [])),
    plannedRows,
    reviewFlags,
    snapshots,
    snapshotCategoryIds: new Set(
      snapshots.map((x) => x.categoryId).filter((x): x is string => !!x),
    ),
    accountById: new Map(accounts.map((a) => [a.id, a])),
    categoryById: new Map(categories.map((c) => [c.id, c])),
    goalById: new Map(goals.map((g) => [g.id, g])),
    periodById: new Map(periods.map((p) => [p.id, p])),
    cashflowAccounts: accounts.map(toCashflowAccount),
    plannedFlows: plannedRows.map(toPlannedFlow),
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

const storedRanges = (ds: DataSet) =>
  ds.periods.map((p) => ({
    start: toLocalDate(p.start),
    endExclusive: toLocalDate(p.endExclusive),
  }));

/** Kỳ chứa `date`: bản ghi đã lưu, hoặc hình dạng kỳ sẽ được tạo theo lịch hiện hành. */
export function resolvePeriod(ds: DataSet, date: LocalDate): ResolvedPeriod {
  const stored = findPeriodContaining(ds.periods, date);
  if (stored) return { row: stored, shape: shapeOf(stored) };
  const planned = planPeriodsToCover(storedRanges(ds), ds.schedules, date);
  const shape = findPeriodContaining(planned, date);
  if (!shape) throw new Error(`Không lập được kỳ chứa ${date}`);
  return { row: null, shape };
}

export function resolveNextPeriod(ds: DataSet, period: ResolvedPeriod): ResolvedPeriod {
  const stored = ds.periods.find((p) => p.start === period.shape.endExclusive);
  if (stored) return { row: stored, shape: shapeOf(stored) };
  if (period.row) return { row: null, shape: nextPeriodAfter(period.shape, ds.schedules) };
  return resolvePeriod(ds, period.shape.endExclusive);
}

export function resolvePreviousPeriod(ds: DataSet, period: ResolvedPeriod): ResolvedPeriod {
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

export function budgetCategories(ds: DataSet) {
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
      allocations: defaultAllocations(ds),
      movements: [],
      spending,
    },
  );
}

/** Hạn mức mặc định của các danh mục chi đang hoạt động (D6a). */
export function defaultAllocations(ds: DataSet) {
  return ds.categories
    .filter((c) => c.kind === "expense" && c.archivedAt === null && c.defaultLimit !== null)
    .map((c) => ({ categoryId: c.id, amount: yen(c.defaultLimit!) }));
}
