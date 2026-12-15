import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ADVISOR_TABLE_NAMES } from "@/db/advisor-schema";
import { IMPORT_TABLE_NAMES } from "@/db/import-schema";
import { LOANS_TABLE_NAMES } from "@/db/loans-schema";
import { PLANNING_TABLE_NAMES } from "@/db/planning-schema";
import { SAVINGS_TABLE_NAMES } from "@/db/savings-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { createTestDb, type TestDb } from "../support/test-db";

let t: TestDb;

beforeAll(async () => {
  t = await createTestDb();
  const { db } = t;
  await db.insert(s.accounts).values([
    {
      id: "bank",
      name: "Ngân hàng chính",
      type: "bank",
      openingDate: "2026-11-01",
      includeInCashflow: true,
    },
    {
      id: "card",
      name: "Thẻ tín dụng",
      type: "credit_card",
      openingDate: "2026-11-01",
      includeInCashflow: false,
    },
  ]);
  await db.insert(s.categories).values([
    { id: "dining", name: "Ăn ngoài", kind: "expense", spendingGroup: "flexible" },
    { id: "shopping", name: "Mua sắm", kind: "expense", spendingGroup: "flexible" },
  ]);
  await db.insert(s.budgetPeriods).values([
    { id: "A", start: "2026-11-25", endExclusive: "2026-12-25", mode: "pay_period" },
    { id: "B", start: "2026-12-25", endExclusive: "2027-01-25", mode: "pay_period" },
  ]);
});

afterAll(() => t?.cleanup());

const rejects = (p: PromiseLike<unknown>) => expect(Promise.resolve(p)).rejects.toThrow();

describe("migration", () => {
  it("creates every MVP table + wave 2/3 tables (bảng auth kiểm ở tests/auth)", async () => {
    const res = await t.db.$client.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' AND name NOT IN ('user','session','account','verification') ORDER BY name",
    );
    const wave23 = new Set<string>([
      ...PLANNING_TABLE_NAMES,
      ...IMPORT_TABLE_NAMES,
      ...SAVINGS_TABLE_NAMES,
      ...ADVISOR_TABLE_NAMES,
      ...LOANS_TABLE_NAMES,
    ]);
    const names = res.rows.map((r) => String(r.name));
    for (const table of wave23) expect(names).toContain(table);
    expect(names.filter((n) => !wave23.has(n))).toEqual([
      "accounts",
      "app_preferences",
      "budget_allocations",
      "budget_movements",
      "budget_periods",
      "categories",
      "currency_changes",
      "goals",
      "insight_reports",
      "ledger_reset_guard",
      "pay_schedule_history",
      "period_review_flags",
      "period_snapshots",
      "planned_items",
      "settings",
      "transaction_splits",
      "transactions",
    ]);
  });

  it("enforces foreign keys", async () => {
    await rejects(
      t.db
        .insert(s.transactions)
        .values({ type: "expense", date: "2026-12-01", amount: 100, accountId: "nope" }),
    );
  });
});

describe("checks", () => {
  it("settings is a singleton with a valid pay day", async () => {
    await t.db.insert(s.settings).values({ id: 1, payDay: 25 });
    await rejects(t.db.insert(s.settings).values({ id: 2 }));
    await rejects(t.db.update(s.settings).set({ payDay: 32 }));
  });

  it("transaction amounts: > 0 except signed non-zero adjustments; enum and date format", async () => {
    await rejects(
      t.db
        .insert(s.transactions)
        .values({ type: "expense", date: "2026-12-01", amount: 0, accountId: "bank" }),
    );
    await rejects(
      t.db
        .insert(s.transactions)
        .values({ type: "expense", date: "2026-12-01", amount: -5, accountId: "bank" }),
    );
    await rejects(
      t.db
        .insert(s.transactions)
        .values({ type: "adjustment", date: "2026-12-01", amount: 0, accountId: "bank" }),
    );
    await rejects(
      t.db.insert(s.transactions).values({
        type: "expense",
        date: "2026-12-01",
        amount: 1_000_000_000_001,
        accountId: "bank",
      }),
    );
    await rejects(
      t.db
        .insert(s.transactions)
        .values({ type: "expense", date: "01/12/2026" as LocalDate, amount: 5, accountId: "bank" }),
    );
    await rejects(
      t.db.$client.execute(
        "INSERT INTO transactions (id, type, date, amount, account_id, created_at, updated_at) VALUES ('g', 'gift', '2026-12-01', 5, 'bank', 0, 0)",
      ),
    );
    await t.db
      .insert(s.transactions)
      .values({ type: "adjustment", date: "2026-12-01", amount: -500, accountId: "bank" });
  });

  it("transfers need a distinct target account; other types must not have one", async () => {
    await rejects(
      t.db
        .insert(s.transactions)
        .values({ type: "transfer", date: "2026-12-01", amount: 5, accountId: "bank" }),
    );
    await rejects(
      t.db.insert(s.transactions).values({
        type: "transfer",
        date: "2026-12-01",
        amount: 5,
        accountId: "bank",
        toAccountId: "bank",
      }),
    );
    await rejects(
      t.db.insert(s.transactions).values({
        type: "expense",
        date: "2026-12-01",
        amount: 5,
        accountId: "bank",
        toAccountId: "card",
      }),
    );
    await t.db.insert(s.transactions).values({
      id: "pay-card",
      type: "transfer",
      date: "2026-12-10",
      amount: 30_000,
      accountId: "bank",
      toAccountId: "card",
      idempotencyKey: "k-transfer",
    });
  });

  it("idempotency keys are unique", async () => {
    await rejects(
      t.db.insert(s.transactions).values({
        type: "transfer",
        date: "2026-12-10",
        amount: 30_000,
        accountId: "bank",
        toAccountId: "card",
        idempotencyKey: "k-transfer",
      }),
    );
  });

  it("only one live fee per transfer, and fees are expenses", async () => {
    await t.db.insert(s.transactions).values({
      id: "fee1",
      type: "expense",
      date: "2026-12-10",
      amount: 220,
      accountId: "bank",
      feeOfTransactionId: "pay-card",
    });
    await rejects(
      t.db.insert(s.transactions).values({
        type: "expense",
        date: "2026-12-10",
        amount: 220,
        accountId: "bank",
        feeOfTransactionId: "pay-card",
      }),
    );
    await rejects(
      t.db.insert(s.transactions).values({
        type: "income",
        date: "2026-12-10",
        amount: 220,
        accountId: "bank",
        feeOfTransactionId: "pay-card",
      }),
    );
  });

  it("categories: expense needs a group, to_goal needs a goal", async () => {
    await rejects(t.db.insert(s.categories).values({ name: "X", kind: "expense" }));
    await rejects(
      t.db.insert(s.categories).values({ name: "X", kind: "income", spendingGroup: "fixed" }),
    );
    await rejects(
      t.db.insert(s.categories).values({
        name: "X",
        kind: "expense",
        spendingGroup: "flexible",
        rolloverPolicy: "to_goal",
      }),
    );
    await t.db.insert(s.categories).values({ name: "Thu nhập", kind: "income" });
  });

  it("budget allocations are unique per (period, category)", async () => {
    await t.db
      .insert(s.budgetAllocations)
      .values({ periodId: "A", categoryId: "dining", amount: 30_000 });
    await rejects(
      t.db.insert(s.budgetAllocations).values({ periodId: "A", categoryId: "dining", amount: 1 }),
    );
    await rejects(
      t.db.insert(s.budgetAllocations).values({ periodId: "B", categoryId: "dining", amount: -1 }),
    );
  });

  it("budget periods are unique by start", async () => {
    await rejects(
      t.db
        .insert(s.budgetPeriods)
        .values({ start: "2026-11-25", endExclusive: "2026-12-20", mode: "pay_period" }),
    );
    await rejects(
      t.db
        .insert(s.budgetPeriods)
        .values({ start: "2027-02-25", endExclusive: "2027-02-25", mode: "pay_period" }),
    );
  });
});

describe("budget movements (D6)", () => {
  it("advance needs two different periods and is unique by idempotency key", async () => {
    const advance = {
      id: "adv",
      kind: "advance" as const,
      fromPeriodId: "B",
      fromCategoryId: "dining",
      toPeriodId: "A",
      toCategoryId: "dining",
      amount: 4_000,
      reason: "Ứng kỳ sau",
      idempotencyKey: "k-advance",
    };
    await t.db.insert(s.budgetMovements).values(advance);
    await rejects(t.db.insert(s.budgetMovements).values({ ...advance, id: "adv2" }));
    await rejects(
      t.db
        .insert(s.budgetMovements)
        .values({ ...advance, id: "adv3", idempotencyKey: "k3", fromPeriodId: "A" }),
    );
  });

  it("transfer stays within one period between different categories", async () => {
    await t.db.insert(s.budgetMovements).values({
      kind: "transfer",
      fromPeriodId: "A",
      fromCategoryId: "shopping",
      toPeriodId: "A",
      toCategoryId: "dining",
      amount: 2_000,
      idempotencyKey: "k-transfer-budget",
    });
    await rejects(
      t.db.insert(s.budgetMovements).values({
        kind: "transfer",
        fromPeriodId: "A",
        fromCategoryId: "dining",
        toPeriodId: "A",
        toCategoryId: "dining",
        amount: 1,
        idempotencyKey: "k-x1",
      }),
    );
    await rejects(
      t.db.insert(s.budgetMovements).values({
        kind: "transfer",
        fromPeriodId: "A",
        fromCategoryId: "dining",
        toPeriodId: "B",
        toCategoryId: "shopping",
        amount: 1,
        idempotencyKey: "k-x2",
      }),
    );
  });

  it("adjustment has exactly one side; amount must be > 0", async () => {
    await t.db.insert(s.budgetMovements).values({
      kind: "adjustment",
      toPeriodId: "A",
      toCategoryId: "dining",
      amount: 500,
      idempotencyKey: "k-adj",
    });
    await rejects(
      t.db.insert(s.budgetMovements).values({
        kind: "adjustment",
        fromPeriodId: "A",
        toPeriodId: "A",
        amount: 500,
        idempotencyKey: "k-adj2",
      }),
    );
    await rejects(
      t.db
        .insert(s.budgetMovements)
        .values({ kind: "adjustment", toPeriodId: "A", amount: 0, idempotencyKey: "k-adj3" }),
    );
  });

  it("rollover is unique per (from period, from category), including Unassigned", async () => {
    const base = { kind: "rollover" as const, fromPeriodId: "A", toPeriodId: "B", amount: 100 };
    await t.db.insert(s.budgetMovements).values({
      ...base,
      fromCategoryId: "shopping",
      toCategoryId: "shopping",
      idempotencyKey: "r1",
    });
    await rejects(
      t.db.insert(s.budgetMovements).values({
        ...base,
        fromCategoryId: "shopping",
        toCategoryId: "shopping",
        idempotencyKey: "r2",
      }),
    );
    await t.db.insert(s.budgetMovements).values({ ...base, idempotencyKey: "r3" });
    await rejects(t.db.insert(s.budgetMovements).values({ ...base, idempotencyKey: "r4" }));
  });

  it("a movement can be reversed only once", async () => {
    const reversal = {
      kind: "reversal" as const,
      fromPeriodId: "B",
      fromCategoryId: "dining",
      toPeriodId: "A",
      toCategoryId: "dining",
      amount: 4_000,
      reversesMovementId: "adv",
    };
    await t.db.insert(s.budgetMovements).values({ ...reversal, idempotencyKey: "rev1" });
    await rejects(t.db.insert(s.budgetMovements).values({ ...reversal, idempotencyKey: "rev2" }));
    await rejects(
      t.db
        .insert(s.budgetMovements)
        .values({ ...reversal, reversesMovementId: null, idempotencyKey: "rev3" }),
    );
  });
});

describe("planned items and snapshots", () => {
  it("matched status requires a unique matched transaction", async () => {
    const item = {
      date: "2026-12-10" as const,
      direction: "out" as const,
      amount: 30_000,
      accountId: "bank",
      label: "Trả thẻ",
    };
    await rejects(t.db.insert(s.plannedItems).values({ ...item, status: "matched" }));
    await t.db
      .insert(s.plannedItems)
      .values({ ...item, status: "matched", matchedTransactionId: "pay-card" });
    await rejects(
      t.db
        .insert(s.plannedItems)
        .values({ ...item, status: "matched", matchedTransactionId: "pay-card" }),
    );
    await rejects(t.db.insert(s.plannedItems).values({ ...item, confirmed: true }));
  });

  it("snapshots keep the D6 identities and are unique per category (NULL = Unassigned)", async () => {
    const row = {
      periodId: "A",
      categoryId: "dining",
      base: 30_000,
      adjustments: 0,
      transferIn: 2_000,
      transferOut: 0,
      advanceIn: 4_000,
      advanceOut: 0,
      rolloverIn: 0,
      rolloverOut: 0,
      adjustedLimit: 36_000,
      spent: 36_000,
      remaining: 0,
    };
    await t.db.insert(s.periodSnapshots).values(row);
    await rejects(t.db.insert(s.periodSnapshots).values(row));
    await rejects(
      t.db.insert(s.periodSnapshots).values({ ...row, categoryId: "shopping", adjustedLimit: 1 }),
    );
    await t.db.insert(s.periodSnapshots).values({ ...row, categoryId: null });
    await rejects(t.db.insert(s.periodSnapshots).values({ ...row, categoryId: null }));
  });
});

describe("NULL-safe checks", () => {
  it("a budget transfer without a target period is rejected", async () => {
    await rejects(
      t.db.insert(s.budgetMovements).values({
        kind: "transfer",
        fromPeriodId: "A",
        fromCategoryId: "dining",
        amount: 1,
        idempotencyKey: "k-null-transfer",
      }),
    );
  });
});

describe("categories.default_limit (D6a)", () => {
  it("is optional, non-negative and only for expense categories", async () => {
    await t.db
      .insert(s.categories)
      .values({ name: "Cà phê", kind: "expense", spendingGroup: "flexible", defaultLimit: 5_000 });
    await t.db
      .insert(s.categories)
      .values({ name: "Quà", kind: "expense", spendingGroup: "one_off", defaultLimit: null });
    await rejects(
      t.db
        .insert(s.categories)
        .values({ name: "X", kind: "expense", spendingGroup: "flexible", defaultLimit: -1 }),
    );
    await rejects(
      t.db.insert(s.categories).values({ name: "Lương phụ", kind: "income", defaultLimit: 1 }),
    );
  });
});
