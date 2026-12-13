/**
 * Giao dịch thực tế trên DB thật (D5): chuyển nguyên tử + phí, PASMO, thẻ tín dụng, hoàn tiền,
 * dòng tách lệch tổng, idempotency, lưu trữ và chặn xóa cứng.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { computeCurrentBalance } from "@/domain/cashflow";
import { spendingByCategory } from "@/domain/spending";
import {
  accountsRepo,
  cashflowRepo,
  categoriesRepo,
  transactionsRepo,
  withWriteTransaction,
} from "@/server/repo";
import { createTestDb, type TestDb } from "../support/test-db";
import { buildWorld, newKey, type World } from "../support/world";

const TODAY = "2026-12-13" as LocalDate;
const PERIOD = { start: "2026-11-25", endExclusive: "2026-12-25" } as {
  start: LocalDate;
  endExclusive: LocalDate;
};
let t: TestDb;
let w: World;

beforeEach(async () => {
  t = await createTestDb();
  w = await buildWorld(t.db);
});
afterEach(() => t?.cleanup());

const create = (input: transactionsRepo.TransactionInput) =>
  withWriteTransaction(t.db, (tx) => transactionsRepo.createTransaction(tx, input));

async function balances() {
  const input = await cashflowRepo.loadCashflowInput(t.db, TODAY);
  const cb = computeCurrentBalance(input.accounts, input.transactions, TODAY);
  const by = Object.fromEntries(cb.accounts.map((a) => [a.accountId, a.balance]));
  return { total: cb.total, by };
}

async function spending() {
  return spendingByCategory(await transactionsRepo.loadLedger(t.db), PERIOD);
}

describe("chuyển nội bộ", () => {
  it("giảm nguồn, tăng đích; phí là khoản chi riêng liên kết, tạo cùng transaction", async () => {
    const res = await create({
      type: "transfer",
      date: "2026-12-01" as LocalDate,
      amount: 50_000,
      accountId: w.accounts.bank,
      toAccountId: w.accounts.cash,
      fee: { amount: 220, categoryId: w.categories.fees },
      idempotencyKey: newKey(),
    });
    expect(res.data.fee).toMatchObject({
      type: "expense",
      amount: 220,
      feeOfTransactionId: res.data.transaction.id,
    });
    const b = await balances();
    expect(b.by[w.accounts.bank]).toBe(300_000 - 50_000 - 220);
    expect(b.by[w.accounts.cash]).toBe(20_000 + 50_000);
    const sp = await spending();
    expect(sp.get(w.categories.fees)).toBe(220);
    expect([...sp.values()].reduce((a, v) => a + v, 0)).toBe(220); // chuyển không phải chi tiêu
  });

  it("lỗi giữa chừng (phí trỏ danh mục không tồn tại) ⇒ rollback cả giao dịch chuyển", async () => {
    await expect(
      withWriteTransaction(t.db, async (tx) => {
        const r = await transactionsRepo.createTransaction(tx, {
          type: "transfer",
          date: "2026-12-01" as LocalDate,
          amount: 50_000,
          accountId: w.accounts.bank,
          toAccountId: w.accounts.cash,
        });
        // Bước thứ hai trong cùng transaction thất bại ở tầng DB (khóa ngoại).
        await tx.insert(s.transactions).values({
          type: "expense",
          date: "2026-12-01",
          amount: 220,
          accountId: "khong-ton-tai",
          feeOfTransactionId: r.data.transaction.id,
        });
      }),
    ).rejects.toThrow();
    expect(await t.db.select().from(s.transactions)).toHaveLength(0);
    expect((await balances()).total).toBe(320_000);
  });

  it("phí sai danh mục bị từ chối trước khi ghi, không còn bản ghi nào", async () => {
    await expect(
      create({
        type: "transfer",
        date: "2026-12-01" as LocalDate,
        amount: 50_000,
        accountId: w.accounts.bank,
        toAccountId: w.accounts.cash,
        fee: { amount: 220, categoryId: w.categories.salary },
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await t.db.select().from(s.transactions)).toHaveLength(0);
  });

  it("gửi lại cùng key (tuần tự và song song) chỉ tạo một giao dịch", async () => {
    const k = newKey();
    const input = {
      type: "transfer" as const,
      date: "2026-12-01" as LocalDate,
      amount: 1_000,
      accountId: w.accounts.bank,
      toAccountId: w.accounts.cash,
      fee: { amount: 110, categoryId: w.categories.fees },
      idempotencyKey: k,
    };
    const [a, b] = await Promise.all([create(input), create(input)]);
    const c = await create(input);
    expect(
      new Set([a.data.transaction.id, b.data.transaction.id, c.data.transaction.id]).size,
    ).toBe(1);
    expect([a.replayed, b.replayed, c.replayed].filter(Boolean)).toHaveLength(2);
    expect(await t.db.select().from(s.transactions)).toHaveLength(2); // chuyển + phí
  });
});

describe("PASMO và thẻ tín dụng", () => {
  it("nạp PASMO là chuyển (không phải chi), đi tàu bằng PASMO là chi", async () => {
    await create({
      type: "transfer",
      date: "2026-12-02" as LocalDate,
      amount: 5_000,
      accountId: w.accounts.bank,
      toAccountId: w.accounts.pasmo,
    });
    await create({
      type: "expense",
      date: "2026-12-03" as LocalDate,
      amount: 320,
      accountId: w.accounts.pasmo,
      splits: [{ categoryId: w.categories.train, amount: 320 }],
    });
    const b = await balances();
    expect(b.by[w.accounts.pasmo]).toBe(4_680);
    expect(b.total).toBe(320_000 - 320);
    const sp = await spending();
    expect(sp.get(w.categories.train)).toBe(320);
    expect(sp.size).toBe(1);
  });

  it("quẹt thẻ tính chi vào ngày mua; trả thẻ là chuyển, không cộng chi lần nữa", async () => {
    await create({
      type: "expense",
      date: "2026-11-30" as LocalDate,
      amount: 12_000,
      accountId: w.accounts.card,
      splits: [{ categoryId: w.categories.shopping, amount: 12_000 }],
    });
    let b = await balances();
    expect(b.by[w.accounts.card]).toBe(-12_000); // dư nợ
    expect(b.total).toBe(320_000); // thẻ không nằm trong thanh khoản
    expect((await spending()).get(w.categories.shopping)).toBe(12_000);

    await create({
      type: "transfer",
      date: "2026-12-10" as LocalDate,
      amount: 12_000,
      accountId: w.accounts.bank,
      toAccountId: w.accounts.card,
    });
    b = await balances();
    expect(b.by[w.accounts.card]).toBe(0);
    expect(b.total).toBe(308_000);
    expect((await spending()).get(w.categories.shopping)).toBe(12_000);
  });
});

describe("hoàn tiền và dòng tách", () => {
  it("hoàn tiền giảm chi của danh mục; dòng tách nhiều danh mục", async () => {
    await create({
      type: "expense",
      date: "2026-12-05" as LocalDate,
      amount: 9_000,
      accountId: w.accounts.card,
      merchant: "Siêu thị gần nhà",
      splits: [
        { categoryId: w.categories.grocery, amount: 6_000 },
        { categoryId: w.categories.shopping, amount: 3_000 },
      ],
    });
    await create({
      type: "refund",
      date: "2026-12-07" as LocalDate,
      amount: 1_000,
      accountId: w.accounts.card,
      splits: [{ categoryId: w.categories.shopping, amount: 1_000 }],
    });
    const sp = await spending();
    expect(sp.get(w.categories.grocery)).toBe(6_000);
    expect(sp.get(w.categories.shopping)).toBe(2_000);
    expect((await balances()).by[w.accounts.card]).toBe(-8_000);
  });

  it("dòng tách lệch tổng bị từ chối, không ghi gì", async () => {
    await expect(
      create({
        type: "expense",
        date: "2026-12-05" as LocalDate,
        amount: 9_000,
        accountId: w.accounts.card,
        splits: [
          { categoryId: w.categories.grocery, amount: 6_000 },
          { categoryId: w.categories.shopping, amount: 2_000 },
        ],
      }),
    ).rejects.toMatchObject({ code: "VALIDATION", fieldErrors: { splits: [expect.any(String)] } });
    expect(await t.db.select().from(s.transactions)).toHaveLength(0);
  });

  it("sửa và xóa mềm cập nhật báo cáo", async () => {
    const r = await create({
      type: "expense",
      date: "2026-12-05" as LocalDate,
      amount: 1_000,
      accountId: w.accounts.cash,
      splits: [{ categoryId: w.categories.dining, amount: 1_000 }],
    });
    await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.updateTransaction(tx, r.data.transaction.id, {
        type: "expense",
        date: "2026-12-05" as LocalDate,
        amount: 1_500,
        accountId: w.accounts.cash,
        splits: [{ categoryId: w.categories.dining, amount: 1_500 }],
      }),
    );
    expect((await spending()).get(w.categories.dining)).toBe(1_500);
    await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.deleteTransaction(tx, r.data.transaction.id),
    );
    expect((await spending()).get(w.categories.dining)).toBeUndefined();
    expect((await balances()).by[w.accounts.cash]).toBe(20_000);
    const list = await transactionsRepo.listTransactions(t.db, {});
    expect(list.total).toBe(0);
  });

  it("lọc giao dịch theo ngày, tài khoản, danh mục", async () => {
    await create({
      type: "expense",
      date: "2026-12-01" as LocalDate,
      amount: 100,
      accountId: w.accounts.cash,
      splits: [{ categoryId: w.categories.dining, amount: 100 }],
    });
    await create({
      type: "expense",
      date: "2026-12-02" as LocalDate,
      amount: 200,
      accountId: w.accounts.bank,
      splits: [{ categoryId: w.categories.grocery, amount: 200 }],
    });
    await create({
      type: "transfer",
      date: "2026-12-03" as LocalDate,
      amount: 300,
      accountId: w.accounts.bank,
      toAccountId: w.accounts.cash,
    });
    const byAccount = await transactionsRepo.listTransactions(t.db, { accountId: w.accounts.cash });
    expect(byAccount.items.map((i) => i.transaction.amount)).toEqual([300, 100]);
    const byCat = await transactionsRepo.listTransactions(t.db, {
      categoryId: w.categories.grocery,
    });
    expect(byCat.items.map((i) => i.transaction.amount)).toEqual([200]);
    const byDate = await transactionsRepo.listTransactions(t.db, {
      range: { start: "2026-12-02" as LocalDate, endExclusive: "2026-12-03" as LocalDate },
    });
    expect(byDate.total).toBe(1);
  });
});

describe("lưu trữ và chặn xóa cứng", () => {
  it("tài khoản/danh mục có lịch sử: không xóa được, lưu trữ được; chưa có lịch sử thì xóa được", async () => {
    await create({
      type: "expense",
      date: "2026-12-05" as LocalDate,
      amount: 1_000,
      accountId: w.accounts.cash,
      splits: [{ categoryId: w.categories.dining, amount: 1_000 }],
    });
    await expect(
      withWriteTransaction(t.db, (tx) => accountsRepo.deleteAccount(tx, w.accounts.cash)),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      withWriteTransaction(t.db, (tx) => categoriesRepo.deleteCategory(tx, w.categories.dining)),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    // Xóa cứng ở tầng DB cũng bị khóa ngoại chặn.
    await expect(
      t.db.delete(s.accounts).where(eq(s.accounts.id, w.accounts.cash)),
    ).rejects.toThrow();

    await withWriteTransaction(t.db, (tx) =>
      accountsRepo.setAccountArchived(tx, w.accounts.cash, true),
    );
    await withWriteTransaction(t.db, (tx) =>
      categoriesRepo.setCategoryArchived(tx, w.categories.dining, true),
    );
    expect((await accountsRepo.listAccounts(t.db)).map((a) => a.id)).not.toContain(w.accounts.cash);
    // Lịch sử vẫn còn và vẫn được tính.
    expect((await spending()).get(w.categories.dining)).toBe(1_000);
    // Giao dịch mới không dùng được tài khoản/danh mục đã lưu trữ.
    await expect(
      create({
        type: "expense",
        date: "2026-12-06" as LocalDate,
        amount: 1,
        accountId: w.accounts.cash,
        splits: [{ categoryId: w.categories.dining, amount: 1 }],
      }),
    ).rejects.toMatchObject({
      code: "ARCHIVED",
      fieldErrors: { accountId: [expect.any(String)], "splits.0.categoryId": [expect.any(String)] },
    });

    const fresh = await withWriteTransaction(t.db, (tx) =>
      accountsRepo.createAccount(tx, {
        name: "Ví phụ",
        type: "cash",
        openingBalance: 0,
        openingDate: TODAY,
      }),
    );
    await withWriteTransaction(t.db, (tx) => accountsRepo.deleteAccount(tx, fresh.id));
    expect(await t.db.select().from(s.accounts).where(eq(s.accounts.id, fresh.id))).toHaveLength(0);
  });
});
