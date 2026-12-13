"use server";
/** STUB frontend Đợt 2: kiểm Zod rồi trả `NOT_IMPLEMENTED` (backend thay khi tích hợp). */
import {
  err,
  type Result,
} from "@/contracts";
import {
  linkStatementPlannedItemInputSchema,
  overrideStatementDueDateInputSchema,
  setCardScheduleInputSchema,
  setManualPaymentAllocationsInputSchema,
  type CardOverviewVM,
  type CardScheduleVM,
  type CardStatementVM,
  type LinkStatementPlannedItemInput,
  type OverrideStatementDueDateInput,
  type SetCardScheduleInput,
  type SetManualPaymentAllocationsInput,
} from "@/contracts/wave2";
import { parseInput } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";

const NOT_IMPLEMENTED = "Máy chủ chưa hỗ trợ thao tác này. Dữ liệu đang nhập vẫn còn.";

export async function setCardSchedule(input: SetCardScheduleInput): Promise<Result<CardScheduleVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setCardScheduleInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function overrideStatementDueDate(
  input: OverrideStatementDueDateInput,
): Promise<Result<CardStatementVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(overrideStatementDueDateInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function setManualPaymentAllocations(
  input: SetManualPaymentAllocationsInput,
): Promise<Result<CardOverviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setManualPaymentAllocationsInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function linkStatementPlannedItem(
  input: LinkStatementPlannedItemInput,
): Promise<Result<CardStatementVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkStatementPlannedItemInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}
