import "server-only";
import { AppError, zodFieldErrors } from "@/contracts";
import {
  reconciliationQuerySchema,
  type ReconciliationQuery,
  type ReconciliationVM,
} from "@/contracts/wave3/reconciliation";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { getReconciliation as load } from "@/server/repo/reconciliation";

/**
 * Đối soát một tài khoản trên khoảng nửa mở `[start, endExclusive)`. Số sao kê lấy từ `statementBalance`
 * (nhập tay) hoặc từ cột số dư của lô nhập `batchId`; chênh lệch = số dư sổ − số dư sao kê.
 */
export async function getReconciliation(input: ReconciliationQuery): Promise<ReconciliationVM> {
  await requireOwner();
  const parsed = reconciliationQuerySchema.safeParse(input);
  if (!parsed.success) {
    throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsed.error));
  }
  return load(await getDb(), parsed.data, getToday());
}
