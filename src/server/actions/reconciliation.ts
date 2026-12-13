"use server";
/** STUB (frontend Đợt 3): validate rồi trả NOT_IMPLEMENTED. Backend thay cả file. */
import type { Result } from "@/contracts";
import {
  saveReconciliationInputSchema,
  type ReconciliationRecordVM,
  type SaveReconciliationInput,
} from "@/contracts/wave3";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput } from "@/server/action-utils";
import { notImplemented } from "@/server/wave3-stub-support";

export async function saveReconciliation(
  input: SaveReconciliationInput,
): Promise<Result<ReconciliationRecordVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveReconciliationInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Ghi nhận đối soát");
}
