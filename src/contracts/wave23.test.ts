import { getTableName, isTable } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as authSchema from "@/db/auth-schema";
import * as importSchema from "@/db/import-schema";
import * as planningSchema from "@/db/planning-schema";
import * as savingsSchema from "@/db/savings-schema";
import * as advisorSchema from "@/db/advisor-schema";
import * as loansSchema from "@/db/loans-schema";
import * as schema from "@/db/schema";
import {
  createRecurringRuleInputSchema,
  fiftyThirtyTwentyParamsSchema,
  payYourselfFirstParamsSchema,
  saveBudgetMethodConfigInputSchema,
  saveReflectionInputSchema,
  setCardScheduleInputSchema,
  simulatePurchaseInputSchema,
  updateRecurringSeriesInputSchema,
} from "./wave2";
import {
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  alertThresholdInputSchema,
  backupEnvelopeSchema,
  backupVersionSupport,
  commitImportInputSchema,
  createCategoryRuleInputSchema,
  importMappingSchema,
  upsertCostShareInputSchema,
} from "./wave3";

const KEY = "3f1c2a4e-8b7d-4c6e-9a1b-2d3e4f5a6b7c";
const tableNames = (mod: Record<string, unknown>) =>
  Object.values(mod)
    .filter(isTable)
    .map((t) => getTableName(t));

describe("wave 2 inputs", () => {
  const rule = {
    moneyEpoch: 0,
    idempotencyKey: KEY,
    kind: "bill",
    name: "Tiền điện",
    amount: "¥6.800",
    accountId: "acc_bank",
    frequency: { kind: "monthly", dayOfMonth: 31 },
    startDate: "2026-12-01",
  };

  it("recurring rules: money coercion, yearly day validity, autoConfirm only for income", () => {
    expect(createRecurringRuleInputSchema.parse(rule).amount).toBe(6_800);
    const yearly = (dayOfMonth: number, month: number) =>
      createRecurringRuleInputSchema.safeParse({
        ...rule,
        frequency: { kind: "yearly", month, dayOfMonth },
      }).success;
    expect(yearly(29, 2)).toBe(true);
    expect(yearly(30, 2)).toBe(false);
    expect(createRecurringRuleInputSchema.safeParse({ ...rule, autoConfirm: true }).success).toBe(
      false,
    );
    expect(
      createRecurringRuleInputSchema.safeParse({
        ...rule,
        kind: "salary",
        frequency: { kind: "payday" },
        autoConfirm: true,
      }).success,
    ).toBe(true);
    expect(
      createRecurringRuleInputSchema.safeParse({ ...rule, endDate: "2026-11-30" }).success,
    ).toBe(false);
  });

  it("series changes are partial and do not inject defaults", () => {
    const parsed = updateRecurringSeriesInputSchema.parse({
      moneyEpoch: 0,
      idempotencyKey: KEY,
      ruleId: "r1",
      fromOriginalDate: "2027-01-31",
      mode: "from_this",
      changes: { amount: 7_000 },
      previewToken: "tok",
    });
    expect(parsed.changes).toEqual({ amount: 7_000 });
  });

  it("card schedule: same_month needs closing ≤ 27 and payment after close", () => {
    const s = {
      cardAccountId: "acc_card",
      closingDay: 15,
      paymentDay: 27,
      paymentMonth: "same_month",
      paymentAccountId: "acc_bank",
      effectiveFrom: "2026-12-01",
    };
    expect(setCardScheduleInputSchema.safeParse(s).success).toBe(true);
    expect(
      setCardScheduleInputSchema.safeParse({ ...s, closingDay: 28, paymentDay: 31 }).success,
    ).toBe(false);
    expect(setCardScheduleInputSchema.safeParse({ ...s, paymentDay: 10 }).success).toBe(false);
    expect(
      setCardScheduleInputSchema.safeParse({ ...s, paymentDay: 10, paymentMonth: "next_month" })
        .success,
    ).toBe(true);
  });

  it("budget method params: 50/30/20 sums to 100, PYF goals unique", () => {
    const ratios = { version: 1, ratios: { needs: 50, wants: 30, savings: 20 }, assignments: [] };
    expect(fiftyThirtyTwentyParamsSchema.parse(ratios).distribute).toBe("none");
    expect(
      fiftyThirtyTwentyParamsSchema.safeParse({
        ...ratios,
        ratios: { needs: 50, wants: 30, savings: 30 },
      }).success,
    ).toBe(false);
    expect(
      payYourselfFirstParamsSchema.safeParse({
        version: 1,
        funds: [
          { goalId: "g", amount: 1 },
          { goalId: "g", amount: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(
      saveBudgetMethodConfigInputSchema.parse({
        moneyEpoch: 0,
        method: "kakeibo",
        enabled: true,
        params: { version: 1 },
      }),
    ).toMatchObject({
      method: "kakeibo",
      enabled: true,
      params: { version: 1, remindOnClose: true },
    });
    expect(
      saveBudgetMethodConfigInputSchema.safeParse({
        moneyEpoch: 0,
        method: "kakeibo",
        enabled: true,
        params: { version: 2 },
      }).success,
    ).toBe(false);
  });

  it("kakeibo: known question ids only; a final note needs content", () => {
    const base = { moneyEpoch: 0, periodStart: "2026-11-25" };
    expect(saveReflectionInputSchema.parse(base)).toMatchObject({
      status: "draft",
      closingNote: "",
    });
    expect(saveReflectionInputSchema.safeParse({ ...base, status: "final" }).success).toBe(false);
    expect(
      saveReflectionInputSchema.safeParse({
        ...base,
        status: "final",
        answers: { save: "¥20.000" },
      }).success,
    ).toBe(true);
    expect(saveReflectionInputSchema.safeParse({ ...base, answers: { mood: "vui" } }).success).toBe(
      false,
    );
  });

  it("purchase simulation: cash or card method", () => {
    const p = { label: "Tai nghe", amount: 12_000, date: "2026-12-20", categoryId: "cat_shopping" };
    expect(
      simulatePurchaseInputSchema.safeParse({
        ...p,
        method: { kind: "card", cardAccountId: "acc_card" },
      }).success,
    ).toBe(true);
    expect(simulatePurchaseInputSchema.safeParse({ ...p, method: { kind: "cash" } }).success).toBe(
      false,
    );
  });
});

describe("wave 3 inputs", () => {
  const mapping = {
    version: 1,
    hasHeader: true,
    dateOrder: "ymd",
    dateColumn: 0,
    amount: { kind: "signed", column: 1, negativeIs: "outflow" },
    descriptionColumn: 2,
    delimiter: "\t",
    encoding: "shift_jis",
  };

  it("import mapping mirrors ImportMapping v1", () => {
    expect(importMappingSchema.parse(mapping).amount.kind).toBe("signed");
    expect(importMappingSchema.safeParse({ ...mapping, version: 2 }).success).toBe(false);
    expect(importMappingSchema.safeParse({ ...mapping, encoding: "latin1" }).success).toBe(false);
  });

  it("commit requires the sha256 idempotency key", () => {
    expect(
      commitImportInputSchema.safeParse({
        moneyEpoch: 0,
        batchId: "b",
        idempotencyKey: "a".repeat(64),
        decisions: [],
      }).success,
    ).toBe(true);
    expect(
      commitImportInputSchema.safeParse({
        moneyEpoch: 0,
        batchId: "b",
        idempotencyKey: KEY,
        decisions: [],
      }).success,
    ).toBe(false);
  });

  it("cost share: split needs my share; each participant is a person or a new name", () => {
    const share = {
      moneyEpoch: 0,
      splitId: "s",
      kind: "split",
      myShare: 3_000,
      participants: [
        { personId: "an", amount: 1_500 },
        { newPersonName: "Bình", amount: 1_500 },
      ],
    };
    expect(upsertCostShareInputSchema.safeParse(share).success).toBe(true);
    expect(upsertCostShareInputSchema.safeParse({ ...share, myShare: 0 }).success).toBe(false);
    expect(
      upsertCostShareInputSchema.safeParse({ ...share, kind: "paid_for_others", myShare: 0 })
        .success,
    ).toBe(true);
    expect(
      upsertCostShareInputSchema.safeParse({ ...share, participants: [{ amount: 1 }] }).success,
    ).toBe(false);
  });

  it("rules and thresholds", () => {
    const r = { name: "Regex", matchType: "regex", pattern: "a".repeat(81), categoryId: "c" };
    expect(createCategoryRuleInputSchema.safeParse(r).success).toBe(false);
    expect(createCategoryRuleInputSchema.safeParse({ ...r, matchType: "contains" }).success).toBe(
      true,
    );
    expect(
      alertThresholdInputSchema.safeParse({
        moneyEpoch: 0,
        scope: "total",
        thresholdType: "percent",
        value: 80,
      }).success,
    ).toBe(true);
    expect(
      alertThresholdInputSchema.safeParse({
        moneyEpoch: 0,
        scope: "total",
        thresholdType: "percent",
        value: 5_000,
      }).success,
    ).toBe(false);
    expect(
      alertThresholdInputSchema.safeParse({
        moneyEpoch: 0,
        scope: "category",
        thresholdType: "amount",
        value: 1,
      }).success,
    ).toBe(false);
  });
});

describe("backup (D13.6)", () => {
  it("covers every business table of every schema file, minus documented exclusions", () => {
    const all = [
      ...tableNames(schema),
      ...tableNames(planningSchema),
      ...tableNames(importSchema),
      ...tableNames(savingsSchema),
      ...tableNames(advisorSchema),
      ...tableNames(loansSchema),
    ];
    const excluded = [
      "import_rows",
      "alert_events",
      "restore_runs",
      "ledger_reset_guard",
      "currency_changes",
    ];
    expect([...BACKUP_TABLES].sort()).toEqual(all.filter((t) => !excluded.includes(t)).sort());
    for (const authTable of tableNames(authSchema)) expect(BACKUP_TABLES).not.toContain(authTable);
  });

  it("lists parents before children (FK order for restore)", () => {
    const index = (t: string) => BACKUP_TABLES.indexOf(t as (typeof BACKUP_TABLES)[number]);
    expect(index("accounts")).toBeLessThan(index("transactions"));
    expect(index("transactions")).toBeLessThan(index("transaction_splits"));
    expect(index("budget_movements")).toBeLessThan(index("budget_template_application_items"));
    expect(index("card_statements")).toBeLessThan(index("card_payment_allocations"));
    expect(index("people")).toBeLessThan(index("cost_share_participants"));
    expect(index("import_batches")).toBeLessThan(index("reconciliations"));
    expect(index("goals")).toBeLessThan(index("categories"));
    expect(index("cost_share_participants")).toBeLessThan(index("reimbursement_links"));
  });

  it("parses the envelope and classifies versions", () => {
    const env = {
      format: "so-tien-backup",
      schemaVersion: 1,
      exportedAt: "2026-12-13T03:00:00Z",
      appVersion: "0.1.0",
      data: { accounts: [{ id: "a", opening_balance: 0, archived_at: null }] },
    };
    expect(backupEnvelopeSchema.parse(env).schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(backupEnvelopeSchema.safeParse({ ...env, format: "other" }).success).toBe(false);
    expect(backupVersionSupport(1)).toBe("same");
    expect(backupVersionSupport(2)).toBe("too_new");
    expect(backupVersionSupport(1, 3)).toBe("needs_migration");
  });
});
