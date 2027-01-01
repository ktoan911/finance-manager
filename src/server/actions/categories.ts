"use server";

import { eq } from "drizzle-orm";
import {
  AppError,
  archiveCategoryInputSchema,
  createCategoryInputSchema,
  ok,
  setSpendingGroupsInputSchema,
  updateCategoryInputSchema,
  type ArchiveCategoryInput,
  type SetSpendingGroupsInput,
  type SetSpendingGroupsResult,
  type CategoryResult,
  type CreateCategoryInput,
  type Result,
  type UpdateCategoryInput,
} from "@/contracts";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { categoriesRepo, withWriteTransaction, type Executor } from "@/server/repo";
import { getToday } from "@/server/clock";
import { loadCategorySettingsVM } from "@/server/repo/views";
import { runAutoRecord } from "@/server/repo/recurring-auto";
import { createRule } from "@/server/repo/recurring-ops";
import { createRecurringRuleInputSchema } from "@/contracts/wave2";

/** Kết quả dựng TRONG transaction ghi (BE-7). */
async function categoryResult(ex: Executor, id: string): Promise<CategoryResult> {
  const category = await loadCategorySettingsVM(ex, getToday(), id);
  if (!category) throw new AppError("NOT_FOUND", "Không tìm thấy danh mục");
  return { category };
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      await assertGoal(tx, d.rolloverGoalId);
      const existing = await categoriesRepo.listCategories(tx, { includeArchived: true });
      const row = await categoriesRepo.createCategory(tx, {
        name: d.name,
        kind: d.kind,
        spendingGroup: d.spendingGroup ?? null,
        rolloverPolicy: d.rolloverPolicy,
        rolloverGoalId: d.rolloverGoalId ?? null,
        defaultLimit: d.defaultLimit ?? null,
        sortOrder: existing.reduce((m, c) => Math.max(m, c.sortOrder + 1), 0),
        idempotencyKey: d.idempotencyKey,
      });
      return { replayed: row.replayed, result: await categoryResult(tx, row.id) };
    });
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.result, { replayed: out.replayed });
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
    const result = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      await assertGoal(tx, patch.rolloverGoalId);
      await categoriesRepo.updateCategory(tx, id, patch);
      return categoryResult(tx, id);
    });
    revalidateFinancialPages();
    return ok(result);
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
    const result = await withWriteTransaction(await getDb(), async (tx) => {
      await categoriesRepo.setCategoryArchived(tx, d.id, d.archived);
      return categoryResult(tx, d.id);
    });
    revalidateFinancialPages();
    return ok(result);
  } catch (error) {
    return toErr(error);
  }
}

/**
 * D48: đánh dấu khoản cố định hàng tháng (và nhóm của các danh mục bỏ đánh dấu) trong một lần lưu.
 * Nhóm chi tiêu là thuộc tính của danh mục nên áp dụng cho mọi kỳ; "Cố định" không chia vào
 * "Hôm nay còn tiêu được" (D47).
 */
export async function setSpendingGroups(
  input: SetSpendingGroupsInput,
): Promise<Result<SetSpendingGroupsResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setSpendingGroupsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const result = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      let updated = 0;
      for (const item of parsed.data.items) {
        const current = await categoriesRepo.getCategory(tx, item.id);
        if (current.kind !== "expense") {
          throw new AppError("VALIDATION", "Chỉ danh mục chi mới có nhóm chi tiêu", {
            items: [`${current.name} là danh mục thu`],
          });
        }
        if (current.spendingGroup === item.spendingGroup) continue;
        await categoriesRepo.updateCategory(tx, item.id, { spendingGroup: item.spendingGroup });
        updated += 1;
      }
      // D50: khoản cố định kèm ngày trả ⇒ lịch định kỳ "Hóa đơn" hằng tháng, bắt đầu từ hôm nay.
      const ruleIds: string[] = [];
      const today = getToday();
      for (const sch of parsed.data.schedules) {
        const category = await categoriesRepo.getCategory(tx, sch.categoryId);
        if (category.kind !== "expense") {
          throw new AppError("VALIDATION", "Chỉ danh mục chi mới có lịch trả", {
            schedules: [`${category.name} là danh mục thu`],
          });
        }
        const rule = createRecurringRuleInputSchema.parse({
          moneyEpoch: parsed.data.moneyEpoch,
          idempotencyKey: sch.idempotencyKey,
          kind: "bill",
          name: category.name,
          amount: sch.amount,
          accountId: sch.accountId,
          categoryId: sch.categoryId,
          frequency: { kind: "monthly", dayOfMonth: sch.dayOfMonth },
          startDate: today,
        });
        const res = await createRule(tx, rule, today);
        if (!res.replayed) ruleIds.push(res.ruleId);
      }
      return { updated, ruleIds };
    });
    // D67: khoản đến hạn đúng hôm nay ghi ngay.
    if (result.ruleIds.length > 0)
      await runAutoRecord(await getDb(), getToday(), { ruleIds: result.ruleIds });
    revalidateFinancialPages();
    return ok({ updated: result.updated, schedulesCreated: result.ruleIds.length });
  } catch (error) {
    return toErr(error);
  }
}
