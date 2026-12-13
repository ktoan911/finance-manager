/**
 * Backend Đợt 2 (A) trên DB libSQL đã migrate + fixture, auth được mock (D8):
 * lịch định kỳ, lịch thẻ/kỳ sao kê, gợi ý khớp, mô phỏng mua, dòng tiền mở rộng.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => {
      if (!state.authorized) throw new Error("NEXT_REDIRECT:/login");
      return session;
    }),
    requireOwnerForAction: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" } },
    ),
    requireOwnerForRoute: vi.fn(),
  };
});

import * as recurringActions from "@/server/actions/recurring";
import * as recurringQueries from "@/server/queries/recurring";
import { withWriteTransaction } from "@/server/repo";
import { syncAllRules } from "@/server/repo/recurring";

const TODAY = "2026-12-13";
const key = () => crypto.randomUUID();
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.data;
}

async function plannedFor(ruleId: string) {
  return t.db
    .select({ key: p.recurringOccurrences.occurrenceKey, item: s.plannedItems })
    .from(p.recurringOccurrences)
    .innerJoin(s.plannedItems, eq(s.plannedItems.id, p.recurringOccurrences.plannedItemId))
    .where(eq(p.recurringOccurrences.ruleId, ruleId))
    .orderBy(p.recurringOccurrences.occurrenceDate);
}

const bill = (extra: Record<string, unknown> = {}) => ({
  idempotencyKey: key(),
  kind: "bill" as const,
  name: "Tiền điện",
  amount: 6_800,
  accountId: FX.accounts.bank,
  categoryId: FX.categories.utilities,
  frequency: { kind: "monthly" as const, dayOfMonth: 31 },
  startDate: "2026-12-01",
  ...extra,
});

describe("recurring rules", () => {
  it("creates a rule, generates occurrences from today (clamped to month end) and replays idempotently", async () => {
    const input = bill();
    const res = await recurringActions.createRecurringRule({ moneyEpoch: 0, ...input });
    const data = okData(res);
    expect(data.generatedCount).toBeGreaterThanOrEqual(4);
    expect(data.rule.frequencyLabel).toBe("Hằng tháng ngày 31");
    expect(data.rule.upcoming.map((o) => o.date)).toEqual([
      "2026-12-31",
      "2027-01-31",
      "2027-02-28",
    ]);
    expect(data.rule.upcoming[2]!.clamped).toBe(true);
    const items = await plannedFor(data.rule.id);
    expect(items[0]!.key).toBe(`${data.rule.id}:2026-12-31`);
    expect(items.every((i) => i.item.status === "planned" && i.item.amount === 6_800)).toBe(true);

    const again = await recurringActions.createRecurringRule({ moneyEpoch: 0, ...input });
    expect(again.ok && again.replayed).toBe(true);
    expect(await plannedFor(data.rule.id)).toHaveLength(items.length);
  });

  it("concurrent creates with the same key make one rule; re-sync never duplicates", async () => {
    const input = bill();
    const [a, b] = await Promise.all([
      recurringActions.createRecurringRule({ moneyEpoch: 0, ...input }),
      recurringActions.createRecurringRule({ moneyEpoch: 0, ...input }),
    ]);
    expect(okData(a).rule.id).toBe(okData(b).rule.id);
    const before = await plannedFor(okData(a).rule.id);
    const again = await withWriteTransaction(t.db, (tx) => syncAllRules(tx, TODAY));
    expect(again.generated).toBe(0);
    expect(await plannedFor(okData(a).rule.id)).toHaveLength(before.length);
  });

  it("skip, restore and modify a single occurrence", async () => {
    const rule = okData(
      await recurringActions.createRecurringRule({ moneyEpoch: 0, ...bill() }),
    ).rule;
    const ref = { ruleId: rule.id, originalDate: "2027-01-31" };
    const skipped = okData(await recurringActions.skipOccurrence(ref));
    expect(skipped.rule.upcoming.map((o) => o.originalDate)).not.toContain("2027-01-31");
    let items = await plannedFor(rule.id);
    expect(items.find((i) => i.key.endsWith("2027-01-31"))!.item.status).toBe("cancelled");

    okData(await recurringActions.restoreOccurrence(ref));
    items = await plannedFor(rule.id);
    expect(items.find((i) => i.key.endsWith("2027-01-31"))!.item.status).toBe("planned");

    okData(
      await recurringActions.modifyOccurrence({
        moneyEpoch: 0,
        ruleId: rule.id,
        originalDate: "2027-02-28",
        date: "2027-03-01",
        amount: 7_200,
      }),
    );
    items = await plannedFor(rule.id);
    const feb = items.find((i) => i.key.endsWith("2027-02-28"))!.item;
    expect(feb).toMatchObject({ date: "2027-03-01", amount: 7_200, status: "planned" });

    const bad = await recurringActions.skipOccurrence({
      ruleId: rule.id,
      originalDate: "2027-01-15",
    });
    expect(!bad.ok && bad.error.code).toBe("VALIDATION");
  });

  it("pause cancels future occurrences, resume brings them back, end cuts the series", async () => {
    const rule = okData(
      await recurringActions.createRecurringRule({ moneyEpoch: 0, ...bill() }),
    ).rule;
    const paused = okData(
      await recurringActions.pauseRecurringRule({ ruleId: rule.id, from: "2027-01-01" }),
    );
    expect(paused.rule.status).toBe("active"); // tạm dừng từ tương lai
    let items = await plannedFor(rule.id);
    expect(items.filter((i) => i.item.status === "planned").map((i) => i.item.date)).toEqual([
      "2026-12-31",
    ]);
    okData(await recurringActions.resumeRecurringRule({ ruleId: rule.id, from: "2027-03-01" }));
    items = await plannedFor(rule.id);
    const status = (d: string) => items.find((i) => i.key.endsWith(d))!.item.status;
    expect(status("2027-01-31")).toBe("cancelled");
    expect(status("2027-02-28")).toBe("cancelled");
    expect(status("2027-03-31")).toBe("planned");

    okData(await recurringActions.endRecurringRule({ ruleId: rule.id, endDate: "2027-03-31" }));
    items = await plannedFor(rule.id);
    expect(items.filter((i) => i.item.status === "planned").map((i) => i.item.date)).toEqual([
      "2026-12-31",
      "2027-03-31",
    ]);
  });

  it("series change: preview token, split at pivot, old unmatched items cancelled, new ones generated", async () => {
    const rule = okData(
      await recurringActions.createRecurringRule({ moneyEpoch: 0, ...bill() }),
    ).rule;
    const request = {
      ruleId: rule.id,
      fromOriginalDate: "2027-02-28",
      mode: "from_this" as const,
      changes: { amount: 9_000 },
    };
    const preview = await recurringQueries.previewSeriesChange(request);
    expect(preview.after[0]).toMatchObject({ date: "2027-02-28", amount: 9_000 });
    expect(preview.affectedCount).toBeGreaterThan(0);

    const stale = await recurringActions.updateRecurringSeries({
      moneyEpoch: 0,
      ...request,
      idempotencyKey: key(),
      previewToken: "x".repeat(64),
    });
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");

    const input = { ...request, idempotencyKey: key(), previewToken: preview.previewToken };
    const res = okData(await recurringActions.updateRecurringSeries({ moneyEpoch: 0, ...input }));
    expect(res.rule.supersedesRuleId).toBe(rule.id);
    expect(res.rule.startDate).toBe("2027-02-28");
    const old = await t.db
      .select()
      .from(p.recurringRules)
      .where(eq(p.recurringRules.id, rule.id))
      .get();
    expect(old!.endDate).toBe("2027-02-27");
    const oldItems = await plannedFor(rule.id);
    expect(
      oldItems
        .filter((i) => i.item.date >= "2027-02-28")
        .every((i) => i.item.status === "cancelled"),
    ).toBe(true);
    expect(oldItems.find((i) => i.item.date === "2027-01-31")!.item.status).toBe("planned");
    const newItems = await plannedFor(res.rule.id);
    expect(newItems[0]!.item).toMatchObject({
      date: "2027-02-28",
      amount: 9_000,
      status: "planned",
    });

    const replay = await recurringActions.updateRecurringSeries({ moneyEpoch: 0, ...input });
    expect(replay.ok && replay.replayed).toBe(true);
  });

  it("matched occurrences are never touched", async () => {
    const rule = okData(
      await recurringActions.createRecurringRule({ moneyEpoch: 0, ...bill() }),
    ).rule;
    const dec = (await plannedFor(rule.id))[0]!.item;
    await t.db
      .update(s.plannedItems)
      .set({ status: "matched", matchedTransactionId: "tx_0001" })
      .where(eq(s.plannedItems.id, dec.id));
    const res = await recurringActions.skipOccurrence({
      ruleId: rule.id,
      originalDate: "2026-12-31",
    });
    expect(!res.ok && res.error.code).toBe("CONFLICT");
    okData(await recurringActions.endRecurringRule({ ruleId: rule.id, endDate: "2026-12-01" }));
    const after = await t.db
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.id, dec.id))
      .get();
    expect(after!.status).toBe("matched");
  });

  it("validation errors roll back; unauthenticated calls write nothing", async () => {
    const wrongKind = await recurringActions.createRecurringRule({
      moneyEpoch: 0,
      ...bill({ categoryId: FX.categories.income }),
    });
    expect(!wrongKind.ok && wrongKind.error.code).toBe("VALIDATION");
    expect(await t.db.select().from(p.recurringRules)).toHaveLength(0);

    state.authorized = false;
    const denied = await recurringActions.createRecurringRule({ moneyEpoch: 0, ...bill() });
    expect(!denied.ok && denied.error.code).toBe("UNAUTHORIZED");
    await expect(recurringQueries.getRecurringList()).rejects.toThrow(/login/);
    expect(await t.db.select().from(p.recurringRules)).toHaveLength(0);
    expect(await t.db.select().from(p.recurringOccurrences)).toHaveLength(0);
  });

  it("salary on payday with auto-confirm and the list view", async () => {
    okData(
      await recurringActions.createRecurringRule({
        moneyEpoch: 0,
        idempotencyKey: key(),
        kind: "salary",
        name: "Lương thực nhận",
        amount: 280_000,
        accountId: FX.accounts.bank,
        categoryId: FX.categories.income,
        frequency: { kind: "payday" },
        startDate: "2026-12-25",
        autoConfirm: true,
      }),
    );
    const list = await recurringQueries.getRecurringList();
    const salary = list.rules.find((r) => r.kind === "salary")!;
    expect(salary.frequencyLabel).toBe("Theo ngày nhận lương");
    expect(salary.upcoming[0]).toMatchObject({ date: "2026-12-25", confirmed: true });
    expect(list.generatedUntil >= "2027-04-12").toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Thẻ tín dụng
// ---------------------------------------------------------------------------

import * as cardActions from "@/server/actions/cards";
import * as cardQueries from "@/server/queries/cards";

const schedule = (extra: Record<string, unknown> = {}) => ({
  cardAccountId: FX.accounts.card,
  closingDay: 24,
  paymentDay: 10,
  paymentMonth: "next_month" as const,
  paymentAccountId: FX.accounts.bank,
  effectiveFrom: "2026-10-01",
  ...extra,
});

async function cardStatements() {
  return t.db
    .select()
    .from(p.cardStatements)
    .where(eq(p.cardStatements.cardAccountId, FX.accounts.card))
    .orderBy(p.cardStatements.statementCloseDate);
}

describe("card schedules and statements (D13.1, D13.3)", () => {
  it("computes statements and one payment plan per unpaid statement, idempotently", async () => {
    const vm = okData(await cardActions.setCardSchedule(schedule()));
    expect(vm.schedule).toMatchObject({ closingDay: 24, paymentDay: 10 });
    const current = vm.statements.find((x) => x.closeDate === "2026-12-24")!;
    const cardCharges = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.accountId, FX.accounts.card));
    const inA = cardCharges
      .filter((x) => x.date >= "2026-11-25" && x.date < "2026-12-25")
      .reduce(
        (sum, x) => sum + (x.type === "expense" ? x.amount : x.type === "refund" ? -x.amount : 0),
        0,
      );
    expect(current).toMatchObject({ due: inA, closed: false, paymentDate: "2027-01-10" });
    expect(current.plannedItem).toMatchObject({ date: "2027-01-10", amount: current.outstanding });

    // Dư nợ hiện tại = −số dư thẻ.
    const ledger = await cardQueries.getCardOverview({ accountId: FX.accounts.card });
    const balance =
      -18_400 +
      cardCharges.reduce(
        (sum, x) => sum + (x.type === "refund" ? x.amount : x.type === "expense" ? -x.amount : 0),
        0,
      ) +
      (
        await t.db
          .select()
          .from(s.transactions)
          .where(eq(s.transactions.toAccountId, FX.accounts.card))
      ).reduce((sum, x) => sum + x.amount, 0);
    expect(ledger.totalDebt).toBe(-balance);

    const plannedCount = async () => (await t.db.select().from(s.plannedItems)).length;
    const before = await plannedCount();
    okData(await cardActions.setCardSchedule(schedule()));
    expect(await plannedCount()).toBe(before);
    expect((await cardStatements()).length).toBe(vm.statements.filter((x) => x.closeDate).length);
  });

  it("schedule change regenerates only future unmatched plans; due date override round-trips", async () => {
    okData(await cardActions.setCardSchedule(schedule()));
    okData(
      await cardActions.setCardSchedule(schedule({ effectiveFrom: "2027-01-01", paymentDay: 27 })),
    );
    const vm = await cardQueries.getCardOverview({ accountId: FX.accounts.card });
    expect(vm.scheduleHistory).toHaveLength(2);
    expect(vm.statements.find((x) => x.closeDate === "2026-12-24")!.paymentDate).toBe("2027-01-10");
    const jan = await cardQueries.getCardStatement({
      accountId: FX.accounts.card,
      closeDate: "2027-01-24",
    });
    expect(jan.paymentDate).toBe("2027-02-27");

    const dec = (await cardStatements()).find((x) => x.statementCloseDate === "2026-12-24")!;
    okData(
      await cardActions.overrideStatementDueDate({
        statementId: dec.id,
        paymentDueDate: "2027-01-12",
      }),
    );
    let item = await t.db
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.id, dec.plannedItemId!))
      .get();
    expect(item!.date).toBe("2027-01-12");
    okData(
      await cardActions.overrideStatementDueDate({ statementId: dec.id, paymentDueDate: null }),
    );
    item = await t.db
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.id, dec.plannedItemId!))
      .get();
    expect(item!.date).toBe("2027-01-10");
  });

  it("links an existing manual plan instead of a second forecast line", async () => {
    okData(await cardActions.setCardSchedule(schedule()));
    const dec = (await cardStatements()).find((x) => x.statementCloseDate === "2026-12-24")!;
    const generated = dec.plannedItemId!;
    const vm = okData(
      await cardActions.linkStatementPlannedItem({
        statementId: dec.id,
        plannedItemId: "plan_card_B",
      }),
    );
    const st = vm.statements.find((x) => x.closeDate === "2026-12-24")!;
    expect(st.plannedItem!.id).toBe("plan_card_B");
    expect(st.plannedItem!.amount).toBe(st.outstanding);
    const old = await t.db
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.id, generated))
      .get();
    expect(old!.status).toBe("cancelled");
    const twice = await cardActions.linkStatementPlannedItem({
      statementId: (await cardStatements()).find((x) => x.statementCloseDate === "2027-01-24")!.id,
      plannedItemId: "plan_card_B",
    });
    expect(!twice.ok && twice.error.code).toBe("CONFLICT");
  });

  it("manual allocation beats FIFO and is validated", async () => {
    okData(await cardActions.setCardSchedule(schedule()));
    await t.db.insert(s.transactions).values({
      id: "pay_extra",
      type: "transfer",
      date: TODAY,
      amount: 3_000,
      accountId: FX.accounts.bank,
      toAccountId: FX.accounts.card,
    });
    const dec = (await cardStatements()).find((x) => x.statementCloseDate === "2026-12-24")!;
    const vm = okData(
      await cardActions.setManualPaymentAllocations({
        moneyEpoch: 0,
        paymentTransactionId: "pay_extra",
        allocations: [{ statementId: dec.id, amount: 3_000 }],
      }),
    );
    const st = vm.statements.find((x) => x.closeDate === "2026-12-24")!;
    expect(st.allocations).toContainEqual({
      paymentId: "pay_extra",
      date: TODAY,
      amount: 3_000,
      manual: true,
    });
    const tooMuch = await cardActions.setManualPaymentAllocations({
      moneyEpoch: 0,
      paymentTransactionId: "pay_extra",
      allocations: [{ statementId: dec.id, amount: 3_001 }],
    });
    expect(!tooMuch.ok && tooMuch.error.code).toBe("VALIDATION");
    const notTransfer = await cardActions.setManualPaymentAllocations({
      moneyEpoch: 0,
      paymentTransactionId: "tx_0001",
      allocations: [],
    });
    expect(!notTransfer.ok && notTransfer.error.code).toBe("VALIDATION");
  });

  it("rejects non-card accounts, invalid schedules and unauthenticated calls", async () => {
    const bank = await cardActions.setCardSchedule(schedule({ cardAccountId: FX.accounts.bank }));
    expect(!bank.ok && bank.error.code).toBe("VALIDATION");
    const sameMonth = await cardActions.setCardSchedule(
      schedule({ paymentMonth: "same_month", closingDay: 28, paymentDay: 31 }),
    );
    expect(!sameMonth.ok && sameMonth.error.code).toBe("VALIDATION");
    state.authorized = false;
    const denied = await cardActions.setCardSchedule(schedule());
    expect(!denied.ok && denied.error.code).toBe("UNAUTHORIZED");
    await expect(cardQueries.getCardOverview({ accountId: FX.accounts.card })).rejects.toThrow(
      /login/,
    );
    expect(await t.db.select().from(p.cardSchedules)).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Gợi ý khớp
// ---------------------------------------------------------------------------

import * as matchingQueries from "@/server/queries/matching";
import * as plannedActions from "@/server/actions/planned";

describe("match candidates", () => {
  it("suggests same-amount transactions near the planned date and auto-selects a unique best", async () => {
    await t.db.insert(s.transactions).values({
      id: "elec_paid",
      type: "expense",
      date: "2026-12-19",
      amount: 6_800,
      accountId: FX.accounts.bank,
      merchant: "Điện lực",
    });
    await t.db.insert(s.transactionSplits).values({
      id: "elec_paid_1",
      transactionId: "elec_paid",
      categoryId: FX.categories.utilities,
      amount: 6_800,
    });
    const vm = await matchingQueries.getMatchCandidates({ plannedItemId: "plan_electric_A" });
    expect(vm.candidates[0]).toMatchObject({ amountMatches: true });
    expect(vm.candidates[0]!.transaction!.id).toBe("elec_paid");
    expect(vm.autoSelectedId).toBe("elec_paid");
    expect(vm.candidates.every((c) => c.transaction!.account.id === FX.accounts.bank)).toBe(true);

    okData(
      await plannedActions.matchPlannedItem({
        moneyEpoch: 0,
        plannedItemId: "plan_electric_A",
        transactionId: "elec_paid",
      }),
    );
    const reverse = await matchingQueries.getMatchCandidates({ transactionId: "elec_paid" });
    expect(reverse.autoSelectedId).toBeNull();
    expect(
      reverse.candidates.find((c) => c.plannedItem!.id === "plan_phone_A")?.alreadyMatchedElsewhere,
    ).toBe(true);
  });

  it("card payment plans only match transfers into that card", async () => {
    okData(await cardActions.setCardSchedule(schedule()));
    const dec = (await cardStatements()).find((x) => x.statementCloseDate === "2026-12-24")!;
    const plan = await t.db
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.id, dec.plannedItemId!))
      .get();
    await t.db.insert(s.transactions).values([
      {
        id: "to_card",
        type: "transfer",
        date: "2027-01-10",
        amount: plan!.amount,
        accountId: FX.accounts.bank,
        toAccountId: FX.accounts.card,
      },
      {
        id: "to_pasmo",
        type: "transfer",
        date: "2027-01-10",
        amount: plan!.amount,
        accountId: FX.accounts.bank,
        toAccountId: FX.accounts.pasmo,
      },
    ]);
    const vm = await matchingQueries.getMatchCandidates({ plannedItemId: plan!.id });
    expect(vm.candidates.map((c) => c.transaction!.id)).toEqual(["to_card"]);
    expect(vm.autoSelectedId).toBe("to_card");
  });

  it("requires exactly one source and an owner", async () => {
    await expect(matchingQueries.getMatchCandidates({})).rejects.toThrow();
    state.authorized = false;
    await expect(
      matchingQueries.getMatchCandidates({ plannedItemId: "plan_electric_A" }),
    ).rejects.toThrow(/login/);
  });
});

// ---------------------------------------------------------------------------
// "Nếu mua món này?"
// ---------------------------------------------------------------------------

import * as simulationActions from "@/server/actions/simulation";

type PurchaseMethodInput =
  | { kind: "cash"; accountId: string }
  | { kind: "card"; cardAccountId: string; paymentDate?: string };
const purchase = (method: PurchaseMethodInput, extra: Record<string, unknown> = {}) => ({
  label: "Tai nghe",
  amount: 12_000,
  date: "2026-12-20",
  categoryId: FX.categories.shopping,
  method,
  ...extra,
});

describe("purchase simulation", () => {
  it("cash purchase: lowers available-until-payday and the category, writes nothing", async () => {
    const before = (await t.db.select().from(s.plannedItems)).length;
    const vm = okData(
      await simulationActions.simulatePurchase(
        purchase({ kind: "cash", accountId: FX.accounts.bank }),
      ),
    );
    expect(vm.outflowDate).toBe("2026-12-20");
    expect(vm.availableAfter).toBe(vm.availableBefore - 12_000);
    expect(vm.budget!.remainingAfter).toBe(vm.budget!.remainingBefore - 12_000);
    expect(vm.budget!.category.id).toBe(FX.categories.shopping);
    expect(
      vm.seriesAfter
        .find((x) => x.date === "2026-12-20")!
        .events.some((e) => e.label === "Tai nghe"),
    ).toBe(true);
    expect((await t.db.select().from(s.plannedItems)).length).toBe(before);
  });

  it("card purchase: cash leaves on the payment date (after payday), or reports a missing schedule", async () => {
    const noSchedule = okData(
      await simulationActions.simulatePurchase(
        purchase({ kind: "card", cardAccountId: FX.accounts.card }),
      ),
    );
    expect(noSchedule.gaps).toContain("missing_card_schedule");
    expect(noSchedule.outflowDate).toBeNull();

    okData(await cardActions.setCardSchedule(schedule()));
    const vm = okData(
      await simulationActions.simulatePurchase(
        purchase({ kind: "card", cardAccountId: FX.accounts.card }),
      ),
    );
    expect(vm.outflowDate).toBe("2027-01-10");
    expect(vm.cardStatementKey).toBe("2026-12-24");
    expect(vm.availableAfter).toBe(vm.availableBefore);
    expect(vm.budget!.remainingAfter).toBe(vm.budget!.remainingBefore - 12_000);
  });

  it("save requires the confirmed simulation, is idempotent, and card purchases feed the statement plan", async () => {
    okData(await cardActions.setCardSchedule(schedule()));
    const draft = purchase({ kind: "card", cardAccountId: FX.accounts.card });
    const sim = okData(await simulationActions.simulatePurchase(draft));
    const stale = await simulationActions.savePlannedPurchase({
      moneyEpoch: 0,
      ...draft,
      idempotencyKey: key(),
      simulationHash: "0".repeat(64),
    });
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");

    const dec = () =>
      cardQueries.getCardStatement({ accountId: FX.accounts.card, closeDate: "2026-12-24" });
    const outstandingBefore = (await dec()).outstanding;
    const input = { ...draft, idempotencyKey: key(), simulationHash: sim.simulationHash };
    const saved = okData(await simulationActions.savePlannedPurchase({ moneyEpoch: 0, ...input }));
    expect(saved.plannedItem).toMatchObject({ amount: 12_000, status: "planned" });
    expect(saved.plannedItem.account.id).toBe(FX.accounts.card);
    const after = await dec();
    expect(after.outstanding).toBe(outstandingBefore + 12_000);
    expect(after.plannedItem!.amount).toBe(after.outstanding);

    const replay = await simulationActions.savePlannedPurchase({ moneyEpoch: 0, ...input });
    expect(replay.ok && replay.replayed).toBe(true);
    expect(
      (await t.db.select().from(s.plannedItems).where(eq(s.plannedItems.label, "Tai nghe"))).length,
    ).toBe(1);
  });

  it("rejects past dates, income categories and unauthenticated calls", async () => {
    const past = await simulationActions.simulatePurchase(
      purchase({ kind: "cash", accountId: FX.accounts.bank }, { date: "2026-12-01" }),
    );
    expect(!past.ok && past.error.code).toBe("VALIDATION");
    const income = await simulationActions.simulatePurchase(
      purchase({ kind: "cash", accountId: FX.accounts.bank }, { categoryId: FX.categories.income }),
    );
    expect(!income.ok && income.error.code).toBe("VALIDATION");
    state.authorized = false;
    const denied = await simulationActions.simulatePurchase(
      purchase({ kind: "cash", accountId: FX.accounts.bank }),
    );
    expect(!denied.ok && denied.error.code).toBe("UNAUTHORIZED");
  });
});

// ---------------------------------------------------------------------------
// Seed Đợt 2
// ---------------------------------------------------------------------------

import { seedWave2 } from "@/fixtures/seed-wave2";
import { withWriteTransaction as wwt } from "@/server/repo";
import { deleteBusinessData } from "@/server/repo/reset";

describe("seed wave 2", () => {
  it("adds rules and card statements without double forecast lines; reset clears everything", async () => {
    const summary = await seedWave2(t.db, buildFixture(TODAY));
    expect(summary.rules).toBe(3);
    const again = await seedWave2(t.db, buildFixture(TODAY));
    expect(again).toEqual(summary);
    const vm = await cardQueries.getCardOverview({ accountId: FX.accounts.card });
    expect(vm.statements.filter((x) => x.overdue)).toEqual([]);
    const current = vm.statements.find((x) => x.closeDate === "2026-12-24")!;
    expect(current.plannedItem!.id).toBe("plan_card_B");
    const cardPlans = (await t.db.select().from(s.plannedItems)).filter(
      (x) => x.status === "planned" && x.label.startsWith("Thanh toán") && x.date === "2027-01-05",
    );
    expect(cardPlans).toHaveLength(1);

    await wwt(t.db, (tx) => deleteBusinessData(tx));
    expect(await t.db.select().from(p.recurringRules)).toHaveLength(0);
    expect(await t.db.select().from(s.accounts)).toHaveLength(0);
  });
});
