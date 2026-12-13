/**
 * Sổ cái ngân sách (D6, D6a): đọc dữ liệu kỳ, tính bằng `computeBudgetPeriod`, ghi movement
 * (transfer/advance/adjustment/reversal) idempotent, chốt kỳ + snapshot + chuyển dư.
 *
 * Mọi hàm ghi ở đây phải được gọi bên trong `withWriteTransaction`.
 */
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as s from "@/db/schema";
import {
  adjustmentSides,
  advanceSides,
  computeBudgetPeriod,
  lineFor,
  planClose,
  reversalOf,
  rolloversFromSnapshot,
  sourceWarnings,
  transferSides,
  type BaseMovementKind,
  type BudgetLine,
  type BudgetMovement,
  type BudgetPeriodComputation,
  type BudgetWarning,
  type MovementSides,
  type PeriodShape,
} from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Yen } from "@/domain/money";
import { spendingByCategory } from "@/domain/spending";
import type { Executor } from "./executor";
import { toBudgetCategory, toBudgetMovement } from "./mappers";
import {
  ensureNextPeriod,
  ensurePeriodAfter,
  findNextPeriod,
  getPeriod,
  previewPeriodFor,
  type PeriodRow,
} from "./periods";
import { flagPeriods } from "./review-flags";
import { loadLedger } from "./transactions";

// ---------------------------------------------------------------------------
// Đọc
// ---------------------------------------------------------------------------

export async function loadExpenseCategories(ex: Executor) {
  const rows = await ex
    .select()
    .from(s.categories)
    .where(eq(s.categories.kind, "expense"))
    .orderBy(asc(s.categories.sortOrder), asc(s.categories.name));
  return rows;
}

/** Movement chạm kỳ (from hoặc to), kèm loại bản gốc cho reversal. */
export async function loadMovementsForPeriods(
  ex: Executor,
  periodIds: readonly string[],
): Promise<BudgetMovement[]> {
  if (periodIds.length === 0) return [];
  const original = alias(s.budgetMovements, "original");
  const rows = await ex
    .select({ m: s.budgetMovements, originalKind: original.kind })
    .from(s.budgetMovements)
    .leftJoin(original, eq(s.budgetMovements.reversesMovementId, original.id))
    .where(
      or(
        inArray(s.budgetMovements.fromPeriodId, [...periodIds]),
        inArray(s.budgetMovements.toPeriodId, [...periodIds]),
      ),
    )
    .orderBy(asc(s.budgetMovements.createdAt));
  return rows.map(({ m, originalKind }) =>
    toBudgetMovement(
      m,
      m.kind === "reversal" ? ((originalKind ?? null) as BaseMovementKind | null) : null,
    ),
  );
}

export async function computePeriodBudget(
  ex: Executor,
  period: PeriodRow,
): Promise<BudgetPeriodComputation> {
  const range = {
    start: period.start as LocalDate,
    endExclusive: period.endExclusive as LocalDate,
  };
  const [cats, allocations, movements, ledger] = await Promise.all([
    loadExpenseCategories(ex),
    ex.select().from(s.budgetAllocations).where(eq(s.budgetAllocations.periodId, period.id)),
    loadMovementsForPeriods(ex, [period.id]),
    loadLedger(ex, { range }),
  ]);
  return computeBudgetPeriod(
    { id: period.id, start: range.start, endExclusive: range.endExclusive },
    {
      categories: cats.map(toBudgetCategory),
      allocations: allocations.map((a) => ({ categoryId: a.categoryId, amount: yen(a.amount) })),
      movements,
      spending: spendingByCategory(ledger, range),
    },
  );
}

/** Bản xem trước khi kỳ chưa được tạo (D6a): base = `default_limit`, không có movement. */
export async function projectBudgetFromDefaults(
  ex: Executor,
  shape: PeriodShape,
): Promise<BudgetPeriodComputation> {
  const range = { start: shape.start, endExclusive: shape.endExclusive };
  const [cats, ledger] = await Promise.all([loadExpenseCategories(ex), loadLedger(ex, { range })]);
  return computeBudgetPeriod(
    { id: `preview:${shape.start}`, ...range },
    {
      categories: cats.map(toBudgetCategory),
      allocations: cats
        .filter((c) => c.archivedAt === null && c.defaultLimit !== null)
        .map((c) => ({ categoryId: c.id, amount: yen(c.defaultLimit!) })),
      movements: [],
      spending: spendingByCategory(ledger, range),
    },
  );
}

export async function getSnapshot(ex: Executor, periodId: string): Promise<BudgetLine[]> {
  const rows = await ex
    .select()
    .from(s.periodSnapshots)
    .where(eq(s.periodSnapshots.periodId, periodId));
  return rows.map((r) => ({
    categoryId: r.categoryId,
    base: yen(r.base),
    adjustments: yen(r.adjustments),
    transferIn: yen(r.transferIn),
    transferOut: yen(r.transferOut),
    advanceIn: yen(r.advanceIn),
    advanceOut: yen(r.advanceOut),
    rolloverIn: yen(r.rolloverIn),
    rolloverOut: yen(r.rolloverOut),
    adjustedLimit: yen(r.adjustedLimit),
    spent: yen(r.spent),
    remaining: yen(r.remaining),
  }));
}

export async function listMovementHistory(
  ex: Executor,
  periodId: string,
): Promise<BudgetMovement[]> {
  return loadMovementsForPeriods(ex, [periodId]);
}

export async function getMovement(ex: Executor, id: string): Promise<BudgetMovement> {
  const [m] = await loadMovementsById(ex, [id]);
  if (!m) throw new DomainError("NOT_FOUND", "Không tìm thấy bản ghi phân bổ");
  return m;
}

async function loadMovementsById(ex: Executor, ids: readonly string[]): Promise<BudgetMovement[]> {
  const original = alias(s.budgetMovements, "original");
  const rows = await ex
    .select({ m: s.budgetMovements, originalKind: original.kind })
    .from(s.budgetMovements)
    .leftJoin(original, eq(s.budgetMovements.reversesMovementId, original.id))
    .where(inArray(s.budgetMovements.id, [...ids]));
  return rows.map(({ m, originalKind }) =>
    toBudgetMovement(
      m,
      m.kind === "reversal" ? ((originalKind ?? null) as BaseMovementKind | null) : null,
    ),
  );
}

// ---------------------------------------------------------------------------
// Ghi movement
// ---------------------------------------------------------------------------

export interface MovementOutcome {
  movement: BudgetMovement;
  replayed: boolean;
  warnings: BudgetWarning[];
  flaggedPeriodIds: string[];
}

interface MovementWrite extends MovementSides {
  kind: s.BudgetMovementRow["kind"];
  amount: Yen;
  reason: string;
  idempotencyKey: string;
  reversesMovementId?: string | null;
}

/** INSERT … ON CONFLICT DO NOTHING rồi đọc lại bản gốc theo khóa (D5). */
async function insertMovement(
  ex: Executor,
  values: MovementWrite,
): Promise<{ movement: BudgetMovement; replayed: boolean }> {
  const inserted = await ex
    .insert(s.budgetMovements)
    .values({
      kind: values.kind,
      fromPeriodId: values.fromPeriodId,
      fromCategoryId: values.fromCategoryId,
      toPeriodId: values.toPeriodId,
      toCategoryId: values.toCategoryId,
      toGoalId: values.toGoalId,
      fromGoalId: values.fromGoalId ?? null,
      amount: values.amount,
      reason: values.reason,
      idempotencyKey: values.idempotencyKey,
      reversesMovementId: values.reversesMovementId ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: s.budgetMovements.id });
  if (inserted[0]) return { movement: await getMovement(ex, inserted[0].id), replayed: false };
  const byKey = await ex
    .select({ id: s.budgetMovements.id })
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.idempotencyKey, values.idempotencyKey))
    .get();
  if (byKey) return { movement: await getMovement(ex, byKey.id), replayed: true };
  if (values.reversesMovementId)
    throw new DomainError("CONFLICT", "Bản ghi này đã được đảo trước đó");
  throw new DomainError("CONFLICT", "Bản ghi phân bổ bị trùng");
}

async function assertBudgetCategory(ex: Executor, id: string | null, path: string) {
  if (id === null) return;
  const cat = await ex.select().from(s.categories).where(eq(s.categories.id, id)).get();
  if (!cat)
    throw new DomainError("NOT_FOUND", "Không tìm thấy danh mục", {
      [path]: ["Danh mục không tồn tại"],
    });
  if (cat.kind !== "expense")
    throw new DomainError("VALIDATION", "Chỉ danh mục chi mới có ngân sách", {
      [path]: ["Chỉ danh mục chi mới có ngân sách"],
    });
  if (cat.archivedAt !== null)
    throw new DomainError("ARCHIVED", "Danh mục đã lưu trữ", { [path]: ["Danh mục đã lưu trữ"] });
}

function assertOpen(period: PeriodRow, what: string) {
  if (period.status === "closed")
    throw new DomainError(
      "PERIOD_CLOSED",
      `Kỳ đã chốt: không thể ${what}. Hãy dùng điều chỉnh hạn mức.`,
    );
}

export interface TransferInput {
  periodId: string;
  fromCategoryId: string | null;
  toCategoryId: string | null;
  amount: number;
  reason?: string;
  idempotencyKey: string;
}

/** Chuyển hạn mức giữa hai danh mục trong cùng kỳ. Không chạm giao dịch hay số dư. */
export async function createBudgetTransfer(
  ex: Executor,
  input: TransferInput,
): Promise<MovementOutcome> {
  const sides = transferSides(input);
  const period = await getPeriod(ex, input.periodId);
  assertOpen(period, "chuyển ngân sách");
  await assertBudgetCategory(ex, input.fromCategoryId, "fromCategoryId");
  await assertBudgetCategory(ex, input.toCategoryId, "toCategoryId");
  const res = await insertMovement(ex, {
    kind: "transfer",
    ...sides,
    reason: input.reason ?? "",
    idempotencyKey: input.idempotencyKey,
  });
  const comp = await computePeriodBudget(ex, period);
  return { ...res, warnings: sourceWarnings("transfer", res.movement, comp), flaggedPeriodIds: [] };
}

export interface AdvanceInput {
  toPeriodId: string;
  toCategoryId: string | null;
  /** Kỳ chịu: id kỳ đã có, hoặc số kỳ sau kỳ hưởng (1 = kỳ kế; tạo nếu chưa có). */
  from: { periodId: string } | { periodsAhead: number };
  fromCategoryId: string | null;
  amount: number;
  reason?: string;
  idempotencyKey: string;
}

/**
 * Ứng từ kỳ tương lai (D6): kỳ hưởng nhận `advanceIn`, kỳ chịu bị `advanceOut` đúng một lần.
 * Kỳ chịu được tạo (kèm hạn mức mặc định, D6a) nếu chưa có. Kỳ nguồn âm ⇒ cảnh báo, vẫn ghi.
 */
export async function createAdvance(ex: Executor, input: AdvanceInput): Promise<MovementOutcome> {
  const toPeriod = await getPeriod(ex, input.toPeriodId);
  const fromPeriod =
    "periodId" in input.from
      ? await getPeriod(ex, input.from.periodId)
      : await ensurePeriodAfter(ex, toPeriod, input.from.periodsAhead);
  const sides = advanceSides(
    {
      toPeriodId: toPeriod.id,
      toCategoryId: input.toCategoryId,
      fromPeriodId: fromPeriod.id,
      fromCategoryId: input.fromCategoryId,
      amount: input.amount,
    },
    { from: fromPeriod, to: toPeriod },
  );
  assertOpen(toPeriod, "ứng ngân sách");
  assertOpen(fromPeriod, "ứng ngân sách");
  await assertBudgetCategory(ex, input.toCategoryId, "toCategoryId");
  await assertBudgetCategory(ex, input.fromCategoryId, "fromCategoryId");
  const res = await insertMovement(ex, {
    kind: "advance",
    ...sides,
    reason: input.reason ?? "",
    idempotencyKey: input.idempotencyKey,
  });
  const fromActual = await getPeriod(ex, res.movement.fromPeriodId!);
  const comp = await computePeriodBudget(ex, fromActual);
  return { ...res, warnings: sourceWarnings("advance", res.movement, comp), flaggedPeriodIds: [] };
}

export interface AdjustmentInput {
  periodId: string;
  categoryId: string | null;
  /** Có dấu, ≠ 0. */
  amount: number;
  reason?: string;
  idempotencyKey: string;
}

/** Điều chỉnh/ngoại lệ một phía. Kỳ đã chốt: được phép nhưng sinh cờ xem lại (D6a). */
export async function createBudgetAdjustment(
  ex: Executor,
  input: AdjustmentInput,
): Promise<MovementOutcome> {
  const sides = adjustmentSides(input);
  const period = await getPeriod(ex, input.periodId);
  if (input.categoryId !== null) {
    const cat = await ex
      .select()
      .from(s.categories)
      .where(eq(s.categories.id, input.categoryId))
      .get();
    if (!cat || cat.kind !== "expense")
      throw new DomainError("VALIDATION", "Chỉ danh mục chi mới có ngân sách", {
        categoryId: ["Danh mục không hợp lệ"],
      });
  }
  const res = await insertMovement(ex, {
    kind: "adjustment",
    ...sides,
    reason: input.reason ?? "",
    idempotencyKey: input.idempotencyKey,
  });
  const flags = res.replayed
    ? []
    : await flagPeriods(ex, [period], "movement_created", { movementId: res.movement.id });
  return { ...res, warnings: [], flaggedPeriodIds: flags.map((f) => f.periodId) };
}

export interface ReversalInput {
  movementId: string;
  reason?: string;
  idempotencyKey: string;
}

/** Đảo một movement đúng một lần (UNIQUE reverses_movement_id). Chạm kỳ đã chốt ⇒ cờ xem lại. */
export async function reverseMovement(
  ex: Executor,
  input: ReversalInput,
): Promise<MovementOutcome> {
  const original = await getMovement(ex, input.movementId);
  const sides = reversalOf(original);
  const res = await insertMovement(ex, {
    kind: "reversal",
    fromPeriodId: sides.fromPeriodId,
    fromCategoryId: sides.fromCategoryId,
    toPeriodId: sides.toPeriodId,
    toCategoryId: sides.toCategoryId,
    toGoalId: sides.toGoalId,
    fromGoalId: sides.fromGoalId ?? null,
    amount: sides.amount,
    reason: input.reason ?? "",
    idempotencyKey: input.idempotencyKey,
    reversesMovementId: original.id,
  });
  if (res.movement.reversesMovementId !== original.id)
    throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
  let flagged: string[] = [];
  if (!res.replayed) {
    const ids = [sides.fromPeriodId, sides.toPeriodId].filter((x): x is string => !!x);
    const periods = ids.length
      ? await ex.select().from(s.budgetPeriods).where(inArray(s.budgetPeriods.id, ids))
      : [];
    flagged = (
      await flagPeriods(ex, periods, "movement_reversed", { movementId: res.movement.id })
    ).map((f) => f.periodId);
  }
  return { ...res, warnings: [], flaggedPeriodIds: flagged };
}

// ---------------------------------------------------------------------------
// Chốt kỳ + chuyển dư
// ---------------------------------------------------------------------------

export interface CloseOutcome {
  period: PeriodRow;
  nextPeriod: PeriodRow;
  snapshot: BudgetLine[];
  rolloverMovements: BudgetMovement[];
  /** Danh mục âm khi chốt: không tự chuyển, người dùng bù bằng transfer/advance. */
  overspent: BudgetLine[];
  /** Kỳ đã chốt từ trước: chỉ chạy lại chuyển dư (idempotent). */
  replayed: boolean;
}

async function insertRollovers(
  ex: Executor,
  items: ReturnType<typeof rolloversFromSnapshot>,
  next: PeriodRow,
) {
  for (const r of items) {
    await ex
      .insert(s.budgetMovements)
      .values({
        kind: "rollover",
        fromPeriodId: r.fromPeriodId,
        fromCategoryId: r.fromCategoryId,
        toPeriodId: r.toPeriodId,
        toCategoryId: r.toCategoryId,
        toGoalId: r.toGoalId,
        amount: r.amount,
        reason: "Chuyển dư khi chốt kỳ",
        idempotencyKey: r.idempotencyKey,
      })
      .onConflictDoNothing();
  }
  if (next.status === "closed" && items.some((r) => r.toPeriodId === next.id)) {
    await flagPeriods(ex, [next], "movement_created", {});
  }
}

async function rolloverMovementsOf(ex: Executor, periodId: string): Promise<BudgetMovement[]> {
  const rows = await ex
    .select()
    .from(s.budgetMovements)
    .where(
      and(eq(s.budgetMovements.fromPeriodId, periodId), eq(s.budgetMovements.kind, "rollover")),
    );
  return rows.map((r) => toBudgetMovement(r));
}

/**
 * Chốt kỳ (D6): lưu snapshot, sinh chuyển dư theo chính sách, đánh dấu `closed`. Idempotent:
 * chốt lại kỳ đã chốt chỉ chạy lại chuyển dư từ snapshot (UNIQUE chặn bản trùng).
 */
export async function closePeriod(
  ex: Executor,
  periodId: string,
  today: LocalDate,
): Promise<CloseOutcome> {
  const period = await getPeriod(ex, periodId);
  const categories = (await loadExpenseCategories(ex)).map(toBudgetCategory);
  if (period.status === "closed") {
    const next = (await findNextPeriod(ex, period)) ?? (await ensureNextPeriod(ex, period));
    const snapshot = await getSnapshot(ex, period.id);
    await insertRollovers(
      ex,
      rolloversFromSnapshot(period.id, next.id, snapshot, categories),
      next,
    );
    return {
      period,
      nextPeriod: next,
      snapshot,
      rolloverMovements: await rolloverMovementsOf(ex, period.id),
      overspent: snapshot.filter((l) => l.remaining < 0),
      replayed: true,
    };
  }
  if (today < period.endExclusive)
    throw new DomainError("CONFLICT", "Kỳ chưa kết thúc nên chưa chốt được");
  const next = await ensureNextPeriod(ex, period);
  const comp = await computePeriodBudget(ex, period);
  const plan = planClose(comp, categories, next.id);

  if (plan.snapshot.length > 0) {
    await ex
      .insert(s.periodSnapshots)
      .values(plan.snapshot.map((l) => ({ periodId: period.id, ...l })))
      .onConflictDoNothing();
  }
  await insertRollovers(ex, plan.rollovers, next);
  const now = Date.now();
  await ex
    .update(s.budgetPeriods)
    .set({ status: "closed", closedAt: now })
    .where(and(eq(s.budgetPeriods.id, period.id), eq(s.budgetPeriods.status, "open")));
  return {
    period: await getPeriod(ex, period.id),
    nextPeriod: next,
    snapshot: await getSnapshot(ex, period.id),
    rolloverMovements: await rolloverMovementsOf(ex, period.id),
    overspent: plan.overspent,
    replayed: false,
  };
}

/** Chạy lại tác vụ chuyển dư của một kỳ đã chốt (idempotent). Trả số movement mới. */
export async function rerunRollover(
  ex: Executor,
  periodId: string,
): Promise<{ inserted: number; total: number }> {
  const period = await getPeriod(ex, periodId);
  if (period.status !== "closed") throw new DomainError("CONFLICT", "Kỳ chưa chốt");
  const before = (await rolloverMovementsOf(ex, period.id)).length;
  const next = (await findNextPeriod(ex, period)) ?? (await ensureNextPeriod(ex, period));
  const categories = (await loadExpenseCategories(ex)).map(toBudgetCategory);
  await insertRollovers(
    ex,
    rolloversFromSnapshot(period.id, next.id, await getSnapshot(ex, period.id), categories),
    next,
  );
  const after = (await rolloverMovementsOf(ex, period.id)).length;
  return { inserted: after - before, total: after };
}

// ---------------------------------------------------------------------------
// Xem trước ứng (D6a: kỳ chưa tạo → theo hạn mức mặc định)
// ---------------------------------------------------------------------------

export interface AdvancePreview {
  sourcePeriod: {
    id: string | null;
    start: LocalDate;
    endExclusive: LocalDate;
    projected: boolean;
  };
  remainingBefore: Yen;
  remainingAfter: Yen;
  wouldGoNegative: boolean;
}

export async function previewAdvance(
  ex: Executor,
  input: {
    toPeriodId: string;
    periodsAhead: number;
    fromCategoryId: string | null;
    amount: number;
  },
): Promise<AdvancePreview> {
  const toPeriod = await getPeriod(ex, input.toPeriodId);
  let cursorEnd = toPeriod.endExclusive as LocalDate;
  let source: { stored: PeriodRow | null; shape: PeriodShape } | null = null;
  for (let i = 0; i < Math.max(1, input.periodsAhead); i++) {
    source = await previewPeriodFor(ex, cursorEnd);
    cursorEnd = source.shape.endExclusive;
  }
  const comp = source!.stored
    ? await computePeriodBudget(ex, source!.stored)
    : await projectBudgetFromDefaults(ex, source!.shape);
  const before = lineFor(comp, input.fromCategoryId).remaining;
  const after = yen(before - input.amount);
  return {
    sourcePeriod: {
      id: source!.stored?.id ?? null,
      start: source!.shape.start,
      endExclusive: source!.shape.endExclusive,
      projected: !source!.stored,
    },
    remainingBefore: before,
    remainingAfter: after,
    wouldGoNegative: after < 0,
  };
}
