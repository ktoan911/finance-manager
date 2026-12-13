"use server";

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
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { fixtureSettingsVM } from "@/fixtures";
import { parseInput, toErr } from "@/server/action-utils";
import { getStubFixture, stubCategory, stubId } from "@/server/stubs";

function stubCurrentCategory(id: string) {
  const fx = getStubFixture();
  const current = fixtureSettingsVM(fx, { email: "", name: null }).categories.find(
    (c) => c.id === id,
  );
  if (!current) throw new AppError("NOT_FOUND", "Không tìm thấy danh mục");
  return { fx, current };
}

export async function createCategory(input: CreateCategoryInput): Promise<Result<CategoryResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createCategoryInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    // TODO(backend): insert categories (kiểm rollover_goal_id tồn tại).
    return ok({ category: stubCategory(getStubFixture(), parsed.data, stubId("cat")) });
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
    // TODO(backend): update categories.
    const d = parsed.data;
    const { fx, current } = stubCurrentCategory(d.id);
    const goalId = d.rolloverGoalId === undefined ? current.rolloverGoal?.id : d.rolloverGoalId;
    const goal = goalId ? fx.goals.find((g) => g.id === goalId) : undefined;
    return ok({
      category: {
        ...current,
        name: d.name ?? current.name,
        spendingGroup: d.spendingGroup ?? current.spendingGroup,
        rolloverPolicy: d.rolloverPolicy ?? current.rolloverPolicy,
        rolloverGoal: goal ? { id: goal.id, name: goal.name } : null,
        defaultLimit: d.defaultLimit === undefined ? current.defaultLimit : d.defaultLimit,
        sortOrder: d.sortOrder ?? current.sortOrder,
      },
    });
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
    // TODO(backend): set/clear categories.archived_at.
    const d = parsed.data;
    const { current } = stubCurrentCategory(d.id);
    const archivedAt = d.archived ? Date.now() : null;
    return ok({ category: { ...current, archived: d.archived, archivedAt } });
  } catch (error) {
    return toErr(error);
  }
}
