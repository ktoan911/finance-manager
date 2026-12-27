/**
 * Quỹ mục tiêu (Đợt 2): CRUD/lưu trữ, giữ/nhả tiền bằng movement `goal_hold`/`goal_release`
 * (idempotent theo `idempotency_key` UNIQUE), liên kết khoản chi dùng quỹ (`goal_spendings`).
 *
 * Số đang giữ = Σ vào quỹ − Σ ra quỹ − Σ goal_spendings (`goalBalances` ở src/domain/budget).
 * Hàm ghi phải chạy trong `withWriteTransaction`.
 */
import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import * as s from "@/db/schema";
import * as p from "@/db/planning-schema";
import {
  assertWithinHeld,
  goalBalances,
  type BaseMovementKind,
  type BudgetMovement,
  type GoalSpending,
} from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney, yen, type Yen } from "@/domain/money";
import type { Executor } from "./executor";
import { toBudgetMovement } from "./mappers";
import { readCurrency } from "./settings";

// ---------------------------------------------------------------------------
// Đọc
// ---------------------------------------------------------------------------

export async function getGoal(ex: Executor, id: string): Promise<s.GoalRow> {
  const row = await ex.select().from(s.goals).where(eq(s.goals.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy quỹ mục tiêu");
  return row;
}

export async function listGoals(ex: Executor): Promise<s.GoalRow[]> {
  return ex.select().from(s.goals).orderBy(asc(s.goals.sortOrder), asc(s.goals.name));
}

/** Movement chạm quỹ (vào hoặc ra), kèm loại bản gốc cho reversal. */
export async function loadGoalMovements(
  ex: Executor,
  goalIds?: readonly string[],
): Promise<BudgetMovement[]> {
  const original = alias(s.budgetMovements, "original");
  const touchesGoal =
    goalIds && goalIds.length > 0
      ? or(
          inArray(s.budgetMovements.toGoalId, [...goalIds]),
          inArray(s.budgetMovements.fromGoalId, [...goalIds]),
        )
      : or(isNotNull(s.budgetMovements.toGoalId), isNotNull(s.budgetMovements.fromGoalId));
  const rows = await ex
    .select({ m: s.budgetMovements, originalKind: original.kind })
    .from(s.budgetMovements)
    .leftJoin(original, eq(s.budgetMovements.reversesMovementId, original.id))
    .where(touchesGoal)
    .orderBy(asc(s.budgetMovements.createdAt));
  return rows.map(({ m, originalKind }) =>
    toBudgetMovement(
      m,
      m.kind === "reversal" ? ((originalKind ?? null) as BaseMovementKind | null) : null,
    ),
  );
}

/**
 * Khoản chi bằng tiền quỹ còn hiệu lực (W2-4): bỏ qua giao dịch đã xóa mềm, nên xóa khoản chi trả
 * lại số giữ cho quỹ. Số tính = min(số đã liên kết, số tiền hiện tại của giao dịch): sửa giao dịch
 * nhỏ đi không làm quỹ bị trừ nhiều hơn số thực chi.
 */
export async function loadGoalSpendings(
  ex: Executor,
  goalIds?: readonly string[],
): Promise<GoalSpending[]> {
  const rows = await ex
    .select({ sp: p.goalSpendings, txAmount: s.transactions.amount })
    .from(p.goalSpendings)
    .innerJoin(s.transactions, eq(s.transactions.id, p.goalSpendings.transactionId))
    .where(
      and(
        isNull(s.transactions.deletedAt),
        goalIds && goalIds.length > 0 ? inArray(p.goalSpendings.goalId, [...goalIds]) : undefined,
      ),
    )
    .orderBy(asc(p.goalSpendings.createdAt));
  return rows.map(({ sp, txAmount }) => ({
    id: sp.id,
    goalId: sp.goalId,
    transactionId: sp.transactionId,
    amount: yen(Math.min(sp.amount, txAmount)),
    createdAt: sp.createdAt,
  }));
}

/** Số đang giữ của một quỹ. */
export async function heldOf(ex: Executor, goalId: string): Promise<Yen> {
  const [movements, spendings] = await Promise.all([
    loadGoalMovements(ex, [goalId]),
    loadGoalSpendings(ex, [goalId]),
  ]);
  return goalBalances(movements, spendings).get(goalId)?.held ?? yen(0);
}

/**
 * D7: tổng tiền đang giữ cho mọi quỹ (đã trừ goal_spendings). Dòng tiền dùng số này làm khoản
 * "tiền giữ cho quỹ" trong dự phòng; không trừ goal_spendings thêm lần nữa.
 */
export async function totalHeld(ex: Executor): Promise<Yen> {
  const [movements, spendings] = await Promise.all([loadGoalMovements(ex), loadGoalSpendings(ex)]);
  let total = 0;
  for (const b of goalBalances(movements, spendings).values()) total += b.held;
  return yen(total);
}

/** Danh mục đang chuyển dư vào quỹ (`to_goal`). */
export async function rolloverSourceCategories(
  ex: Executor,
  goalId: string,
): Promise<s.CategoryRow[]> {
  return ex
    .select()
    .from(s.categories)
    .where(and(eq(s.categories.rolloverGoalId, goalId), eq(s.categories.rolloverPolicy, "to_goal")))
    .orderBy(asc(s.categories.sortOrder), asc(s.categories.name));
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export interface GoalFields {
  name: string;
  targetAmount: number;
  targetDate?: LocalDate | null;
  note?: string | null;
}

export async function createGoal(
  ex: Executor,
  input: GoalFields & { idempotencyKey?: string },
): Promise<s.GoalRow> {
  const id = input.idempotencyKey;
  if (id !== undefined) {
    const sent = await ex.select().from(s.goals).where(eq(s.goals.id, id)).get();
    if (sent) return sent;
  }
  const max = await ex
    .select({ n: sql<number>`coalesce(max(${s.goals.sortOrder}), -1)` })
    .from(s.goals)
    .get();
  const [row] = await ex
    .insert(s.goals)
    .values({
      ...(id === undefined ? {} : { id }),
      name: input.name,
      targetAmount: input.targetAmount,
      targetDate: input.targetDate ?? null,
      note: input.note ?? null,
      sortOrder: (max?.n ?? -1) + 1,
    })
    .returning();
  return row!;
}

export async function updateGoal(
  ex: Executor,
  id: string,
  patch: Partial<GoalFields>,
): Promise<s.GoalRow> {
  await getGoal(ex, id);
  const set: Partial<s.NewGoalRow> = { updatedAt: Date.now() };
  if (patch.name !== undefined) set.name = patch.name;
  if (patch.targetAmount !== undefined) set.targetAmount = patch.targetAmount;
  if (patch.targetDate !== undefined) set.targetDate = patch.targetDate;
  if (patch.note !== undefined) set.note = patch.note;
  const [row] = await ex.update(s.goals).set(set).where(eq(s.goals.id, id)).returning();
  return row!;
}

/**
 * Lưu trữ khi số đang giữ = 0 và không còn danh mục chuyển dư vào quỹ (CONFLICT kèm danh sách).
 * Bỏ lưu trữ luôn được phép.
 */
export async function setGoalArchived(
  ex: Executor,
  id: string,
  archived: boolean,
): Promise<s.GoalRow> {
  const goal = await getGoal(ex, id);
  if (archived && goal.archivedAt === null) {
    const held = await heldOf(ex, id);
    if (held !== 0) {
      throw new DomainError(
        "CONFLICT",
        `Quỹ còn giữ ${formatMoney(held, await readCurrency(ex))}. Rút về Chưa phân bổ trước khi lưu trữ.`,
      );
    }
    const sources = await rolloverSourceCategories(ex, id);
    if (sources.length > 0) {
      throw new DomainError(
        "CONFLICT",
        `Các danh mục đang chuyển dư vào quỹ: ${sources.map((c) => c.name).join(", ")}. Đổi đích chuyển dư trước khi lưu trữ.`,
        { categoryIds: sources.map((c) => c.id) },
      );
    }
  }
  if ((goal.archivedAt !== null) === archived) return goal;
  const [row] = await ex
    .update(s.goals)
    .set({ archivedAt: archived ? Date.now() : null, updatedAt: Date.now() })
    .where(eq(s.goals.id, id))
    .returning();
  return row!;
}

// ---------------------------------------------------------------------------
// Giữ / nhả
// ---------------------------------------------------------------------------

export interface GoalMovementWrite {
  kind: "goal_hold" | "goal_release";
  goalId: string;
  periodId: string;
  /** Chỉ `goal_hold`: danh mục nguồn; `null` = Chưa phân bổ. */
  fromCategoryId?: string | null;
  amount: number;
  reason: string;
  idempotencyKey: string;
}

/**
 * INSERT … ON CONFLICT DO NOTHING theo `idempotency_key`. Gửi lại cùng khóa trả bản gốc
 * (`replayed: true`); cùng khóa nhưng khác nội dung → CONFLICT.
 */
export async function insertGoalMovement(
  ex: Executor,
  w: GoalMovementWrite,
): Promise<{ movementId: string; replayed: boolean }> {
  const values =
    w.kind === "goal_hold"
      ? {
          kind: w.kind,
          fromPeriodId: w.periodId,
          fromCategoryId: w.fromCategoryId ?? null,
          toPeriodId: null,
          toCategoryId: null,
          toGoalId: w.goalId,
          fromGoalId: null,
        }
      : {
          kind: w.kind,
          fromPeriodId: null,
          fromCategoryId: null,
          toPeriodId: w.periodId,
          toCategoryId: null,
          toGoalId: null,
          fromGoalId: w.goalId,
        };
  const inserted = await ex
    .insert(s.budgetMovements)
    .values({ ...values, amount: w.amount, reason: w.reason, idempotencyKey: w.idempotencyKey })
    .onConflictDoNothing()
    .returning({ id: s.budgetMovements.id });
  if (inserted[0]) return { movementId: inserted[0].id, replayed: false };
  const existing = await ex
    .select()
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.idempotencyKey, w.idempotencyKey))
    .get();
  if (!existing) throw new DomainError("CONFLICT", "Bản ghi phân bổ bị trùng");
  const same =
    existing.kind === values.kind &&
    existing.amount === w.amount &&
    existing.fromPeriodId === values.fromPeriodId &&
    existing.toPeriodId === values.toPeriodId &&
    existing.fromCategoryId === values.fromCategoryId &&
    existing.toGoalId === values.toGoalId &&
    existing.fromGoalId === values.fromGoalId;
  if (!same) throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
  return { movementId: existing.id, replayed: true };
}

export async function movementExists(ex: Executor, idempotencyKey: string): Promise<boolean> {
  const row = await ex
    .select({ id: s.budgetMovements.id })
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.idempotencyKey, idempotencyKey))
    .get();
  return !!row;
}

/** Rút không vượt số đang giữ (VALIDATION, trường `amount`, kèm số tối đa). */
export async function assertCanRelease(ex: Executor, goalId: string, amount: number) {
  assertWithinHeld(await heldOf(ex, goalId), amount, await readCurrency(ex));
}

// ---------------------------------------------------------------------------
// Chi tiêu bằng tiền quỹ
// ---------------------------------------------------------------------------

/**
 * Liên kết giao dịch chi đã dùng tiền quỹ (giảm số giữ đúng một lần). UNIQUE(goal, transaction):
 * gửi lại cùng số tiền → `replayed`; khác số tiền → CONFLICT.
 */
export async function linkGoalSpending(
  ex: Executor,
  input: { goalId: string; transactionId: string; amount: number; note?: string | null },
): Promise<{ row: p.GoalSpendingRow; replayed: boolean }> {
  const goal = await getGoal(ex, input.goalId);
  const tx = await ex
    .select()
    .from(s.transactions)
    .where(eq(s.transactions.id, input.transactionId))
    .get();
  if (!tx || tx.deletedAt !== null)
    throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch", {
      transactionId: ["Giao dịch không tồn tại"],
    });
  if (tx.type !== "expense")
    throw new DomainError("VALIDATION", "Chỉ liên kết được khoản chi", {
      transactionId: ["Chỉ liên kết được khoản chi"],
    });
  const existing = await ex
    .select()
    .from(p.goalSpendings)
    .where(
      and(
        eq(p.goalSpendings.goalId, input.goalId),
        eq(p.goalSpendings.transactionId, input.transactionId),
      ),
    )
    .get();
  if (existing) {
    if (existing.amount !== input.amount)
      throw new DomainError("CONFLICT", "Giao dịch này đã được liên kết với quỹ với số tiền khác");
    return { row: existing, replayed: true };
  }
  if (input.amount > tx.amount)
    throw new DomainError("VALIDATION", "Số dùng quỹ vượt số tiền giao dịch", {
      amount: [`Tối đa ${formatMoney(tx.amount, await readCurrency(ex))}`],
    });
  const linkedOther = await ex
    .select({ n: sql<number>`coalesce(sum(${p.goalSpendings.amount}), 0)` })
    .from(p.goalSpendings)
    .where(eq(p.goalSpendings.transactionId, input.transactionId))
    .get();
  if ((linkedOther?.n ?? 0) + input.amount > tx.amount)
    throw new DomainError("VALIDATION", "Tổng số dùng quỹ vượt số tiền giao dịch", {
      amount: [`Tối đa ${formatMoney(tx.amount - (linkedOther?.n ?? 0), await readCurrency(ex))}`],
    });
  if (goal.archivedAt !== null) throw new DomainError("ARCHIVED", "Quỹ đã lưu trữ");
  assertWithinHeld(
    await heldOf(ex, input.goalId),
    input.amount,
    await readCurrency(ex),
    "Số dùng quỹ",
  );
  const inserted = await ex
    .insert(p.goalSpendings)
    .values({
      goalId: input.goalId,
      transactionId: input.transactionId,
      amount: input.amount,
      note: input.note ?? null,
    })
    .onConflictDoNothing()
    .returning();
  if (inserted[0]) return { row: inserted[0], replayed: false };
  const again = await ex
    .select()
    .from(p.goalSpendings)
    .where(
      and(
        eq(p.goalSpendings.goalId, input.goalId),
        eq(p.goalSpendings.transactionId, input.transactionId),
      ),
    )
    .get();
  if (!again) throw new DomainError("CONFLICT", "Không liên kết được khoản chi");
  return { row: again, replayed: true };
}

export async function unlinkGoalSpending(
  ex: Executor,
  input: { goalId: string; transactionId: string },
): Promise<boolean> {
  const deleted = await ex
    .delete(p.goalSpendings)
    .where(
      and(
        eq(p.goalSpendings.goalId, input.goalId),
        eq(p.goalSpendings.transactionId, input.transactionId),
      ),
    )
    .returning({ id: p.goalSpendings.id });
  return deleted.length > 0;
}

/** Id movement được sinh từ "Áp dụng mẫu" (để hiện nhãn trong lịch sử quỹ). */
export async function templateMovementIds(ex: Executor): Promise<Set<string>> {
  const rows = await ex
    .select({ id: p.budgetTemplateApplicationItems.movementId })
    .from(p.budgetTemplateApplicationItems)
    .where(isNotNull(p.budgetTemplateApplicationItems.movementId));
  return new Set(rows.map((r) => r.id).filter((x): x is string => !!x));
}
