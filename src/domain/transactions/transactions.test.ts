import { describe, expect, it } from "vitest";
import { isDomainError } from "../errors";
import { yen } from "../money";
import { compareSpending, elapsedDays, spendingByCategory } from "../spending";
import {
  assertValidTransactionDraft,
  balanceEffects,
  type DraftContext,
  type LedgerTransaction,
  type TransactionDraft,
} from "./index";

const ctx: DraftContext = {
  accounts: new Map([
    ["bank", { id: "bank", type: "bank", openingDate: "2026-11-01", archived: false }],
    ["card", { id: "card", type: "credit_card", openingDate: "2026-11-01", archived: false }],
    ["old", { id: "old", type: "cash", openingDate: "2026-11-01", archived: true }],
  ]),
  categories: new Map([
    ["dining", { id: "dining", kind: "expense", archived: false }],
    ["salary", { id: "salary", kind: "income", archived: false }],
    ["gone", { id: "gone", kind: "expense", archived: true }],
  ]),
};

function fieldErrors(draft: TransactionDraft, c: DraftContext = ctx) {
  try {
    assertValidTransactionDraft(draft, c);
    return null;
  } catch (e) {
    if (isDomainError(e)) return e.fieldErrors ?? {};
    throw e;
  }
}

describe("assertValidTransactionDraft", () => {
  const base = { date: "2026-12-01", accountId: "bank" } as const;

  it("chấp nhận chi có dòng tách khớp tổng", () => {
    expect(
      fieldErrors({
        ...base,
        type: "expense",
        amount: 1_000,
        splits: [{ categoryId: "dining", amount: 1_000 }],
      }),
    ).toBeNull();
  });

  it("từ chối dòng tách lệch tổng / thiếu dòng tách / sai loại danh mục", () => {
    expect(
      fieldErrors({
        ...base,
        type: "expense",
        amount: 1_000,
        splits: [{ categoryId: "dining", amount: 900 }],
      }),
    ).toHaveProperty("splits");
    expect(fieldErrors({ ...base, type: "expense", amount: 1_000, splits: [] })).toHaveProperty(
      "splits",
    );
    expect(
      fieldErrors({
        ...base,
        type: "income",
        amount: 1_000,
        splits: [{ categoryId: "dining", amount: 1_000 }],
      }),
    ).toHaveProperty(["splits.0.categoryId"]);
  });

  it("chuyển: tài khoản khác nhau, không dòng tách; phí là danh mục chi", () => {
    expect(
      fieldErrors({ ...base, type: "transfer", amount: 1_000, toAccountId: "bank" }),
    ).toHaveProperty("toAccountId");
    expect(
      fieldErrors({
        ...base,
        type: "transfer",
        amount: 1_000,
        toAccountId: "card",
        fee: { amount: 220, categoryId: "salary" },
      }),
    ).toHaveProperty(["fee.categoryId"]);
    expect(
      fieldErrors({
        ...base,
        type: "transfer",
        amount: 1_000,
        toAccountId: "card",
        fee: { amount: 220, categoryId: "dining" },
      }),
    ).toBeNull();
  });

  it("lưu trữ: chặn với giao dịch mới, cho phép khi đã dùng từ trước", () => {
    const d: TransactionDraft = {
      ...base,
      accountId: "old",
      type: "expense",
      amount: 5,
      splits: [{ categoryId: "gone", amount: 5 }],
    };
    expect(fieldErrors(d)).toMatchObject({
      accountId: expect.any(Array),
      "splits.0.categoryId": expect.any(Array),
    });
    expect(fieldErrors(d, { ...ctx, allowArchivedIds: new Set(["old", "gone"]) })).toBeNull();
  });

  it("ngày trước số dư đầu bị từ chối; điều chỉnh khác 0", () => {
    expect(
      fieldErrors({ ...base, date: "2026-10-01", type: "adjustment", amount: 5 }),
    ).toHaveProperty("date");
    expect(fieldErrors({ ...base, type: "adjustment", amount: 0 })).toHaveProperty("amount");
    expect(fieldErrors({ ...base, type: "adjustment", amount: -5 })).toBeNull();
  });
});

describe("balanceEffects", () => {
  it("D5", () => {
    expect(
      balanceEffects({ type: "transfer", amount: yen(5), accountId: "a", toAccountId: "b" }),
    ).toEqual([
      { accountId: "a", amount: -5 },
      { accountId: "b", amount: 5 },
    ]);
    expect(
      balanceEffects({ type: "refund", amount: yen(5), accountId: "a", toAccountId: null }),
    ).toEqual([{ accountId: "a", amount: 5 }]);
    expect(
      balanceEffects({ type: "adjustment", amount: yen(-5), accountId: "a", toAccountId: null }),
    ).toEqual([{ accountId: "a", amount: -5 }]);
  });
});

describe("spending", () => {
  const t = (
    id: string,
    type: LedgerTransaction["type"],
    date: string,
    amount: number,
    cat = "dining",
  ): LedgerTransaction => ({
    id,
    type,
    date: date as LedgerTransaction["date"],
    amount: yen(amount),
    accountId: "card",
    toAccountId: type === "transfer" ? "bank" : null,
    splits:
      type === "transfer" || type === "adjustment"
        ? []
        : [{ categoryId: cat, amount: yen(amount) }],
  });
  const txs = [
    t("1", "expense", "2026-11-26", 3_000),
    t("2", "expense", "2026-12-20", 5_000),
    t("3", "refund", "2026-12-01", 1_000),
    t("4", "transfer", "2026-12-02", 50_000),
    t("5", "expense", "2026-10-26", 2_000),
    t("6", "expense", "2026-11-20", 7_000),
  ];
  const cur = { start: "2026-11-25", endExclusive: "2026-12-25" } as const;
  const prev = { start: "2026-10-25", endExclusive: "2026-11-25" } as const;

  it("chi − hoàn, bỏ chuyển", () => {
    expect(spendingByCategory(txs, cur).get("dining")).toBe(7_000);
  });

  it("so với kỳ trước cùng số ngày đã trôi qua và cả kỳ", () => {
    expect(elapsedDays(cur, "2026-12-13")).toBe(19);
    const c = compareSpending(txs, cur, prev, "2026-12-13");
    expect(c.previousSameElapsedRange).toEqual({ start: "2026-10-25", endExclusive: "2026-11-13" });
    expect(c.rows[0]).toMatchObject({
      categoryId: "dining",
      current: 7_000,
      previousSameElapsed: 2_000,
      previousFull: 9_000,
    });
  });
});
