"use server";
/**
 * STUB frontend Đợt 2 (docs/wave23-server-surface.md): kiểm Zod rồi trả `NOT_IMPLEMENTED`.
 * Khi tích hợp, điều phối thay bằng bản của backend, giữ nguyên chữ ký.
 */
import {
  err,
  type Result,
} from "@/contracts";
import {
  createRecurringRuleInputSchema,
  endRecurringRuleInputSchema,
  modifyOccurrenceInputSchema,
  occurrenceRefInputSchema,
  pauseRecurringRuleInputSchema,
  resumeRecurringRuleInputSchema,
  updateRecurringSeriesInputSchema,
  type CreateRecurringRuleInput,
  type EndRecurringRuleInput,
  type ModifyOccurrenceInput,
  type OccurrenceRefInput,
  type PauseRecurringRuleInput,
  type RecurringOccurrenceVM,
  type RecurringRuleResult,
  type RecurringRuleVM,
  type ResumeRecurringRuleInput,
  type UpdateRecurringSeriesInput,
} from "@/contracts/wave2";
import { parseInput } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";

const NOT_IMPLEMENTED = "Máy chủ chưa hỗ trợ thao tác này. Dữ liệu đang nhập vẫn còn.";

export async function createRecurringRule(
  input: CreateRecurringRuleInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function updateRecurringSeries(
  input: UpdateRecurringSeriesInput,
): Promise<Result<RecurringRuleResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateRecurringSeriesInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function modifyOccurrence(
  input: ModifyOccurrenceInput,
): Promise<Result<RecurringOccurrenceVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(modifyOccurrenceInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function skipOccurrence(
  input: OccurrenceRefInput,
): Promise<Result<RecurringOccurrenceVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(occurrenceRefInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function restoreOccurrence(
  input: OccurrenceRefInput,
): Promise<Result<RecurringOccurrenceVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(occurrenceRefInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function pauseRecurringRule(
  input: PauseRecurringRuleInput,
): Promise<Result<RecurringRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(pauseRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function resumeRecurringRule(
  input: ResumeRecurringRuleInput,
): Promise<Result<RecurringRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(resumeRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function endRecurringRule(
  input: EndRecurringRuleInput,
): Promise<Result<RecurringRuleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(endRecurringRuleInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}
