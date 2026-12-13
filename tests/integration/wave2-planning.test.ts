/**
 * Backend Đợt 2 (A) trên DB libSQL đã migrate + fixture, auth được mock (D8):
 * lịch định kỳ, lịch thẻ/kỳ sao kê, gợi ý khớp, mô phỏng mua, dòng tiền mở rộng.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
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
    const res = await recurringActions.createRecurringRule(input);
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

    const again = await recurringActions.createRecurringRule(input);
    expect(again.ok && again.replayed).toBe(true);
    expect(await plannedFor(data.rule.id)).toHaveLength(items.length);
  });

  it("concurrent creates with the same key make one rule; re-sync never duplicates", async () => {
    const input = bill();
    const [a, b] = await Promise.all([
      recurringActions.createRecurringRule(input),
      recurringActions.createRecurringRule(input),
    ]);
    expect(okData(a).rule.id).toBe(okData(b).rule.id);
    const before = await plannedFor(okData(a).rule.id);
    const again = await withWriteTransaction(t.db, (tx) => syncAllRules(tx, TODAY));
    expect(again.generated).toBe(0);
    expect(await plannedFor(okData(a).rule.id)).toHaveLength(before.length);
  });

  it("skip, restore and modify a single occurrence", async () => {
    const rule = okData(await recurringActions.createRecurringRule(bill())).rule;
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
    const rule = okData(await recurringActions.createRecurringRule(bill())).rule;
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
    const rule = okData(await recurringActions.createRecurringRule(bill())).rule;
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
      ...request,
      idempotencyKey: key(),
      previewToken: "x".repeat(64),
    });
    expect(!stale.ok && stale.error.code).toBe("CONFLICT");

    const input = { ...request, idempotencyKey: key(), previewToken: preview.previewToken };
    const res = okData(await recurringActions.updateRecurringSeries(input));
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

    const replay = await recurringActions.updateRecurringSeries(input);
    expect(replay.ok && replay.replayed).toBe(true);
  });

  it("matched occurrences are never touched", async () => {
    const rule = okData(await recurringActions.createRecurringRule(bill())).rule;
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
    const wrongKind = await recurringActions.createRecurringRule(
      bill({ categoryId: FX.categories.income }),
    );
    expect(!wrongKind.ok && wrongKind.error.code).toBe("VALIDATION");
    expect(await t.db.select().from(p.recurringRules)).toHaveLength(0);

    state.authorized = false;
    const denied = await recurringActions.createRecurringRule(bill());
    expect(!denied.ok && denied.error.code).toBe("UNAUTHORIZED");
    await expect(recurringQueries.getRecurringList()).rejects.toThrow(/login/);
    expect(await t.db.select().from(p.recurringRules)).toHaveLength(0);
    expect(
      await t.db
        .select()
        .from(s.plannedItems)
        .where(and(eq(s.plannedItems.label, "Tiền điện"))),
    ).toHaveLength(0);
  });

  it("salary on payday with auto-confirm and the list view", async () => {
    okData(
      await recurringActions.createRecurringRule({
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
