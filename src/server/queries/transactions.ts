import "server-only";
import {
  transactionListQuerySchema,
  type TransactionListQueryInput,
  type TransactionListVM,
  type TransactionRowVM,
} from "@/contracts";
import { requireOwner } from "@/server/auth/require-owner";
import { fixtureTransactionListVM, fixtureTransactionRowVM } from "@/fixtures";
import { getStubFixture } from "@/server/stubs";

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
  // TODO(backend): truy vấn DB có tham số, lọc theo dòng tách khi có categoryId.
  return fixtureTransactionListVM(getStubFixture(), data);
}

/** Một giao dịch (form sửa). Không có hoặc đã xóa mềm → null. */
export async function getTransaction(id: string): Promise<TransactionRowVM | null> {
  await requireOwner();
  // TODO(backend): đọc DB.
  return fixtureTransactionRowVM(getStubFixture(), id);
}
