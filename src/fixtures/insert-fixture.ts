/**
 * Ghi một `Fixture` vào DB (seed dev, test tích hợp). Chạy trong một transaction.
 * `reset: true` xóa dữ liệu nghiệp vụ trước (giữ bảng auth).
 */
import { isNotNull } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as schema from "@/db/schema";
import type { Fixture } from "./build-fixture";

/** Thứ tự xóa (con trước, cha sau). */
const TABLES_CHILD_FIRST = [
  schema.periodReviewFlags,
  schema.periodSnapshots,
  schema.budgetMovements,
  schema.budgetAllocations,
  schema.budgetPeriods,
  schema.plannedItems,
  schema.transactionSplits,
  schema.transactions,
  schema.categories,
  schema.goals,
  schema.accounts,
  schema.payScheduleHistory,
  schema.settings,
];

export async function insertFixture(db: Db, fx: Fixture, options: { reset?: boolean } = {}) {
  await db.transaction(async (tx) => {
    if (options.reset) {
      for (const table of TABLES_CHILD_FIRST) {
        // FK tự tham chiếu: xóa phí (fee_of_transaction_id) trước giao dịch chuyển.
        if (table === schema.transactions) {
          await tx
            .delete(schema.transactions)
            .where(isNotNull(schema.transactions.feeOfTransactionId));
        }
        await tx.delete(table);
      }
    }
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
