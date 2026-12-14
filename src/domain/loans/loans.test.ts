import { describe, expect, it } from "vitest";
import type { LocalDate } from "../dates";
import { loanDues, summarizeLoanLedger, type LoanLedgerTx } from "./index";

const d = (s: string) => s as LocalDate;

describe("loanDues", () => {
  it("hạn một lần: cả số còn lại vào ngày hạn, quá hạn khi ngày < hôm nay", () => {
    const terms = {
      principal: 50_000,
      repaid: 20_000,
      dueDate: d("2026-12-10"),
      installment: null,
    };
    expect(loanDues(terms, { today: d("2026-12-15"), endExclusive: d("2027-01-01") })).toEqual([
      { date: "2026-12-10", amount: 30_000, installmentNo: null, overdue: true },
    ]);
    expect(loanDues(terms, { today: d("2026-12-01"), endExclusive: d("2026-12-10") })).toEqual([]);
  });

  it("đã trả hết hoặc không có hạn: không có lần nào", () => {
    expect(
      loanDues(
        { principal: 10_000, repaid: 10_000, dueDate: d("2026-12-10"), installment: null },
        { today: d("2026-12-15"), endExclusive: d("2027-12-01") },
      ),
    ).toEqual([]);
    expect(
      loanDues(
        { principal: 10_000, repaid: 0, dueDate: null, installment: null },
        { today: d("2026-12-15"), endExclusive: d("2027-12-01") },
      ),
    ).toEqual([]);
  });

  it("trả góp: lần cuối là phần còn lại, trả một phần lấp lần sớm nhất", () => {
    const installment = { amount: 30_000, firstDueDate: d("2026-11-30"), intervalMonths: 1 };
    const dues = loanDues(
      { principal: 100_000, repaid: 40_000, dueDate: null, installment },
      { today: d("2026-12-15"), endExclusive: d("2027-12-01") },
    );
    // Lần 1 (30/11) đã trả đủ; lần 2 (30/12) còn 20.000; lần 3 30.000; lần 4 (28/02) còn 10.000.
    expect(dues).toEqual([
      { date: "2026-12-30", amount: 20_000, installmentNo: 2, overdue: false },
      { date: "2027-01-30", amount: 30_000, installmentNo: 3, overdue: false },
      { date: "2027-02-28", amount: 10_000, installmentNo: 4, overdue: false },
    ]);
    expect(dues.reduce((s, x) => s + x.amount, 0)).toBe(60_000);
  });

  it("trả góp: lần quá hạn gắn cờ, tầm nhìn cắt theo endExclusive, số lần tối đa", () => {
    const installment = { amount: 1_000, firstDueDate: d("2026-10-01"), intervalMonths: 2 };
    const dues = loanDues(
      { principal: 10_000, repaid: 0, dueDate: null, installment },
      { today: d("2026-12-15"), endExclusive: d("2027-02-02") },
    );
    expect(dues.map((x) => [x.date, x.overdue])).toEqual([
      ["2026-10-01", true],
      ["2026-12-01", true],
      ["2027-02-01", false],
    ]);
    expect(
      loanDues(
        { principal: 10_000, repaid: 0, dueDate: null, installment },
        { today: d("2026-12-15"), endExclusive: d("2100-01-01"), maxCount: 2 },
      ),
    ).toHaveLength(2);
  });

  it("trả góp số nhỏ với số đã trả lớn không lặp từ đầu", () => {
    const dues = loanDues(
      {
        principal: 1_000_000_000,
        repaid: 999_999_998,
        dueDate: null,
        installment: { amount: 1, firstDueDate: d("2000-01-01"), intervalMonths: 1 },
      },
      { today: d("2026-12-15"), endExclusive: d("2100-12-31") },
    );
    expect(dues).toEqual([]); // lần kế nằm sau năm 2100
  });
});

describe("summarizeLoanLedger", () => {
  const tx = (p: Partial<LoanLedgerTx> & Pick<LoanLedgerTx, "id" | "date" | "amount">) =>
    ({
      type: "transfer",
      accountId: "bank",
      toAccountId: "loan",
      note: null,
      ...p,
    }) as LoanLedgerTx;

  it("cho vay: chuyển vào tài khoản vay là đưa tiền, chuyển ra là nhận trả", () => {
    const ledger = summarizeLoanLedger({
      direction: "lent",
      accountId: "loan",
      openingBalance: 0,
      openingDate: d("2026-12-01"),
      transactions: [
        tx({ id: "t1", date: d("2026-12-01"), amount: 50_000 }),
        tx({
          id: "t2",
          date: d("2026-12-10"),
          amount: 20_000,
          accountId: "loan",
          toAccountId: "bank",
        }),
      ],
    });
    expect(ledger).toMatchObject({
      principal: 50_000,
      repaid: 20_000,
      outstanding: 30_000,
      settledOn: null,
    });
    expect(ledger.entries.map((e) => [e.kind, e.amount, e.counterAccountId])).toEqual([
      ["disbursement", 50_000, "bank"],
      ["repayment", 20_000, "bank"],
    ]);
  });

  it("đang nợ có từ trước: số dư đầu âm là gốc; trả hết thì có ngày tất toán", () => {
    const ledger = summarizeLoanLedger({
      direction: "borrowed",
      accountId: "loan",
      openingBalance: -100_000,
      openingDate: d("2026-01-01"),
      transactions: [
        tx({ id: "t1", date: d("2026-12-05"), amount: 60_000 }),
        tx({ id: "t2", date: d("2026-12-20"), amount: 40_000 }),
      ],
    });
    expect(ledger).toMatchObject({
      principal: 100_000,
      repaid: 100_000,
      outstanding: 0,
      settledOn: "2026-12-20",
    });
    expect(ledger.entries[0]).toMatchObject({ kind: "opening", transactionId: null });
  });

  it("xóa nợ: chi trên tài khoản cho vay / thu trên tài khoản nợ là write_off, không phải trả", () => {
    const lent = summarizeLoanLedger({
      direction: "lent",
      accountId: "loan",
      openingBalance: 0,
      openingDate: d("2026-12-01"),
      transactions: [
        tx({ id: "t1", date: d("2026-12-01"), amount: 50_000 }),
        tx({
          id: "t2",
          date: d("2026-12-05"),
          amount: 10_000,
          accountId: "loan",
          toAccountId: "bank",
        }),
        tx({
          id: "t3",
          date: d("2026-12-20"),
          amount: 40_000,
          type: "expense",
          accountId: "loan",
          toAccountId: null,
        }),
      ],
    });
    expect(lent).toMatchObject({
      repaid: 10_000,
      writtenOff: 40_000,
      outstanding: 0,
      settledOn: "2026-12-20",
    });
    expect(lent.entries.at(-1)?.kind).toBe("write_off");
    const borrowed = summarizeLoanLedger({
      direction: "borrowed",
      accountId: "loan",
      openingBalance: -30_000,
      openingDate: d("2026-12-01"),
      transactions: [
        tx({
          id: "t1",
          date: d("2026-12-09"),
          amount: 30_000,
          type: "income",
          accountId: "loan",
          toAccountId: null,
        }),
      ],
    });
    expect(borrowed).toMatchObject({ repaid: 0, writtenOff: 30_000, outstanding: 0 });
  });
});
