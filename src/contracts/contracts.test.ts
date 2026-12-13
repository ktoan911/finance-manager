import { describe, expect, it } from "vitest";
import {
  advanceBudgetInputSchema,
  completeOnboardingInputSchema,
  createCategoryInputSchema,
  createPlannedItemInputSchema,
  createTransactionInputSchema,
  createTransferInputSchema,
  err,
  ok,
  positiveYenSchema,
  resolveTimeFilter,
  shiftTimeFilter,
  timeFilterFromSearchParams,
  timeFilterToSearchParams,
  transactionQueryFromSearchParams,
  transactionQueryToSearchParams,
  transferBudgetInputSchema,
  updateSettingsInputSchema,
  zodFieldErrors,
  type TimeFilter,
} from "./index";

const KEY = "3f1c2a4e-8b7d-4c6e-9a1b-2d3e4f5a6b7c";

describe("Result helpers", () => {
  it("ok() omits empty warnings; err() carries field errors", () => {
    expect(ok({ id: "x" })).toEqual({ ok: true, data: { id: "x" } });
    expect(ok(1, { warnings: [], replayed: true })).toEqual({ ok: true, data: 1, replayed: true });
    expect(err("VALIDATION", "Sai", { amount: ["Số tiền phải lớn hơn 0"] })).toEqual({
      ok: false,
      error: {
        code: "VALIDATION",
        message: "Sai",
        fieldErrors: { amount: ["Số tiền phải lớn hơn 0"] },
      },
    });
  });
});

describe("money schemas", () => {
  it("coerce typed strings via parseYenInput", () => {
    expect(positiveYenSchema.parse("¥36.000")).toBe(36_000);
    expect(positiveYenSchema.parse("３６０００")).toBe(36_000);
    expect(positiveYenSchema.safeParse(0).success).toBe(false);
    expect(positiveYenSchema.safeParse(1.5).success).toBe(false);
    expect(positiveYenSchema.safeParse("-4000").success).toBe(false);
  });
});

describe("transaction inputs (D5)", () => {
  const base = {
    moneyEpoch: 0,
    type: "expense" as const,
    idempotencyKey: KEY,
    date: "2026-12-10",
    accountId: "acc_card",
    amount: 8_000,
    splits: [{ categoryId: "cat_dining", amount: 8_000 }],
  };

  it("accepts a balanced expense", () => {
    const parsed = createTransactionInputSchema.parse({
      ...base,
      merchant: "Quán cơm A",
      note: "",
    });
    expect(parsed.type).toBe("expense");
    if (parsed.type !== "adjustment") expect(parsed.note).toBeNull();
  });

  it("rejects splits that do not sum to the amount", () => {
    const r = createTransactionInputSchema.safeParse({
      ...base,
      splits: [{ categoryId: "cat_dining", amount: 5_000 }],
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(zodFieldErrors(r.error).splits?.[0]).toMatch(/Tổng/);
  });

  it("requires a UUID idempotency key and a real date", () => {
    expect(createTransactionInputSchema.safeParse({ ...base, idempotencyKey: "abc" }).success).toBe(
      false,
    );
    expect(createTransactionInputSchema.safeParse({ ...base, date: "2027-02-29" }).success).toBe(
      false,
    );
  });

  it("adjustments are signed and non-zero, without splits", () => {
    const adj = {
      moneyEpoch: 0,
      type: "adjustment",
      idempotencyKey: KEY,
      date: "2026-12-10",
      accountId: "acc_cash",
    };
    expect(createTransactionInputSchema.safeParse({ ...adj, amount: -500 }).success).toBe(true);
    expect(createTransactionInputSchema.safeParse({ ...adj, amount: 0 }).success).toBe(false);
  });

  it("transfers need distinct accounts and accept an optional fee", () => {
    const t = {
      moneyEpoch: 0,
      idempotencyKey: KEY,
      date: "2026-12-10",
      fromAccountId: "acc_bank",
      toAccountId: "acc_pasmo",
      amount: 5_000,
    };
    expect(createTransferInputSchema.safeParse(t).success).toBe(true);
    expect(
      createTransferInputSchema.safeParse({ ...t, fee: { amount: 220, categoryId: "cat_fees" } })
        .success,
    ).toBe(true);
    expect(createTransferInputSchema.safeParse({ ...t, toAccountId: "acc_bank" }).success).toBe(
      false,
    );
  });
});

describe("other inputs", () => {
  it("onboarding needs an expense category with a group", () => {
    const input = {
      moneyEpoch: 0,
      payDay: 25,
      accounts: [
        {
          name: "Ngân hàng chính",
          type: "bank",
          openingBalance: 420_000,
          openingDate: "2026-11-01",
        },
      ],
      categories: [
        { name: "Ăn ngoài", kind: "expense", spendingGroup: "flexible", defaultLimit: 30_000 },
      ],
    };
    const parsed = completeOnboardingInputSchema.parse(input);
    expect(parsed.budgetMode).toBe("pay_period");
    expect(parsed.reserveAmount).toBe(0);
    expect(
      completeOnboardingInputSchema.safeParse({
        ...input,
        categories: [{ name: "Thu nhập", kind: "income" }],
      }).success,
    ).toBe(false);
  });

  it("settings update must change something", () => {
    expect(updateSettingsInputSchema.safeParse({ moneyEpoch: 0 }).success).toBe(false);
    expect(updateSettingsInputSchema.safeParse({ payDay: "31" }).success).toBe(false);
    expect(updateSettingsInputSchema.parse({ moneyEpoch: 0, payDay: "31" }).payDay).toBe(31);
  });

  it("category to_goal requires a goal", () => {
    expect(
      createCategoryInputSchema.safeParse({
        moneyEpoch: 0,
        name: "Du lịch",
        kind: "expense",
        spendingGroup: "flexible",
        rolloverPolicy: "to_goal",
      }).success,
    ).toBe(false);
  });

  it("planned outflows cannot be 'confirmed'", () => {
    const p = {
      moneyEpoch: 0,
      idempotencyKey: KEY,
      date: "2026-12-20",
      direction: "out",
      amount: 6_800,
      accountId: "acc_bank",
      label: "Tiền điện",
    };
    expect(createPlannedItemInputSchema.safeParse(p).success).toBe(true);
    expect(createPlannedItemInputSchema.safeParse({ ...p, confirmed: true }).success).toBe(false);
  });

  it("advance must come from a later period; transfer needs distinct categories", () => {
    const adv = {
      moneyEpoch: 0,
      idempotencyKey: KEY,
      toPeriodStart: "2026-11-25",
      toCategoryId: "cat_dining",
      fromPeriodStart: "2026-12-25",
      fromCategoryId: "cat_dining",
      amount: 4_000,
    };
    expect(advanceBudgetInputSchema.parse(adv).dryRun).toBe(false);
    expect(
      advanceBudgetInputSchema.safeParse({ ...adv, fromPeriodStart: "2026-11-25" }).success,
    ).toBe(false);
    expect(
      transferBudgetInputSchema.safeParse({
        moneyEpoch: 0,
        idempotencyKey: KEY,
        periodStart: "2026-11-25",
        fromCategoryId: null,
        toCategoryId: null,
        amount: 1,
      }).success,
    ).toBe(false);
  });
});

describe("TimeFilter", () => {
  const ctx = { payDay: 25 };
  const fallback: TimeFilter = { kind: "payPeriod", anchor: "2026-12-13" };

  it("resolves and shifts pay periods", () => {
    expect(resolveTimeFilter(fallback, ctx)).toEqual({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
    });
    expect(shiftTimeFilter(fallback, 1, ctx)).toEqual({ kind: "payPeriod", anchor: "2026-12-25" });
    const custom: TimeFilter = { kind: "custom", start: "2026-12-01", endExclusive: "2026-12-08" };
    expect(shiftTimeFilter(custom, -1, ctx)).toEqual({
      kind: "custom",
      start: "2026-11-24",
      endExclusive: "2026-12-01",
    });
  });

  it("round-trips through URL params (custom 'to' is inclusive)", () => {
    const custom: TimeFilter = { kind: "custom", start: "2026-11-25", endExclusive: "2026-12-25" };
    const params = timeFilterToSearchParams(custom);
    expect(params.toString()).toBe("range=custom&from=2026-11-25&to=2026-12-24");
    expect(timeFilterFromSearchParams(params, fallback)).toEqual(custom);
    const month = timeFilterToSearchParams({ kind: "month", anchor: "2026-12-01" });
    expect(timeFilterFromSearchParams(month, fallback)).toEqual({
      kind: "month",
      anchor: "2026-12-01",
    });
  });

  it("falls back on invalid params and accepts Next's searchParams object", () => {
    expect(timeFilterFromSearchParams(new URLSearchParams("range=decade"), fallback)).toEqual(
      fallback,
    );
    expect(
      timeFilterFromSearchParams(
        { range: "custom", from: "2026-12-10", to: "2026-12-01" },
        fallback,
      ),
    ).toEqual(fallback);
    expect(timeFilterFromSearchParams({ range: ["year"], anchor: "nope" }, fallback)).toEqual({
      kind: "year",
      anchor: "2026-12-13",
    });
  });

  it("transaction list query round-trips and drops only the invalid fields", () => {
    const params = transactionQueryToSearchParams({
      time: { kind: "month", anchor: "2026-12-01" },
      accountId: "acc_bank",
      categoryId: "cat_dining",
      type: "expense",
      q: "Quán",
      page: 2,
    });
    expect(params.toString()).toBe(
      "range=month&anchor=2026-12-01&account=acc_bank&category=cat_dining&type=expense&q=Qu%C3%A1n&page=2",
    );
    expect(transactionQueryFromSearchParams(params, fallback)).toEqual({
      time: { kind: "month", anchor: "2026-12-01" },
      accountId: "acc_bank",
      categoryId: "cat_dining",
      type: "expense",
      q: "Quán",
      page: 2,
      pageSize: 50,
    });
    const messy = transactionQueryFromSearchParams(
      { account: "acc_bank", page: "-3", type: "gift" },
      fallback,
    );
    expect(messy).toEqual({ time: fallback, accountId: "acc_bank", page: 1, pageSize: 50 });
  });
});
