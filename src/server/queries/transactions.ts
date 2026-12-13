import "server-only";
import {
  transactionListQuerySchema,
  type TransactionListQueryInput,
  type TransactionListVM,
  type TransactionRowVM,
} from "@/contracts";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildTransactionListVM, loadDataSet, transactionRowById } from "@/server/repo/views";

/**
 * Danh sách giao dịch theo bộ lọc + phân trang. Truy vấn sai được bỏ qua từng trường
 * (giống `transactionQueryFromSearchParams`); bỏ trống `time` = kỳ hiện tại theo budgetMode (D4a).
 */
export async function listTransactions(
  query: TransactionListQueryInput = {},
): Promise<TransactionListVM> {
  await requireOwner();
  const parsed = transactionListQuerySchema.safeParse(query);
  const data = parsed.success ? parsed.data : transactionListQuerySchema.parse({});
  const ds = await loadDataSet(await getDb());
  return buildTransactionListVM(ds, getToday(), data);
}

/** Một giao dịch (form sửa). Không có hoặc đã xóa mềm → null. */
export async function getTransaction(id: string): Promise<TransactionRowVM | null> {
  await requireOwner();
  if (typeof id !== "string" || id.length === 0 || id.length > 64) return null;
  const ds = await loadDataSet(await getDb());
  return transactionRowById(ds, id);
}
