/**
 * Kịch bản 2–6: thẻ tín dụng, PASMO, chuyển có phí, hoàn tiền, dòng tách lệch (spec §4, D5).
 */
import { describe, expect, it } from "vitest";
import { createTransaction } from "@/server/actions/transactions";
import { getAccounts } from "@/server/queries/accounts";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getCashflow } from "@/server/queries/cashflow";
import { listTransactions } from "@/server/queries/transactions";
import {
  ACCOUNTS,
  addCategorized,
  addExpense,
  addTransfer,
  CATEGORIES,
  key,
  line,
  onboard,
  setToday,
  withFreshDb,
} from "./support/app";

withFreshDb();

const CURRENT = { kind: "payPeriod" as const, anchor: "2026-12-13" as const };

async function balances() {
  const vm = await getAccounts();
  const by = (name: string) => vm.accounts.find((a) => a.name === name)!;
  return {
    cash: by(ACCOUNTS.cash).balance,
    bank: by(ACCOUNTS.bank).balance,
    pasmo: by(ACCOUNTS.pasmo).balance,
    card: by(ACCOUNTS.card).balance,
    liquid: vm.totals.liquid,
    debt: vm.totals.creditCardDebt,
  };
}

describe("2 · Thẻ tín dụng", () => {
  it("quẹt thẻ: chi tính vào ngày mua, tăng dư nợ, không giảm số dư thanh khoản", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await addExpense({
      date: "2026-12-05",
      accountId: ids.acc.card,
      categoryId: ids.cat.shopping,
      amount: 10_000,
    });

    const b = await balances();
    expect(b.card).toBe(-10_000); // âm = dư nợ (D5)
    expect(b.debt).toBe(10_000);
    expect(b.liquid).toBe(320_000); // thẻ không thuộc thanh khoản (include_in_cashflow tắt)
    const budget = await getBudgetPeriod({ anchor: "2026-12-13" });
    expect(line(budget.lines, CATEGORIES.shopping).spent).toBe(10_000);
    const list = await listTransactions({
      time: { kind: "custom", start: "2026-12-05", endExclusive: "2026-12-06" },
    });
    expect(list.totals.spending).toBe(10_000);
  });

  it("trả thẻ là transfer bank→thẻ: không cộng thêm chi; thanh khoản chỉ giảm vào ngày trả", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await addExpense({
      date: "2026-12-05",
      accountId: ids.acc.card,
      categoryId: ids.cat.shopping,
      amount: 10_000,
    });
    await addTransfer({
      date: "2026-12-10",
      fromAccountId: ids.acc.bank,
      toAccountId: ids.acc.card,
      amount: 10_000,
    });

    const b = await balances();
    expect(b.card).toBe(0);
    expect(b.bank).toBe(290_000);
    expect(b.liquid).toBe(310_000);

    const budget = await getBudgetPeriod({ anchor: "2026-12-13" });
    expect(line(budget.lines, CATEGORIES.shopping).spent).toBe(10_000); // không 20.000
    const list = await listTransactions({ time: CURRENT });
    expect(list.totals.spending).toBe(10_000);
    expect(list.totals.transferCount).toBe(1);

    // Chuỗi số dư thanh khoản (điểm actual): không đổi ngày quẹt, giảm 10.000 đúng ngày trả.
    const cf = await getCashflow({ time: CURRENT });
    const actual = (d: string) =>
      cf.series.find((p) => p.kind === "actual" && p.date === d)?.balance;
    expect(actual("2026-12-04")).toBe(320_000);
    expect(actual("2026-12-05")).toBe(320_000);
    expect(actual("2026-12-09")).toBe(320_000);
    expect(actual("2026-12-10")).toBe(310_000);
    expect(cf.currentBalance).toBe(310_000);
  });
});

describe("3 · PASMO", () => {
  it("nạp PASMO là chuyển (không tính chi); đi tàu là chi trên PASMO", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await addTransfer({
      date: "2026-12-02",
      fromAccountId: ids.acc.bank,
      toAccountId: ids.acc.pasmo,
      amount: 5_000,
    });
    await addExpense({
      date: "2026-12-03",
      accountId: ids.acc.pasmo,
      categoryId: ids.cat.train,
      amount: 1_200,
    });

    const b = await balances();
    expect(b.bank).toBe(295_000);
    expect(b.pasmo).toBe(3_800);
    expect(b.liquid).toBe(318_800); // chỉ đi tàu làm giảm thanh khoản
    const budget = await getBudgetPeriod({ anchor: "2026-12-13" });
    expect(line(budget.lines, CATEGORIES.train).spent).toBe(1_200);
    const list = await listTransactions({ time: CURRENT });
    expect(list.totals.spending).toBe(1_200);
    expect(list.totals.transferCount).toBe(1);
  });
});

describe("4 · Chuyển nội bộ có phí", () => {
  it("hai tài khoản đổi đúng; phí là một expense riêng liên kết giao dịch chuyển", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const transfer = await addTransfer({
      date: "2026-12-04",
      fromAccountId: ids.acc.bank,
      toAccountId: ids.acc.cash,
      amount: 10_000,
      fee: { amount: 220, categoryId: ids.cat.fees },
    });
    expect(transfer.type).toBe("transfer");
    expect(transfer.fee?.amount).toBe(220);

    const b = await balances();
    expect(b.bank).toBe(300_000 - 10_000 - 220);
    expect(b.cash).toBe(20_000 + 10_000);
    expect(b.liquid).toBe(320_000 - 220);

    const list = await listTransactions({ time: CURRENT });
    const fee = list.items.find(
      (t) => t.type === "expense" && t.feeOfTransactionId === transfer.id,
    );
    expect(fee).toBeDefined();
    expect(fee!.amount).toBe(220);
    expect(fee!.account.id).toBe(ids.acc.bank);
    expect(list.items.filter((t) => t.type === "transfer")).toHaveLength(1);
    expect(list.totals.spending).toBe(220); // chỉ phí là chi, khoản chuyển thì không
  });
});

describe("5 · Hoàn tiền", () => {
  it("refund làm giảm chi của danh mục và tăng số dư", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await addExpense({
      date: "2026-12-01",
      accountId: ids.acc.bank,
      categoryId: ids.cat.shopping,
      amount: 5_000,
    });
    await addCategorized("refund", {
      date: "2026-12-06",
      accountId: ids.acc.bank,
      categoryId: ids.cat.shopping,
      amount: 1_500,
    });

    const budget = await getBudgetPeriod({ anchor: "2026-12-13" });
    expect(line(budget.lines, CATEGORIES.shopping)).toMatchObject({
      spent: 3_500,
      remaining: 16_500,
    });
    const list = await listTransactions({ time: CURRENT });
    expect(list.totals.spending).toBe(3_500);
    expect((await balances()).bank).toBe(300_000 - 5_000 + 1_500);
  });
});

describe("6 · Dòng tách lệch tổng", () => {
  it("tổng dòng tách ≠ amount → VALIDATION (fieldErrors ở splits), không tạo giao dịch", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const res = await createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: "2026-12-01",
      accountId: ids.acc.bank,
      amount: 10_000,
      splits: [
        { categoryId: ids.cat.groceries, amount: 6_000 },
        { categoryId: ids.cat.shopping, amount: 3_000 },
      ],
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe("VALIDATION");
      expect(Object.keys(res.error.fieldErrors ?? {}).some((k) => k.startsWith("splits"))).toBe(
        true,
      );
    }
    const list = await listTransactions({ time: CURRENT });
    expect(list.items).toHaveLength(0);
    expect((await balances()).bank).toBe(300_000);
  });

  it("dòng tách khớp tổng thì ghi được và chia đúng danh mục", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    const res = await createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: "2026-12-01",
      accountId: ids.acc.bank,
      amount: 10_000,
      splits: [
        { categoryId: ids.cat.groceries, amount: 7_000 },
        { categoryId: ids.cat.shopping, amount: 3_000 },
      ],
    });
    expect(res.ok).toBe(true);
    const budget = await getBudgetPeriod({ anchor: "2026-12-13" });
    expect(line(budget.lines, CATEGORIES.groceries).spent).toBe(7_000);
    expect(line(budget.lines, CATEGORIES.shopping).spent).toBe(3_000);
  });
});
