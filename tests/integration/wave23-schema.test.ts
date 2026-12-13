import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as imp from "@/db/import-schema";
import * as plan from "@/db/planning-schema";
import * as s from "@/db/schema";
import {
  createWave23TestDb,
  wave23CreateStatements,
  type Wave23TestDb,
} from "../support/wave23-db";

let t: Wave23TestDb;
const rejects = (p: PromiseLike<unknown>) => expect(Promise.resolve(p)).rejects.toThrow();
const SHA = "a".repeat(64);

beforeAll(async () => {
  t = await createWave23TestDb();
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
    { id: "utilities", name: "Tiện ích", kind: "expense", spendingGroup: "fixed" },
    { id: "income", name: "Thu nhập", kind: "income" },
  ]);
  await db.insert(s.goals).values({ id: "travel", name: "Quỹ du lịch", targetAmount: 200_000 });
  await db.insert(s.budgetPeriods).values({
    id: "A",
    start: "2026-11-25",
    endExclusive: "2026-12-25",
    mode: "pay_period",
  });
  await db.insert(s.transactions).values([
    { id: "meal", type: "expense", date: "2026-12-01", amount: 6_000, accountId: "card" },
    {
      id: "pay",
      type: "transfer",
      date: "2026-12-10",
      amount: 30_000,
      accountId: "bank",
      toAccountId: "card",
    },
    { id: "back", type: "income", date: "2026-12-05", amount: 2_000, accountId: "bank" },
    { id: "ref", type: "refund", date: "2026-12-06", amount: 1_000, accountId: "card" },
  ]);
  await db
    .insert(s.transactionSplits)
    .values([{ id: "meal_1", transactionId: "meal", categoryId: "dining", amount: 6_000 }]);
  await db.insert(s.plannedItems).values([
    {
      id: "p1",
      date: "2026-12-27",
      direction: "out",
      amount: 6_800,
      accountId: "bank",
      label: "Tiền điện",
    },
    {
      id: "p2",
      date: "2027-01-27",
      direction: "out",
      amount: 6_800,
      accountId: "bank",
      label: "Tiền điện",
    },
  ]);
});

afterAll(() => t?.cleanup());

describe("schema Đợt 2/3 dựng được từ TypeScript", () => {
  it("creates all wave 2/3 tables next to wave 1 + auth", async () => {
    const res = await t.exec("SELECT name FROM sqlite_master WHERE type = 'table'");
    const names = (res as { rows: { name: string }[] }).rows.map((r) => r.name);
    for (const table of [...plan.PLANNING_TABLE_NAMES, ...imp.IMPORT_TABLE_NAMES]) {
      expect(names).toContain(table);
    }
    expect(names).toContain("transactions");
    expect(names).toContain("user");
  });

  it("generates deterministic SQL (no ordering surprises for the coordinator)", async () => {
    expect(await wave23CreateStatements()).toEqual(await wave23CreateStatements());
  });
});

describe("recurring rules", () => {
  const rule = {
    kind: "bill" as const,
    direction: "out" as const,
    name: "Tiền điện",
    amount: 6_800,
    accountId: "bank",
    categoryId: "utilities",
    frequency: "monthly" as const,
    dayOfMonth: 31,
    startDate: "2026-12-01" as const,
  };

  it("accepts a monthly rule on day 31 and rejects inconsistent shapes", async () => {
    await t.db.insert(plan.recurringRules).values({ ...rule, id: "r1" });
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, dayOfMonth: null }));
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, weekday: 1 }));
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, frequency: "payday" }));
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, direction: "in" }));
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, autoConfirm: true }));
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, dayOfMonth: 32 }));
    await rejects(t.db.insert(plan.recurringRules).values({ ...rule, endDate: "2026-11-30" }));
    await t.db.insert(plan.recurringRules).values({
      ...rule,
      id: "salary",
      kind: "salary",
      direction: "in",
      frequency: "payday",
      dayOfMonth: null,
      autoConfirm: true,
      categoryId: "income",
    });
  });

  it("SEC-3: rejects non-integer amounts; SEC-5: rejects impossible dates", async () => {
    const insert = (amount: string, start: string) =>
      t.exec(
        `INSERT INTO recurring_rules (id, kind, direction, name, amount, account_id, frequency, "interval", day_of_month, start_date, auto_confirm, created_at, updated_at)
         VALUES (?, 'bill', 'out', 'x', ${amount}, 'bank', 'monthly', 1, 5, ?, 0, 0, 0)`,
        [`raw-${amount}-${start}`, start],
      );
    await rejects(insert("1.5", "2026-12-01"));
    await rejects(insert("'100abc'", "2026-12-01"));
    await rejects(insert("100", "2026-02-30"));
    await rejects(insert("100", "2026-19-39"));
    await insert("100", "2028-02-29");
  });

  it("occurrences are unique per (rule, original date) and per planned item", async () => {
    await t.db.insert(plan.recurringOccurrences).values({
      ruleId: "r1",
      occurrenceDate: "2026-12-31",
      occurrenceKey: "r1:2026-12-31",
      plannedItemId: "p1",
    });
    await rejects(
      t.db.insert(plan.recurringOccurrences).values({
        ruleId: "r1",
        occurrenceDate: "2026-12-31",
        occurrenceKey: "r1:2026-12-31",
        plannedItemId: "p2",
      }),
    );
    await rejects(
      t.db.insert(plan.recurringOccurrences).values({
        ruleId: "r1",
        occurrenceDate: "2027-01-31",
        occurrenceKey: "r1:2027-01-31",
        plannedItemId: "p1",
      }),
    );
    await rejects(
      t.db.insert(plan.recurringOccurrences).values({
        ruleId: "r1",
        occurrenceDate: "2027-01-31",
        occurrenceKey: "wrong-key",
        plannedItemId: "p2",
      }),
    );
  });

  it("exceptions: one per occurrence; skip carries no override values", async () => {
    await t.db
      .insert(plan.recurrenceExceptions)
      .values({ ruleId: "r1", occurrenceDate: "2027-01-31", action: "skip" });
    await rejects(
      t.db.insert(plan.recurrenceExceptions).values({
        ruleId: "r1",
        occurrenceDate: "2027-01-31",
        action: "modify",
        overrideAmount: 7_000,
      }),
    );
    await rejects(
      t.db.insert(plan.recurrenceExceptions).values({
        ruleId: "r1",
        occurrenceDate: "2027-02-28",
        action: "skip",
        overrideAmount: 7_000,
      }),
    );
    await t.db.insert(plan.recurrenceExceptions).values({
      ruleId: "r1",
      occurrenceDate: "2027-02-28",
      action: "modify",
      overrideDate: "2027-03-01",
      overrideAmount: 7_200,
    });
  });
});

describe("card schedules and statements (D13.1, D13.3)", () => {
  it("schedules are effective-dated and validate days", async () => {
    const schedule = {
      cardAccountId: "card",
      closingDay: 15,
      paymentDay: 10,
      paymentMonth: "next_month" as const,
      paymentAccountId: "bank",
      effectiveFrom: "2026-11-01" as const,
    };
    await t.db.insert(plan.cardSchedules).values({ ...schedule, id: "sch1" });
    await rejects(t.db.insert(plan.cardSchedules).values(schedule));
    await rejects(
      t.db
        .insert(plan.cardSchedules)
        .values({ ...schedule, effectiveFrom: "2027-01-01", paymentMonth: "same_month" }),
    );
    await rejects(
      t.db.insert(plan.cardSchedules).values({
        ...schedule,
        effectiveFrom: "2027-01-01",
        paymentMonth: "same_month",
        closingDay: 28,
        paymentDay: 31,
      }),
    );
    await rejects(
      t.db
        .insert(plan.cardSchedules)
        .values({ ...schedule, effectiveFrom: "2027-01-01", paymentAccountId: "card" }),
    );
  });

  it("a statement is [start, close+1) and unique per (card, close date)", async () => {
    const statement = {
      cardAccountId: "card",
      scheduleId: "sch1",
      start: "2026-11-16" as const,
      endExclusive: "2026-12-16" as const,
      statementCloseDate: "2026-12-15" as const,
      paymentDueDate: "2027-01-10" as const,
      plannedItemId: "p2",
    };
    await t.db.insert(plan.cardStatements).values({ ...statement, id: "st1" });
    await rejects(t.db.insert(plan.cardStatements).values({ ...statement, plannedItemId: null }));
    await rejects(
      t.db
        .insert(plan.cardStatements)
        .values({ ...statement, statementCloseDate: "2026-12-14", plannedItemId: null }),
    );
    await rejects(
      t.db.insert(plan.cardStatements).values({
        ...statement,
        start: "2026-12-16",
        endExclusive: "2027-01-16",
        statementCloseDate: "2027-01-15",
        paymentDueDate: "2027-01-15",
        plannedItemId: null,
      }),
    );
    await rejects(
      t.db.insert(plan.cardStatements).values({
        ...statement,
        start: "2026-12-16",
        endExclusive: "2027-01-16",
        statementCloseDate: "2027-01-15",
        paymentDueDate: "2027-02-10",
        plannedItemId: null,
        status: "closed",
      }),
    );
  });

  it("manual payment allocations: positive, one row per (payment, statement|opening)", async () => {
    await t.db
      .insert(plan.cardPaymentAllocations)
      .values({ paymentTransactionId: "pay", statementId: "st1", amount: 6_000 });
    await rejects(
      t.db
        .insert(plan.cardPaymentAllocations)
        .values({ paymentTransactionId: "pay", statementId: "st1", amount: 1 }),
    );
    await rejects(
      t.exec(
        "INSERT INTO card_payment_allocations (id, payment_transaction_id, statement_id, amount, created_at, updated_at) VALUES ('x', 'pay', 'st1', 0.5, 0, 0)",
      ),
    );
    await t.db
      .insert(plan.cardPaymentAllocations)
      .values({ paymentTransactionId: "pay", amount: 2_000 });
    await rejects(
      t.db.insert(plan.cardPaymentAllocations).values({ paymentTransactionId: "pay", amount: 1 }),
    );
  });
});

describe("budget methods, template applications, kakeibo", () => {
  it("one config per method with a JSON object", async () => {
    await t.db
      .insert(plan.budgetMethodConfigs)
      .values({ method: "fifty_thirty_twenty", enabled: true, params: '{"version":1}' });
    await rejects(
      t.db.insert(plan.budgetMethodConfigs).values({ method: "fifty_thirty_twenty", params: "{}" }),
    );
    await rejects(
      t.db.insert(plan.budgetMethodConfigs).values({ method: "kakeibo", params: "[1,2]" }),
    );
    await rejects(
      t.db.insert(plan.budgetMethodConfigs).values({ method: "kakeibo", params: "{oops" }),
    );
  });

  it("applications are idempotent and touch each category/goal once", async () => {
    const app = {
      id: "app1",
      periodId: "A",
      idempotencyKey: "k-apply-1",
      methods: '["fifty_thirty_twenty","sinking_fund"]',
      incomeBasisSource: "planned" as const,
      incomeBasisAmount: 280_000,
      unassignedBefore: 86_000,
      unassignedAfter: 10_000,
      previewHash: SHA,
      appliedAt: 1,
    };
    await t.db.insert(plan.budgetTemplateApplications).values(app);
    await rejects(t.db.insert(plan.budgetTemplateApplications).values({ ...app, id: "app2" }));
    await rejects(
      t.db
        .insert(plan.budgetTemplateApplications)
        .values({ ...app, id: "app3", idempotencyKey: "k3", methods: "[]" }),
    );
    const item = {
      applicationId: "app1",
      target: "base_limit" as const,
      categoryId: "dining",
      sourceMethod: "fifty_thirty_twenty" as const,
      beforeAmount: 30_000,
      afterAmount: 28_000,
    };
    await t.db.insert(plan.budgetTemplateApplicationItems).values(item);
    await rejects(
      t.db
        .insert(plan.budgetTemplateApplicationItems)
        .values({ ...item, sourceMethod: "envelope" }),
    );
    await rejects(
      t.db
        .insert(plan.budgetTemplateApplicationItems)
        .values({ ...item, categoryId: "utilities", goalId: "travel" }),
    );
    await t.db.insert(plan.budgetTemplateApplicationItems).values({
      applicationId: "app1",
      target: "goal_hold",
      goalId: "travel",
      sourceMethod: "sinking_fund",
      beforeAmount: 0,
      afterAmount: 20_000,
    });
  });

  it("one kakeibo reflection per period", async () => {
    await t.db
      .insert(plan.periodReflections)
      .values({ periodId: "A", answers: '{"how_much_spent":"Nhiều hơn dự kiến"}' });
    await rejects(t.db.insert(plan.periodReflections).values({ periodId: "A" }));
  });

  it("goal spendings link a transaction to a goal once", async () => {
    await t.db
      .insert(plan.goalSpendings)
      .values({ goalId: "travel", transactionId: "meal", amount: 5_000 });
    await rejects(
      t.db
        .insert(plan.goalSpendings)
        .values({ goalId: "travel", transactionId: "meal", amount: 1 }),
    );
  });

  it("match events log valid actions", async () => {
    await t.db
      .insert(plan.plannedMatchEvents)
      .values({ plannedItemId: "p1", transactionId: "pay", action: "match" });
    await rejects(
      t.exec(
        "INSERT INTO planned_match_events (id, planned_item_id, action, created_at) VALUES ('e', 'p1', 'merge', 0)",
      ),
    );
  });
});

describe("CSV import (D13.5)", () => {
  it("profiles, batches and rows enforce idempotency and row shapes", async () => {
    await t.db.insert(imp.importProfiles).values({
      id: "prof",
      accountId: "bank",
      name: "Sao kê ngân hàng",
      mapping: '{"version":1}',
    });
    await rejects(
      t.db
        .insert(imp.importProfiles)
        .values({ accountId: "bank", name: "Sao kê ngân hàng", mapping: "{}" }),
    );
    const batch = {
      id: "b1",
      accountId: "bank",
      profileId: "prof",
      idempotencyKey: "k-import",
      fileName: "statement.csv",
      fileSha256: SHA,
      fileSize: 100,
      encoding: "shift_jis" as const,
      delimiter: "," as const,
      mapping: '{"version":1}',
    };
    await t.db.insert(imp.importBatches).values(batch);
    await rejects(
      t.exec(
        "INSERT INTO import_batches (id, account_id, idempotency_key, file_name, file_sha256, file_size, encoding, delimiter, mapping, status, row_count, imported_count, skipped_count, error_count, duplicate_count, created_at) VALUES ('bx', 'bank', 'kx', 'f.csv', ?, 1, 'latin1', ',', '{}', 'draft', 0, 0, 0, 0, 0, 0)",
        [SHA],
      ),
    );
    await rejects(t.db.insert(imp.importBatches).values({ ...batch, id: "b2" }));
    await rejects(
      t.db
        .insert(imp.importBatches)
        .values({ ...batch, id: "b3", idempotencyKey: "k3", fileSha256: "XYZ" }),
    );
    await rejects(
      t.db
        .insert(imp.importBatches)
        .values({ ...batch, id: "b4", idempotencyKey: "k4", status: "committed" }),
    );

    const row = {
      batchId: "b1",
      line: 2,
      raw: '["2026/12/01","-6000","Quán cơm A"]',
      date: "2026-12-01" as const,
      signedAmount: -6_000,
      status: "new" as const,
    };
    await t.db.insert(imp.importRows).values(row);
    await rejects(t.db.insert(imp.importRows).values(row));
    await rejects(t.db.insert(imp.importRows).values({ ...row, line: 3, status: "error" }));
    await t.db.insert(imp.importRows).values({
      ...row,
      line: 3,
      status: "error",
      date: null,
      signedAmount: null,
      errors: '[{"column":"date","code":"invalid_date","message":"Ngày không hợp lệ"}]',
    });
    await rejects(t.db.insert(imp.importRows).values({ ...row, line: 4, signedAmount: 0 }));
    await rejects(t.db.insert(imp.importRows).values({ ...row, line: 5, decision: "keep_both" }));
    await t.db.insert(imp.importRows).values({
      ...row,
      line: 6,
      status: "possible_duplicate",
      decision: "keep_both",
      transactionId: "meal",
    });
    await rejects(t.db.insert(imp.importRows).values({ ...row, line: 7, transactionId: "meal" }));
  });
});

describe("rules, thresholds, sharing, refunds, reconciliation, restore", () => {
  it("category rules: regex patterns are length-limited", async () => {
    const r = {
      name: "Quán cơm",
      matchType: "contains" as const,
      pattern: "quán cơm",
      categoryId: "dining",
      priority: 1,
    };
    await t.db.insert(imp.categoryRules).values(r);
    await rejects(
      t.db.insert(imp.categoryRules).values({ ...r, matchType: "regex", pattern: "a".repeat(81) }),
    );
    await rejects(t.db.insert(imp.categoryRules).values({ ...r, pattern: "   " }));
  });

  it("alert thresholds: scope/category consistency and value ranges", async () => {
    await t.db.insert(imp.alertThresholds).values({
      id: "th1",
      scope: "category",
      categoryId: "dining",
      thresholdType: "percent",
      value: 80,
    });
    await rejects(
      t.db
        .insert(imp.alertThresholds)
        .values({ scope: "category", categoryId: "dining", thresholdType: "percent", value: 80 }),
    );
    await rejects(
      t.db
        .insert(imp.alertThresholds)
        .values({ scope: "total", categoryId: "dining", thresholdType: "percent", value: 90 }),
    );
    await rejects(
      t.db
        .insert(imp.alertThresholds)
        .values({ scope: "total", thresholdType: "percent", value: 5_000 }),
    );
    await t.db
      .insert(imp.alertThresholds)
      .values({ scope: "total", thresholdType: "amount", value: 150_000 });
    await t.db.insert(imp.alertEvents).values({
      thresholdId: "th1",
      periodId: "A",
      level: "reached",
      spentAtTrigger: 24_000,
      limitAtTrigger: 30_000,
      firstReachedAt: 1,
    });
    await rejects(
      t.db.insert(imp.alertEvents).values({
        thresholdId: "th1",
        periodId: "A",
        level: "exceeded",
        spentAtTrigger: 31_000,
        firstReachedAt: 2,
      }),
    );
  });

  it("cost shares: one per split line, participants unique, reimbursements linked", async () => {
    await t.db.insert(imp.people).values([
      { id: "an", name: "An" },
      { id: "binh", name: "Bình" },
    ]);
    await t.db.insert(imp.costShares).values({
      id: "cs1",
      kind: "split",
      transactionId: "meal",
      splitId: "meal_1",
      totalAmount: 6_000,
      myShare: 3_000,
    });
    await rejects(
      t.db.insert(imp.costShares).values({
        kind: "split",
        transactionId: "meal",
        splitId: "meal_1",
        totalAmount: 6_000,
        myShare: 3_000,
      }),
    );
    await t.db.insert(imp.costShareParticipants).values([
      { id: "cp1", costShareId: "cs1", personId: "an", amount: 1_500 },
      { id: "cp2", costShareId: "cs1", personId: "binh", amount: 1_500, sortOrder: 1 },
    ]);
    await rejects(
      t.db
        .insert(imp.costShareParticipants)
        .values({ costShareId: "cs1", personId: "an", amount: 1 }),
    );
    await t.db
      .insert(imp.reimbursementLinks)
      .values({ incomeTransactionId: "back", participantId: "cp1", amount: 1_500 });
    await rejects(
      t.db
        .insert(imp.reimbursementLinks)
        .values({ incomeTransactionId: "back", participantId: "cp1", amount: 500 }),
    );
  });

  it("refund links: partial refunds per original line", async () => {
    await t.db.insert(imp.refundLinks).values({
      refundTransactionId: "ref",
      originalTransactionId: "meal",
      originalSplitId: "meal_1",
      amount: 1_000,
    });
    await rejects(
      t.db.insert(imp.refundLinks).values({
        refundTransactionId: "ref",
        originalTransactionId: "meal",
        originalSplitId: "meal_1",
        amount: 1,
      }),
    );
    await rejects(
      t.db
        .insert(imp.refundLinks)
        .values({ refundTransactionId: "ref", originalTransactionId: "ref", amount: 1 }),
    );
  });

  it("reconciliation: difference = book − statement; reconciled only when zero", async () => {
    const rec = {
      accountId: "bank",
      start: "2026-12-01" as const,
      endExclusive: "2027-01-01" as const,
      statementBalance: 100_000,
      bookBalance: 100_000,
      difference: 0,
      status: "reconciled" as const,
      source: "manual" as const,
      bookFingerprint: SHA,
    };
    await t.db.insert(imp.reconciliations).values(rec);
    await rejects(t.db.insert(imp.reconciliations).values({ ...rec, bookBalance: 99_000 }));
    await rejects(
      t.db.insert(imp.reconciliations).values({ ...rec, bookBalance: 99_000, difference: -1_000 }),
    );
    await t.db
      .insert(imp.reconciliations)
      .values({ ...rec, bookBalance: 99_000, difference: -1_000, status: "needs_review" });
    await rejects(t.db.insert(imp.reconciliations).values({ ...rec, source: "import" }));
  });

  it("restore runs: idempotent and refuse newer file versions", async () => {
    const run = {
      idempotencyKey: "k-restore",
      fileSha256: SHA,
      fileSchemaVersion: 1,
      appSchemaVersion: 1,
      counts: '{"transactions":4}',
      restoredAt: 1,
    };
    await t.db.insert(imp.restoreRuns).values(run);
    await rejects(t.db.insert(imp.restoreRuns).values(run));
    await rejects(
      t.db.insert(imp.restoreRuns).values({ ...run, idempotencyKey: "k2", fileSchemaVersion: 2 }),
    );
  });
});

describe("enum CHECKs stay in sync with contracts", () => {
  it("every CSV_DELIMITERS / IMPORT_ENCODINGS value is accepted by import_batches", async () => {
    const { CSV_DELIMITERS, IMPORT_ENCODINGS } = await import("@/contracts/wave3/enums");
    let i = 0;
    for (const delimiter of CSV_DELIMITERS) {
      for (const encoding of IMPORT_ENCODINGS) {
        i += 1;
        await t.db.insert(imp.importBatches).values({
          accountId: "bank",
          idempotencyKey: `k-enum-${i}`,
          fileName: "f.csv",
          fileSha256: SHA,
          fileSize: 1,
          encoding,
          delimiter,
          mapping: '{"version":1}',
        });
      }
    }
    expect(i).toBe(CSV_DELIMITERS.length * IMPORT_ENCODINGS.length);
  });
});
