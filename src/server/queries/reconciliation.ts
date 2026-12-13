import "server-only";
/** STUB (frontend Đợt 3): đối soát dựng từ fixture. Backend thay bằng `reconcile()` + repo. */
import { AppError } from "@/contracts";
import {
  reconciliationQuerySchema,
  type ReconciliationQuery,
  type ReconciliationVM,
} from "@/contracts/wave3";
import { buildReconciliationVM } from "@/fixtures/ui-wave3";
import { requireOwner } from "@/server/auth/require-owner";
import { wave3FixtureContext } from "@/server/wave3-stub-support";

export async function getReconciliation(input: ReconciliationQuery): Promise<ReconciliationVM> {
  await requireOwner();
  const parsed = reconciliationQuerySchema.safeParse(input);
  if (!parsed.success) throw new AppError("VALIDATION", "Khoảng không hợp lệ");
  return buildReconciliationVM(parsed.data, await wave3FixtureContext());
}
