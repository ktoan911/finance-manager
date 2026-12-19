/** Danh mục (D5, D6, D6a): tạo/sửa, lưu trữ thay vì xóa khi đã có lịch sử. */
import { asc, count, eq, isNull, or, getTableName } from "drizzle-orm";
import * as s from "@/db/schema";
import type { CategoryKind, RolloverPolicy, SpendingGroup } from "@/contracts/enums";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import { isYen } from "@/domain/money";
import { deleteRowCheckingReferences } from "./references";
import type { Executor } from "./executor";
import { isForeignKeyViolation } from "./executor";

export async function listCategories(
  ex: Executor,
  opts: { includeArchived?: boolean; kind?: CategoryKind } = {},
): Promise<s.CategoryRow[]> {
  const rows = await ex
    .select()
    .from(s.categories)
    .where(opts.includeArchived ? undefined : isNull(s.categories.archivedAt))
    .orderBy(asc(s.categories.sortOrder), asc(s.categories.name));
  return opts.kind ? rows.filter((r) => r.kind === opts.kind) : rows;
}

export async function getCategory(ex: Executor, id: string): Promise<s.CategoryRow> {
  const row = await ex.select().from(s.categories).where(eq(s.categories.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy danh mục");
  return row;
}

export interface CategoryInput {
  name: string;
  kind: CategoryKind;
  spendingGroup?: SpendingGroup | null;
  rolloverPolicy?: RolloverPolicy | null;
  rolloverGoalId?: string | null;
  defaultLimit?: number | null;
  sortOrder?: number | null;
  /** FND-3: gửi lại cùng khóa → trả bản gốc. */
  idempotencyKey?: string | null;
}

function validate(kind: CategoryKind, input: Partial<CategoryInput>) {
  const errors = new FieldErrorCollector();
  if (input.name !== undefined && input.name.trim().length === 0)
    errors.add("name", "Không được để trống");
  if (kind === "expense" && input.spendingGroup === null)
    errors.add("spendingGroup", "Danh mục chi cần nhóm chi tiêu");
  if (kind === "income" && input.spendingGroup)
    errors.add("spendingGroup", "Danh mục thu không có nhóm chi tiêu");
  if (input.defaultLimit !== undefined && input.defaultLimit !== null) {
    if (kind !== "expense") errors.add("defaultLimit", "Chỉ danh mục chi mới có hạn mức mặc định");
    else if (!isYen(input.defaultLimit) || input.defaultLimit < 0)
      errors.add("defaultLimit", "Hạn mức mặc định phải là số nguyên ≥ 0");
  }
  if (input.rolloverPolicy === "to_goal" && !input.rolloverGoalId)
    errors.add("rolloverGoalId", "Chọn quỹ mục tiêu để chuyển dư");
  return errors;
}

export async function createCategory(
  ex: Executor,
  input: CategoryInput,
): Promise<s.CategoryRow & { replayed: boolean }> {
  if (input.idempotencyKey) {
    const original = await ex
      .select()
      .from(s.categories)
      .where(eq(s.categories.idempotencyKey, input.idempotencyKey))
      .get();
    if (original) {
      if (original.kind !== input.kind || original.name !== input.name.trim())
        throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
      return { ...original, replayed: true };
    }
  }
  const errors = validate(input.kind, input);
  if (input.kind === "expense" && !input.spendingGroup)
    errors.add("spendingGroup", "Danh mục chi cần nhóm chi tiêu");
  errors.throwIfAny();
  const policy = input.rolloverPolicy ?? "carry";
  const [row] = await ex
    .insert(s.categories)
    .values({
      name: input.name.trim(),
      kind: input.kind,
      spendingGroup: input.kind === "expense" ? input.spendingGroup! : null,
      rolloverPolicy: policy,
      rolloverGoalId: policy === "to_goal" ? (input.rolloverGoalId ?? null) : null,
      defaultLimit: input.kind === "expense" ? (input.defaultLimit ?? null) : null,
      sortOrder: input.sortOrder ?? 0,
      idempotencyKey: input.idempotencyKey ?? null,
    })
    .onConflictDoNothing({ target: s.categories.idempotencyKey })
    .returning();
  if (row) return { ...row, replayed: false };
  const original = await ex
    .select()
    .from(s.categories)
    .where(eq(s.categories.idempotencyKey, input.idempotencyKey!))
    .get();
  if (!original) throw new Error("Xung đột idempotency nhưng không tìm thấy bản gốc");
  return { ...original, replayed: true };
}

export type CategoryPatch = Partial<Omit<CategoryInput, "kind">>;

export async function updateCategory(
  ex: Executor,
  id: string,
  patch: CategoryPatch,
): Promise<s.CategoryRow> {
  const current = await getCategory(ex, id);
  const merged = {
    rolloverPolicy: patch.rolloverPolicy ?? current.rolloverPolicy,
    rolloverGoalId:
      patch.rolloverGoalId !== undefined ? patch.rolloverGoalId : current.rolloverGoalId,
  };
  validate(current.kind, { ...patch, ...merged }).throwIfAny();
  const set: Partial<s.NewCategoryRow> = {};
  if (patch.name !== undefined) set.name = patch.name.trim();
  if (patch.spendingGroup !== undefined && current.kind === "expense" && patch.spendingGroup)
    set.spendingGroup = patch.spendingGroup;
  if (patch.rolloverPolicy !== undefined || patch.rolloverGoalId !== undefined) {
    set.rolloverPolicy = merged.rolloverPolicy;
    set.rolloverGoalId = merged.rolloverPolicy === "to_goal" ? merged.rolloverGoalId : null;
  }
  if (patch.defaultLimit !== undefined) set.defaultLimit = patch.defaultLimit;
  if (patch.sortOrder !== undefined && patch.sortOrder !== null) set.sortOrder = patch.sortOrder;
  if (Object.keys(set).length === 0) return current;
  const [row] = await ex.update(s.categories).set(set).where(eq(s.categories.id, id)).returning();
  return row!;
}

export async function setCategoryArchived(
  ex: Executor,
  id: string,
  archived: boolean,
): Promise<s.CategoryRow> {
  await getCategory(ex, id);
  const [row] = await ex
    .update(s.categories)
    .set({ archivedAt: archived ? Date.now() : null })
    .where(eq(s.categories.id, id))
    .returning();
  return row!;
}

export async function categoryHistoryCount(ex: Executor, id: string): Promise<number> {
  const counts = await Promise.all([
    ex
      .select({ n: count() })
      .from(s.transactionSplits)
      .where(eq(s.transactionSplits.categoryId, id)),
    ex
      .select({ n: count() })
      .from(s.budgetAllocations)
      .where(eq(s.budgetAllocations.categoryId, id)),
    ex
      .select({ n: count() })
      .from(s.budgetMovements)
      .where(or(eq(s.budgetMovements.fromCategoryId, id), eq(s.budgetMovements.toCategoryId, id))),
    ex.select({ n: count() }).from(s.plannedItems).where(eq(s.plannedItems.categoryId, id)),
    ex.select({ n: count() }).from(s.periodSnapshots).where(eq(s.periodSnapshots.categoryId, id)),
  ]);
  return counts.reduce((a, [r]) => a + (r?.n ?? 0), 0);
}

/** Xóa cứng chỉ khi chưa có lịch sử; có lịch sử → CONFLICT, hãy lưu trữ. */
export async function deleteCategory(ex: Executor, id: string): Promise<void> {
  await getCategory(ex, id);
  if ((await categoryHistoryCount(ex, id)) > 0)
    throw new DomainError(
      "CONFLICT",
      "Danh mục đã có lịch sử nên không thể xóa. Hãy lưu trữ danh mục.",
    );
  try {
    // D46: tự kiểm tham chiếu, không trông vào PRAGMA foreign_keys của kết nối (Turso).
    await deleteRowCheckingReferences(
      ex,
      getTableName(s.categories),
      id,
      "Danh mục đã có lịch sử nên không thể xóa. Hãy lưu trữ danh mục.",
    );
  } catch (error) {
    if (isForeignKeyViolation(error))
      throw new DomainError(
        "CONFLICT",
        "Danh mục đã có lịch sử nên không thể xóa. Hãy lưu trữ danh mục.",
      );
    throw error;
  }
}
