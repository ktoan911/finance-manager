/**
 * Ghi một `Fixture` vào DB (seed dev, test tích hợp). Chạy trong một transaction.
 * `reset: true` xóa dữ liệu nghiệp vụ trước (giữ bảng auth).
 */
import type { Db } from "@/db/create-client";
import * as schema from "@/db/schema";
import { deleteBusinessData } from "@/server/repo/reset";
import { withWriteTransaction, type Executor } from "@/server/repo/executor";
import type { Fixture } from "./build-fixture";

export async function insertFixture(db: Db, fx: Fixture, options: { reset?: boolean } = {}) {
  await withWriteTransaction(db, async (tx: Executor) => {
    // Xóa theo thứ tự khóa ngoại, mở khóa trigger "chỉ thêm" trong cùng transaction (SEC-6).
    if (options.reset) await deleteBusinessData(tx);
    await tx.insert(schema.settings).values(fx.settings);
    await tx.insert(schema.payScheduleHistory).values(fx.payScheduleHistory);
    await tx.insert(schema.accounts).values(fx.accounts);
    await tx.insert(schema.goals).values(fx.goals);
    await tx.insert(schema.categories).values(fx.categories);
    // Giao dịch chuyển phải có trước phí trỏ tới nó.
    const ordered = [...fx.transactions].sort(
      (a, b) => Number(a.feeOfTransactionId !== null) - Number(b.feeOfTransactionId !== null),
    );
    if (ordered.length) await tx.insert(schema.transactions).values(ordered);
    if (fx.transactionSplits.length)
      await tx.insert(schema.transactionSplits).values(fx.transactionSplits);
    if (fx.plannedItems.length) await tx.insert(schema.plannedItems).values(fx.plannedItems);
    if (fx.budgetPeriods.length) await tx.insert(schema.budgetPeriods).values(fx.budgetPeriods);
    if (fx.budgetAllocations.length)
      await tx.insert(schema.budgetAllocations).values(fx.budgetAllocations);
    if (fx.budgetMovements.length)
      await tx.insert(schema.budgetMovements).values(fx.budgetMovements);
    if (fx.periodSnapshots.length)
      await tx.insert(schema.periodSnapshots).values(fx.periodSnapshots);
    if (fx.periodReviewFlags.length)
      await tx.insert(schema.periodReviewFlags).values(fx.periodReviewFlags);
  });
}
