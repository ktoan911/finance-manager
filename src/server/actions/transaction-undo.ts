"use server";

import { inArray } from "drizzle-orm";
import { ok, type Result } from "@/contracts";
import {
  restoreDeletedTransactionInputSchema,
  type RestoreDeletedTransactionInput,
  type RestoreDeletedTransactionResult,
} from "@/contracts/transaction-undo";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { closedPeriodWarnings, revalidateFinancialPages } from "@/server/action-support";
import { withWriteTransaction } from "@/server/repo";
import { restoreDeletedTransaction as restoreRepo } from "@/server/repo/transaction-undo";

/** D30 · UX #28: "Hoàn tác" ngay sau khi xóa giao dịch (bỏ xóa mềm của đúng lần xóa đó). */
export async function restoreDeletedTransaction(
  input: RestoreDeletedTransactionInput,
): Promise<Result<RestoreDeletedTransactionResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(restoreDeletedTransactionInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const out = await withWriteTransaction(db, async (tx) => {
      const res = await restoreRepo(tx, parsed.data);
      const flagged = res.flaggedPeriodIds.length
        ? await tx
            .select()
            .from(s.budgetPeriods)
            .where(inArray(s.budgetPeriods.id, res.flaggedPeriodIds))
        : [];
      return { res, flagged };
    });
    revalidateFinancialPages();
    return ok(
      { id: out.res.id, alsoRestoredIds: out.res.alsoRestoredIds },
      { replayed: out.res.replayed, warnings: closedPeriodWarnings(out.flagged) },
    );
  } catch (error) {
    return toErr(error);
  }
}
