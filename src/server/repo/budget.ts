/**
 * Sổ cái ngân sách (D6, D6a): đọc dữ liệu kỳ, tính bằng `computeBudgetPeriod`, ghi movement
 * (transfer/advance/adjustment/reversal) idempotent, chốt kỳ + snapshot + chuyển dư.
 *
 * Mọi hàm ghi ở đây phải được gọi bên trong `withWriteTransaction`.
 */
import { and, asc, eq, inArray, or, type SQL } from "drizzle-orm";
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
  prorateLimit,
  transitionProration,
} from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import type { RolloverPolicy } from "@/contracts/enums";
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
import { getSchedules } from "./settings";
import { loadLedger } from "./transactions";
import type { LedgerTransaction } from "@/domain/transactions";

// ---------------------------------------------------------------------------
// Đọc: ngữ cảnh ngân sách của một vài kỳ, 4 câu lệnh song song
// ---------------------------------------------------------------------------

export async function loadExpenseCategories(ex: Executor) {
  const rows = await ex
    .select()
    .from(s.categories)
    .where(eq(s.categories.kind, "expense"))
    .orderBy(asc(s.categories.sortOrder), asc(s.categories.name));
  return rows;
}

const originalAlias = () => alias(s.budgetMovements, "original");

function withReversedKind(rows: { m: s.BudgetMovementRow; originalKind: string | null }[]) {
  return rows.map(({ m, originalKind }) =>
    toBudgetMovement(
      m,
      m.kind === "reversal" ? ((originalKind ?? null) as BaseMovementKind | null) : null,
    ),
  );
}

/** Movement chạm kỳ (from hoặc to), kèm loại bản gốc cho reversal. */
export async function loadMovementsForPeriods(
  ex: Executor,
  periodIds: readonly string[],
): Promise<BudgetMovement[]> {
  if (periodIds.length === 0) return [];
  const original = originalAlias();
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
  return withReversedKind(rows);
}

/**
 * Dữ liệu để tính ngân sách các kỳ bị chạm trong một lần ghi (BE-4): mọi danh mục, hạn mức và
 * movement của các kỳ, giao dịch trong khoảng bao các kỳ. Sau đó mọi phép tính "trước/sau" chạy
 * trong bộ nhớ bằng `computeBudgetPeriod`.
 */
export interface BudgetContext {
  periods: Map<string, PeriodRow>;
  categoryById: Map<string, s.CategoryRow>;
  allocations: s.BudgetAllocationRow[];
  movements: BudgetMovement[];
  ledger: LedgerTransaction[];
}

export async function loadBudgetContext(
  ex: Executor,
  periods: readonly PeriodRow[],
): Promise<BudgetContext> {
  const ids = [...new Set(periods.map((p) => p.id))];
  const start = periods.reduce((m, p) => (p.start < m ? p.start : m), periods[0]!.start);
  const end = periods.reduce(
    (m, p) => (p.endExclusive > m ? p.endExclusive : m),
    periods[0]!.endExclusive,
  );
  const [categories, allocations, movements, ledger] = await Promise.all([
    ex.select().from(s.categories).orderBy(asc(s.categories.sortOrder), asc(s.categories.name)),
    ex.select().from(s.budgetAllocations).where(inArray(s.budgetAllocations.periodId, ids)),
    loadMovementsForPeriods(ex, ids),
    loadLedger(ex, {
      range: { start: start as LocalDate, endExclusive: end as LocalDate },
    }),
  ]);
  return {
    periods: new Map(periods.map((p) => [p.id, p])),
    categoryById: new Map(categories.map((c) => [c.id, c])),
    allocations,
    movements,
    ledger,
  };
}

/** Tính một kỳ trong ngữ cảnh, có thể cộng thêm movement vừa ghi (chưa nạp lại). */
export function computeIn(
  ctx: BudgetContext,
  periodId: string,
  extra: readonly BudgetMovement[] = [],
): BudgetPeriodComputation {
  const period = ctx.periods.get(periodId);
  if (!period) throw new Error(`Ngữ cảnh thiếu kỳ ${periodId}`);
  const range = {
    start: period.start as LocalDate,
    endExclusive: period.endExclusive as LocalDate,
  };
  const touches = (m: BudgetMovement) => m.fromPeriodId === periodId || m.toPeriodId === periodId;
  return computeBudgetPeriod(
    { id: period.id, ...range },
    {
      categories: [...ctx.categoryById.values()]
        .filter((c) => c.kind === "expense")
        .map(toBudgetCategory),
      allocations: ctx.allocations
        .filter((a) => a.periodId === periodId)
        .map((a) => ({ categoryId: a.categoryId, amount: yen(a.amount) })),
      movements: [...ctx.movements, ...extra].filter(touches),
      spending: spendingByCategory(ctx.ledger, range),
    },
  );
}

export async function computePeriodBudget(
  ex: Executor,
  period: PeriodRow,
): Promise<BudgetPeriodComputation> {
  return computeIn(await loadBudgetContext(ex, [period]), period.id);
}

/** Bản xem trước khi kỳ chưa được tạo (D6a; kỳ chuyển tiếp theo tỷ lệ D6b), không có movement. */
export async function projectBudgetFromDefaults(
  ex: Executor,
  shape: PeriodShape,
): Promise<BudgetPeriodComputation> {
  const range = { start: shape.start, endExclusive: shape.endExclusive };
  const [cats, ledger, schedules] = await Promise.all([
    loadExpenseCategories(ex),
    loadLedger(ex, { range }),
    getSchedules(ex),
  ]);
  const proration = transitionProration(shape, schedules);
  return computeBudgetPeriod(
    { id: `preview:${shape.start}`, ...range },
    {
      categories: cats.map(toBudgetCategory),
      allocations: cats
        .filter((c) => c.archivedAt === null && c.defaultLimit !== null)
        .map((c) => ({ categoryId: c.id, amount: yen(prorateLimit(c.defaultLimit!, proration)) })),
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

async function findMovement(ex: Executor, where: SQL): Promise<BudgetMovement | null> {
  const original = originalAlias();
  const rows = await ex
    .select({ m: s.budgetMovements, originalKind: original.kind })
    .from(s.budgetMovements)
    .leftJoin(original, eq(s.budgetMovements.reversesMovementId, original.id))
    .where(where);
  return withReversedKind(rows)[0] ?? null;
}

export async function getMovement(ex: Executor, id: string): Promise<BudgetMovement> {
  const m = await findMovement(ex, eq(s.budgetMovements.id, id));
  if (!m) throw new DomainError("NOT_FOUND", "Không tìm thấy bản ghi phân bổ");
  return m;
}

/** Id movement đã đảo `id` (nếu có). */
export async function reversedByOf(ex: Executor, id: string): Promise<string | null> {
  const row = await ex
    .select({ id: s.budgetMovements.id })
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.reversesMovementId, id))
    .get();
  return row?.id ?? null;
}

// ---------------------------------------------------------------------------
// Ghi movement
// ---------------------------------------------------------------------------

export interface MovementOutcome {
  movement: BudgetMovement;
  replayed: boolean;
  warnings: BudgetWarning[];
  flaggedPeriodIds: string[];
  /** Ngữ cảnh đã nạp (kỳ, danh mục…) để action dựng kết quả không cần đọc lại. */
  context: BudgetContext;
  /** Kết quả tính các kỳ bị chạm, trước và sau khi ghi (gửi lại: hai bên như nhau). */
  before: Map<string, BudgetPeriodComputation>;
  after: Map<string, BudgetPeriodComputation>;
}

interface MovementWrite extends MovementSides {
  kind: s.BudgetMovementRow["kind"];
  amount: Yen;
  reason: string;
  idempotencyKey: string;
  reversesMovementId?: string | null;
}

/** BE-5: bản gốc của khóa phải là CÙNG thao tác (loại, các phía, số tiền); khác → CONFLICT. */
function assertSameMovement(existing: BudgetMovement, w: MovementWrite) {
  const same =
    existing.kind === w.kind &&
    existing.amount === w.amount &&
    existing.fromPeriodId === w.fromPeriodId &&
    existing.fromCategoryId === w.fromCategoryId &&
    existing.toPeriodId === w.toPeriodId &&
    existing.toCategoryId === w.toCategoryId &&
    existing.toGoalId === w.toGoalId &&
    (existing.fromGoalId ?? null) === (w.fromGoalId ?? null) &&
    (existing.reversesMovementId ?? null) === (w.reversesMovementId ?? null);
  if (!same) throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
}

const findByKey = (ex: Executor, key: string) =>
  findMovement(ex, eq(s.budgetMovements.idempotencyKey, key));

/**
 * Một lần ghi movement:
 * 1. nạp ngữ cảnh các kỳ bị chạm (4 câu song song);
 * 2. tra khóa TRƯỚC (BE-6: gửi lại sau khi trạng thái đổi vẫn trả bản gốc; BE-5: khóa dùng cho
 *    thao tác khác → CONFLICT);
 * 3. lần ghi mới mới kiểm hợp lệ, rồi INSERT … ON CONFLICT DO NOTHING (UNIQUE chặn ca song song);
 * 4. "trước/sau" tính trong bộ nhớ, không đọc lại DB (BE-4).
 */
async function writeMovement(
  ex: Executor,
  periods: readonly PeriodRow[],
  build: (ctx: BudgetContext) => { write: MovementWrite; validate?: () => void },
  warnKind: "transfer" | "advance" | null,
): Promise<Omit<MovementOutcome, "flaggedPeriodIds">> {
  const context = await loadBudgetContext(ex, periods);
  const { write, validate } = build(context);

  const replay = async (existing: BudgetMovement) => {
    assertSameMovement(existing, write);
    const ids = [existing.fromPeriodId, existing.toPeriodId].filter((x): x is string => !!x);
    const ctx = ids.every((id) => context.periods.has(id))
      ? context
      : await loadBudgetContext(
          ex,
          await ex.select().from(s.budgetPeriods).where(inArray(s.budgetPeriods.id, ids)),
        );
    const now = new Map(ids.map((id) => [id, computeIn(ctx, id)]));
    return {
      movement: existing,
      replayed: true,
      warnings: [],
      context: ctx,
      before: now,
      after: now,
    };
  };

  const existing = await findByKey(ex, write.idempotencyKey);
  if (existing) return replay(existing);
  validate?.();

  const before = new Map(periods.map((p) => [p.id, computeIn(context, p.id)]));
  const inserted = await ex
    .insert(s.budgetMovements)
    .values({
      kind: write.kind,
      fromPeriodId: write.fromPeriodId,
      fromCategoryId: write.fromCategoryId,
      toPeriodId: write.toPeriodId,
      toCategoryId: write.toCategoryId,
      toGoalId: write.toGoalId,
      fromGoalId: write.fromGoalId ?? null,
      amount: write.amount,
      reason: write.reason,
      idempotencyKey: write.idempotencyKey,
      reversesMovementId: write.reversesMovementId ?? null,
    })
    .onConflictDoNothing()
    .returning();
  const row = inserted[0];
  if (!row) {
    const raced = await findByKey(ex, write.idempotencyKey);
    if (raced) return replay(raced);
    if (write.reversesMovementId)
      throw new DomainError("CONFLICT", "Bản ghi này đã được đảo trước đó");
    throw new DomainError("CONFLICT", "Bản ghi phân bổ bị trùng");
  }
  const reversedKind =
    write.kind === "reversal"
      ? ((context.movements.find((m) => m.id === write.reversesMovementId)?.kind ??
          null) as BaseMovementKind | null)
      : null;
  const movement = toBudgetMovement(row, reversedKind);
  const after = new Map(periods.map((p) => [p.id, computeIn(context, p.id, [movement])]));
  const warnings =
    warnKind && movement.fromPeriodId && after.has(movement.fromPeriodId)
      ? sourceWarnings(warnKind, movement, after.get(movement.fromPeriodId)!)
      : [];
  return { movement, replayed: false, warnings, context, before, after };
}

/** Kiểm danh mục ngân sách trong bộ nhớ (danh mục chi, chưa lưu trữ). */
function assertBudgetCategory(ctx: BudgetContext, id: string | null, path: string) {
  if (id === null) return;
  const cat = ctx.categoryById.get(id);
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

async function periodById(ex: Executor, id: string, preloaded?: PeriodRow): Promise<PeriodRow> {
  return preloaded && preloaded.id === id ? preloaded : getPeriod(ex, id);
}

export interface TransferInput {
  periodId: string;
  /** Bản ghi kỳ đã đọc sẵn (tránh đọc lại). */
  period?: PeriodRow;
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
  const period = await periodById(ex, input.periodId, input.period);
  const res = await writeMovement(
    ex,
    [period],
    (ctx) => ({
      write: {
        kind: "transfer",
        ...sides,
        reason: input.reason ?? "",
        idempotencyKey: input.idempotencyKey,
      },
      validate: () => {
        assertOpen(period, "chuyển ngân sách");
        assertBudgetCategory(ctx, input.fromCategoryId, "fromCategoryId");
        assertBudgetCategory(ctx, input.toCategoryId, "toCategoryId");
      },
    }),
    "transfer",
  );
  return { ...res, flaggedPeriodIds: [] };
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
  /** Bản ghi kỳ đã đọc sẵn (tránh đọc lại). */
  preloaded?: PeriodRow[];
}

/**
 * Ứng từ kỳ tương lai (D6): kỳ hưởng nhận `advanceIn`, kỳ chịu bị `advanceOut` đúng một lần.
 * Kỳ chịu được tạo (kèm hạn mức mặc định, D6a) nếu chưa có. Kỳ nguồn âm ⇒ cảnh báo, vẫn ghi.
 */
export async function createAdvance(ex: Executor, input: AdvanceInput): Promise<MovementOutcome> {
  const pre = new Map((input.preloaded ?? []).map((p) => [p.id, p]));
  const toPeriod = await periodById(ex, input.toPeriodId, pre.get(input.toPeriodId));
  const fromPeriod =
    "periodId" in input.from
      ? await periodById(ex, input.from.periodId, pre.get(input.from.periodId))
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
  const res = await writeMovement(
    ex,
    [toPeriod, fromPeriod],
    (ctx) => ({
      write: {
        kind: "advance",
        ...sides,
        reason: input.reason ?? "",
        idempotencyKey: input.idempotencyKey,
      },
      validate: () => {
        assertOpen(toPeriod, "ứng ngân sách");
        assertOpen(fromPeriod, "ứng ngân sách");
        assertBudgetCategory(ctx, input.toCategoryId, "toCategoryId");
        assertBudgetCategory(ctx, input.fromCategoryId, "fromCategoryId");
      },
    }),
    "advance",
  );
  return { ...res, flaggedPeriodIds: [] };
}

export interface AdjustmentInput {
  periodId: string;
  period?: PeriodRow;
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
  const period = await periodById(ex, input.periodId, input.period);
  const res = await writeMovement(
    ex,
    [period],
    (ctx) => ({
      write: {
        kind: "adjustment",
        ...sides,
        reason: input.reason ?? "",
        idempotencyKey: input.idempotencyKey,
      },
      validate: () => {
        if (input.categoryId !== null) {
          const cat = ctx.categoryById.get(input.categoryId);
          if (!cat || cat.kind !== "expense")
            throw new DomainError("VALIDATION", "Chỉ danh mục chi mới có ngân sách", {
              categoryId: ["Danh mục không hợp lệ"],
            });
        }
      },
    }),
    null,
  );
  const flags = res.replayed
    ? []
    : await flagPeriods(ex, [period], "movement_created", { movementId: res.movement.id });
  return { ...res, flaggedPeriodIds: flags.map((f) => f.periodId) };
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
  const ids = [sides.fromPeriodId, sides.toPeriodId].filter((x): x is string => !!x);
  const periods = ids.length
    ? await ex.select().from(s.budgetPeriods).where(inArray(s.budgetPeriods.id, ids))
    : [];
  const res = await writeMovement(
    ex,
    periods,
    () => ({
      write: {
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
      },
    }),
    null,
  );
  const flagged = res.replayed
    ? []
    : (await flagPeriods(ex, periods, "movement_reversed", { movementId: res.movement.id })).map(
        (f) => f.periodId,
      );
  return { ...res, flaggedPeriodIds: flagged };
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
  /**
   * D25b: chính sách chuyển dư hiệu lực (tự động bật ⇒ `carry` thành "chuyển vào tiết kiệm").
   * Bỏ trống = chính sách lưu ở danh mục.
   */
  policyOf?: (c: { id: string; rolloverPolicy: RolloverPolicy }) => RolloverPolicy,
): Promise<CloseOutcome> {
  const period = await getPeriod(ex, periodId);
  const categories = (await loadExpenseCategories(ex))
    .map(toBudgetCategory)
    .map((c) => (policyOf ? { ...c, rolloverPolicy: policyOf(c) } : c));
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
