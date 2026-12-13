"use server";
/**
 * STUB frontend Đợt 2: kiểm Zod rồi trả `NOT_IMPLEMENTED`. Riêng `dryRun` của nạp/rút trả bản
 * xem trước từ fixture (không ghi gì) để UI hiện "trước → sau".
 */
import {
  err,
  ok,
  type Result,
} from "@/contracts";
import {
  archiveGoalInputSchema,
  createGoalInputSchema,
  holdToGoalInputSchema,
  linkGoalSpendingInputSchema,
  releaseFromGoalInputSchema,
  unlinkGoalSpendingInputSchema,
  updateGoalInputSchema,
  type ArchiveGoalInput,
  type CreateGoalInput,
  type GoalMovementResult,
  type GoalSummaryVM,
  type HoldToGoalInput,
  type LinkGoalSpendingInput,
  type ReleaseFromGoalInput,
  type UnlinkGoalSpendingInput,
  type UpdateGoalInput,
} from "@/contracts/wave2";
import { buildFixture } from "@/fixtures";
import { fixtureGoalMovement } from "@/fixtures/ui-wave2";
import { parseInput } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

const NOT_IMPLEMENTED = "Máy chủ chưa hỗ trợ thao tác này. Dữ liệu đang nhập vẫn còn.";

export async function createGoal(input: CreateGoalInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function updateGoal(input: UpdateGoalInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function archiveGoal(input: ArchiveGoalInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archiveGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function holdToGoal(input: HoldToGoalInput): Promise<Result<GoalMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(holdToGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  if (!parsed.data.dryRun) return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
  const preview = fixtureGoalMovement(buildFixture(getToday()), parsed.data.goalId, parsed.data.amount);
  return preview ? ok(preview) : err("NOT_FOUND", "Không tìm thấy quỹ.");
}

export async function releaseFromGoal(
  input: ReleaseFromGoalInput,
): Promise<Result<GoalMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(releaseFromGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  const fx = buildFixture(getToday());
  const preview = fixtureGoalMovement(fx, parsed.data.goalId, -parsed.data.amount);
  if (!preview) return err("NOT_FOUND", "Không tìm thấy quỹ.");
  if (parsed.data.amount > preview.heldBefore) {
    return err("VALIDATION", "Dữ liệu chưa hợp lệ", {
      amount: [`Quỹ đang giữ ${preview.heldBefore.toLocaleString("vi-VN")} yên. Nhập số rút tối đa bằng số này.`],
    });
  }
  if (!parsed.data.dryRun) return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
  return ok(preview);
}

export async function linkGoalSpending(input: LinkGoalSpendingInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkGoalSpendingInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function unlinkGoalSpending(
  input: UnlinkGoalSpendingInput,
): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unlinkGoalSpendingInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}
