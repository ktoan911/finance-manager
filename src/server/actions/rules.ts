"use server";

import type { z } from "zod";
import {
  alertThresholdInputSchema,
  createCategoryRuleInputSchema,
  deleteAlertThresholdInputSchema,
  deleteCategoryRuleInputSchema,
  dismissAlertInputSchema,
  restoreAlertInputSchema,
  reorderCategoryRulesInputSchema,
  testCategoryRulesInputSchema,
  updateAlertThresholdInputSchema,
  updateCategoryRuleInputSchema,
  type AlertThresholdInput,
  type AlertThresholdVM,
  type AlertVM,
  type CategoryRuleVM,
  type CreateCategoryRuleInput,
  type ReorderCategoryRulesInput,
  type RuleTestResultVM,
  type UpdateCategoryRuleInput,
} from "@/contracts/wave3/rules";
import { ok, type Result } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { getClock, getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import * as alertsRepo from "@/server/repo/alerts";
import * as rulesRepo from "@/server/repo/rules";

export async function createCategoryRule(
  input: CreateCategoryRuleInput,
): Promise<Result<CategoryRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createCategoryRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await withWriteTransaction(await getDb(), (tx) =>
      rulesRepo.createRule(tx, parsed.data),
    );
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

export async function updateCategoryRule(
  input: UpdateCategoryRuleInput,
): Promise<Result<CategoryRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateCategoryRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await withWriteTransaction(await getDb(), (tx) =>
      rulesRepo.updateRule(tx, parsed.data),
    );
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

export async function deleteCategoryRule(input: { id: string }): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteCategoryRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await withWriteTransaction(await getDb(), (tx) => rulesRepo.deleteRule(tx, parsed.data.id));
    revalidateFinancialPages();
    return ok({ id: parsed.data.id });
  } catch (error) {
    return toErr(error);
  }
}

/** `ids` phải đúng tập quy tắc hiện có; khác (đã thêm/xóa ở nơi khác) → CONFLICT. */
export async function reorderCategoryRules(
  input: ReorderCategoryRulesInput,
): Promise<Result<CategoryRuleVM[]>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(reorderCategoryRulesInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await withWriteTransaction(await getDb(), (tx) =>
      rulesRepo.reorderRules(tx, parsed.data.ids),
    );
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/** Dòng thử: không ghi gì. */
export async function testCategoryRules(
  input: z.input<typeof testCategoryRulesInputSchema>,
): Promise<Result<RuleTestResultVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(testCategoryRulesInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await rulesRepo.testRules(
      await getDb(),
      parsed.data.name,
      parsed.data.accountId ?? null,
    );
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

export async function createAlertThreshold(
  input: AlertThresholdInput,
): Promise<Result<AlertThresholdVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(alertThresholdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      alertsRepo.createThreshold(tx, parsed.data),
    );
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

export async function updateAlertThreshold(
  input: z.input<typeof updateAlertThresholdInputSchema>,
): Promise<Result<AlertThresholdVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateAlertThresholdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const vm = await withMoneyWriteTransaction(await getDb(), parsed.data, (tx) =>
      alertsRepo.updateThreshold(tx, parsed.data),
    );
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

export async function deleteAlertThreshold(
  input: z.input<typeof deleteAlertThresholdInputSchema>,
): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteAlertThresholdInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await withWriteTransaction(await getDb(), (tx) =>
      alertsRepo.deleteThreshold(tx, parsed.data.id),
    );
    revalidateFinancialPages();
    return ok({ id: parsed.data.id });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Ẩn cảnh báo đã xem (kỳ hiện hành, đúng mức hiện tại; mức đổi → hiện lại). Ghi `alert_events` trong
 * transaction ghi, idempotent theo khóa tự nhiên (ngưỡng, kỳ): gửi lại trả `replayed`.
 */
export async function dismissAlert(
  input: z.input<typeof dismissAlertInputSchema>,
): Promise<Result<AlertVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(dismissAlertInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const now = getClock().now().getTime();
    const res = await withWriteTransaction(await getDb(), (tx) =>
      alertsRepo.dismissAlertWrite(tx, parsed.data.alertKey, getToday(), now),
    );
    if (!res.replayed) revalidateFinancialPages();
    return ok(res.alert, { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}

/** Hiện lại cảnh báo đã ẩn. Gửi lại hoặc chưa ẩn → `replayed`. */
export async function restoreAlert(
  input: z.input<typeof restoreAlertInputSchema>,
): Promise<Result<AlertVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(restoreAlertInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const now = getClock().now().getTime();
    const res = await withWriteTransaction(await getDb(), (tx) =>
      alertsRepo.restoreAlertWrite(tx, parsed.data.alertKey, getToday(), now),
    );
    if (!res.replayed) revalidateFinancialPages();
    return ok(res.alert, { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}
