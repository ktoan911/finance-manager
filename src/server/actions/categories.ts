"use server";

import { eq } from "drizzle-orm";
import {
  AppError,
  archiveCategoryInputSchema,
  createCategoryInputSchema,
  ok,
  updateCategoryInputSchema,
  type ArchiveCategoryInput,
  type CategoryResult,
  type CreateCategoryInput,
  type Result,
  type UpdateCategoryInput,
} from "@/contracts";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { categoriesRepo, withWriteTransaction, type Executor } from "@/server/repo";
import { categorySettingsVM, loadDataSet } from "@/server/repo/views";

async function categoryResult(id: string): Promise<CategoryResult> {
  const ds = await loadDataSet(await getDb());
  const row = ds.categoryById.get(id);
  if (!row) throw new AppError("NOT_FOUND", "Không tìm thấy danh mục");
  return { category: categorySettingsVM(ds, row) };
}

async function assertGoal(ex: Executor, goalId: string | null | undefined) {
  if (!goalId) return;
  const goal = await ex.select().from(s.goals).where(eq(s.goals.id, goalId)).get();
  if (!goal) {
    throw new AppError("NOT_FOUND", "Không tìm thấy quỹ mục tiêu", {
      rolloverGoalId: ["Quỹ không tồn tại"],
    });
  }
}

export async function createCategory(input: CreateCategoryInput): Promise<Result<CategoryResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createCategoryInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const row = await withWriteTransaction(await getDb(), async (tx) => {
      await assertGoal(tx, d.rolloverGoalId);
      const existing = await categoriesRepo.listCategories(tx, { includeArchived: true });
      return categoriesRepo.createCategory(tx, {
        name: d.name,
        kind: d.kind,
        spendingGroup: d.spendingGroup ?? null,
        rolloverPolicy: d.rolloverPolicy,
        rolloverGoalId: d.rolloverGoalId ?? null,
        defaultLimit: d.defaultLimit ?? null,
        sortOrder: existing.reduce((m, c) => Math.max(m, c.sortOrder + 1), 0),
        idempotencyKey: d.idempotencyKey,
      });
    });
    if (!row.replayed) revalidateFinancialPages();
    return ok(await categoryResult(row.id), { replayed: row.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** Đổi chính sách phần dư / hạn mức mặc định chỉ ảnh hưởng lần chốt/kỳ tạo sau. */
export async function updateCategory(input: UpdateCategoryInput): Promise<Result<CategoryResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateCategoryInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const { id, ...patch } = parsed.data;
    await withWriteTransaction(await getDb(), async (tx) => {
      await assertGoal(tx, patch.rolloverGoalId);
      return categoriesRepo.updateCategory(tx, id, patch);
    });
    revalidateFinancialPages();
    return ok(await categoryResult(id));
  } catch (error) {
    return toErr(error);
  }
}

export async function archiveCategory(
  input: ArchiveCategoryInput,
): Promise<Result<CategoryResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archiveCategoryInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    await withWriteTransaction(await getDb(), (tx) =>
      categoriesRepo.setCategoryArchived(tx, d.id, d.archived),
    );
    revalidateFinancialPages();
    return ok(await categoryResult(d.id));
  } catch (error) {
    return toErr(error);
  }
}
