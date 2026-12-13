"use server";
/**
 * STUB (frontend Đợt 3): `testCategoryRules` chạy trên quy tắc fixture (không ghi); các action ghi
 * validate rồi trả NOT_IMPLEMENTED. Backend thay cả file.
 */
import { ok, type Result } from "@/contracts";
import {
  alertThresholdInputSchema,
  createCategoryRuleInputSchema,
  deleteAlertThresholdInputSchema,
  deleteCategoryRuleInputSchema,
  reorderCategoryRulesInputSchema,
  testCategoryRulesInputSchema,
  updateAlertThresholdInputSchema,
  updateCategoryRuleInputSchema,
  type AlertThresholdInput,
  type AlertThresholdVM,
  type CategoryRuleVM,
  type CreateCategoryRuleInput,
  type ReorderCategoryRulesInput,
  type RuleTestResultVM,
  type UpdateCategoryRuleInput,
} from "@/contracts/wave3";
import { buildCategoryRules, testRules } from "@/fixtures/ui-wave3";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput } from "@/server/action-utils";
import { getToday } from "@/server/clock";
import { notImplemented } from "@/server/wave3-stub-support";

export async function createCategoryRule(
  input: CreateCategoryRuleInput,
): Promise<Result<CategoryRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createCategoryRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu quy tắc");
}

export async function updateCategoryRule(
  input: UpdateCategoryRuleInput,
): Promise<Result<CategoryRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateCategoryRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu quy tắc");
}

export async function deleteCategoryRule(input: { id: string }): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteCategoryRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Xóa quy tắc");
}

export async function reorderCategoryRules(
  input: ReorderCategoryRulesInput,
): Promise<Result<CategoryRuleVM[]>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(reorderCategoryRulesInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Đổi thứ tự quy tắc");
}

export async function testCategoryRules(input: {
  name: string;
  accountId?: string;
}): Promise<Result<RuleTestResultVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(testCategoryRulesInputSchema, input);
  if (!parsed.ok) return parsed;
  return ok(testRules(parsed.data.name, buildCategoryRules(getToday())));
}

export async function createAlertThreshold(
  input: AlertThresholdInput,
): Promise<Result<AlertThresholdVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(alertThresholdInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu cảnh báo");
}

export async function updateAlertThreshold(input: {
  id: string;
  value?: number;
  enabled?: boolean;
}): Promise<Result<AlertThresholdVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateAlertThresholdInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu cảnh báo");
}

export async function deleteAlertThreshold(input: { id: string }): Promise<Result<{ id: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(deleteAlertThresholdInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Xóa cảnh báo");
}
