"use server";

import {
  saveReconciliationInputSchema,
  type ReconciliationRecordVM,
  type SaveReconciliationInput,
} from "@/contracts/wave3/reconciliation";
import { ok, type Result } from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import { saveReconciliationWrite } from "@/server/repo/reconciliation";

/**
 * Ghi nhận đối soát. Chênh 0 và không còn dòng cần xem → `reconciled`; ngược lại `needs_review` (cần ghi chú).
 * Sổ đổi từ lúc xem (`bookFingerprint`) → CONFLICT. Gửi lại cùng nội dung → `replayed`.
 */
export async function saveReconciliation(
  input: SaveReconciliationInput,
): Promise<Result<ReconciliationRecordVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveReconciliationInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const res = await withWriteTransaction(await getDb(), (tx) =>
      saveReconciliationWrite(tx, parsed.data, today),
    );
    if (!res.replayed) revalidateFinancialPages();
    return ok(res.record, { replayed: res.replayed });
  } catch (error) {
    return toErr(error);
  }
}
