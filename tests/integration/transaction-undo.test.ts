/** D30 · UX #28: hoàn tác xóa giao dịch = bỏ xóa mềm của đúng lần xóa, kèm phí, trong thời hạn. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { UNDO_DELETE_WINDOW_MS } from "@/contracts/transaction-undo";
import { transactionsRepo, withWriteTransaction } from "@/server/repo";
import { restoreDeletedTransaction } from "@/server/repo/transaction-undo";
import { createTestDb, type TestDb } from "../support/test-db";
import { buildWorld, newKey, type World } from "../support/world";

let t: TestDb;
let w: World;

beforeEach(async () => {
  t = await createTestDb();
  w = await buildWorld(t.db);
});
afterEach(() => t?.cleanup());

async function deletedAtOf(id: string) {
  return (await t.db.select().from(s.transactions).where(eq(s.transactions.id, id)).get())!
    .deletedAt;
}

async function remove(id: string) {
  await withWriteTransaction(t.db, (tx) => transactionsRepo.deleteTransaction(tx, id));
  return (await deletedAtOf(id))!;
}

describe("hoàn tác xóa giao dịch", () => {
  it("khôi phục giao dịch chuyển kèm phí đã xóa cùng lúc; gọi lại không đổi gì", async () => {
    const r = await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.createTransaction(tx, {
        type: "transfer",
        date: "2026-12-01" as LocalDate,
        amount: 50_000,
        accountId: w.accounts.bank,
        toAccountId: w.accounts.cash,
        fee: { amount: 220, categoryId: w.categories.fees },
        idempotencyKey: newKey(),
      }),
    );
    const id = r.data.transaction.id;
    const feeId = r.data.fee!.id;
    const deletedAt = await remove(id);
    expect((await transactionsRepo.listTransactions(t.db, {})).total).toBe(0);

    const out = await withWriteTransaction(t.db, (tx) =>
      restoreDeletedTransaction(tx, { id, deletedAt }),
    );
    expect(out).toMatchObject({ id, alsoRestoredIds: [feeId], replayed: false });
    expect(await deletedAtOf(id)).toBeNull();
    expect(await deletedAtOf(feeId)).toBeNull();

    const again = await withWriteTransaction(t.db, (tx) =>
      restoreDeletedTransaction(tx, { id, deletedAt }),
    );
    expect(again.replayed).toBe(true);
  });

  it("không khôi phục phí đã bị xóa từ trước (khác thời điểm)", async () => {
    const r = await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.createTransaction(tx, {
        type: "transfer",
        date: "2026-12-01" as LocalDate,
        amount: 10_000,
        accountId: w.accounts.bank,
        toAccountId: w.accounts.cash,
        fee: { amount: 110, categoryId: w.categories.fees },
        idempotencyKey: newKey(),
      }),
    );
    const feeId = r.data.fee!.id;
    await t.db.update(s.transactions).set({ deletedAt: 1_000 }).where(eq(s.transactions.id, feeId));
    const deletedAt = await remove(r.data.transaction.id);
    const out = await withWriteTransaction(t.db, (tx) =>
      restoreDeletedTransaction(tx, { id: r.data.transaction.id, deletedAt }),
    );
    expect(out.alsoRestoredIds).toEqual([]);
    expect(await deletedAtOf(feeId)).toBe(1_000);
  });

  it("từ chối khi sai lần xóa hoặc quá thời hạn", async () => {
    const r = await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.createTransaction(tx, {
        type: "expense",
        date: "2026-12-02" as LocalDate,
        amount: 1_200,
        accountId: w.accounts.cash,
        splits: [{ categoryId: w.categories.dining, amount: 1_200 }],
      }),
    );
    const id = r.data.transaction.id;
    const deletedAt = await remove(id);
    await expect(
      withWriteTransaction(t.db, (tx) =>
        restoreDeletedTransaction(tx, { id, deletedAt: deletedAt - 1 }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      withWriteTransaction(t.db, (tx) =>
        restoreDeletedTransaction(tx, { id, deletedAt }, deletedAt + UNDO_DELETE_WINDOW_MS + 1),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await deletedAtOf(id)).toBe(deletedAt);
  });
});
