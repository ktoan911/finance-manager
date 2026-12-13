/**
 * Xóa toàn bộ dữ liệu nghiệp vụ (dùng cho `pnpm db:seed --reset` và test). KHÔNG đụng bảng auth.
 * Thứ tự xóa theo khóa ngoại; gọi trong một transaction ghi.
 */
import { eq, isNotNull } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Executor } from "./executor";
import { deleteWave23Data } from "./reset-wave23";

export async function deleteBusinessData(ex: Executor): Promise<void> {
  // Mở khóa trigger "chỉ thêm" (SEC-6) chỉ trong transaction này.
  await ex.insert(s.ledgerResetGuard).values({ id: 1 }).onConflictDoNothing();
  await deleteWave23Data(ex);
  await ex.delete(s.periodReviewFlags);
  await ex.delete(s.periodSnapshots);
  // Reversal trỏ về bản gốc: xóa reversal trước.
  await ex.delete(s.budgetMovements).where(eq(s.budgetMovements.kind, "reversal"));
  await ex.delete(s.budgetMovements);
  await ex.delete(s.budgetAllocations);
  await ex.delete(s.budgetPeriods);
  await ex.delete(s.plannedItems);
  await ex.delete(s.transactionSplits);
  // Phí trỏ về giao dịch chuyển: xóa phí trước.
  await ex.delete(s.transactions).where(isNotNull(s.transactions.feeOfTransactionId));
  await ex.delete(s.transactions);
  await ex.delete(s.categories);
  await ex.delete(s.goals);
  await ex.delete(s.accounts);
  await ex.delete(s.payScheduleHistory);
  await ex.delete(s.settings);
  await ex.delete(s.ledgerResetGuard);
}
