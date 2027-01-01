/**
 * D54: tự ghi khoản định kỳ khi đến hạn, "Đã trả", đổi giá từ lần tới, サブスク → Định kỳ một chạm,
 * hỏi bù khi khoản chi làm danh mục âm.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});

import * as recurringActions from "@/server/actions/recurring";
import { createTransaction, deleteTransaction } from "@/server/actions/transactions";
import { addSubscriptionToRecurring } from "@/server/actions/tools";
import { getSubscriptions } from "@/server/queries/tools";
import { runAutoRecord } from "@/server/repo/recurring-auto";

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
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.data;
}

async function makeBill(extra: Record<string, unknown> = {}) {
  return okData(
    await recurringActions.createRecurringRule({
      moneyEpoch: 0,
      idempotencyKey: key(),
      kind: "bill",
      name: "Netflix",
      amount: 1_490,
      accountId: FX.accounts.bank,
      categoryId: FX.categories.utilities,
      frequency: { kind: "monthly", dayOfMonth: 13 },
      startDate: "2026-10-01",
      ...extra,
    }),
  ).rule;
}

const txByKey = (k: string) =>
  t.db.select().from(s.transactions).where(eq(s.transactions.idempotencyKey, k)).get();

describe("D54: tự ghi khi đến hạn", () => {
  it("bật tự ghi: cron ghi lần hôm nay đúng một lần, khớp kế hoạch; lần trước khi bật không ghi bù", async () => {
    const rule = await makeBill({ autoRecord: false });
    expect(rule.autoRecordSince).toBeNull();
    expect((await runAutoRecord(t.db, TODAY)).recorded).toEqual([]);
    await t.db
      .update(p.recurringRules)
      .set({ autoRecordSince: TODAY })
      .where(eq(p.recurringRules.id, rule.id));

    const first = await runAutoRecord(t.db, TODAY);
    expect(first.failed).toEqual([]);
    expect(first.recorded.map((r) => [r.name, r.amount, r.date])).toEqual([
      ["Netflix", 1_490, TODAY],
    ]);
    const tx = await txByKey(`rec:${rule.id}:${TODAY}`);
    expect(tx).toMatchObject({ type: "expense", amount: 1_490, date: TODAY, merchant: "Netflix" });
    const splits = await t.db
      .select()
      .from(s.transactionSplits)
      .where(eq(s.transactionSplits.transactionId, tx!.id));
    expect(splits.map((x) => x.categoryId)).toEqual([FX.categories.utilities]);
    const planned = await t.db
      .select({ item: s.plannedItems })
      .from(p.recurringOccurrences)
      .innerJoin(s.plannedItems, eq(s.plannedItems.id, p.recurringOccurrences.plannedItemId))
      .where(eq(p.recurringOccurrences.occurrenceKey, `${rule.id}:${TODAY}`))
      .get();
    expect(planned?.item).toMatchObject({ status: "matched", matchedTransactionId: tx!.id });

    expect((await runAutoRecord(t.db, TODAY)).recorded).toEqual([]);
    // 13/11 có trước ngày bật: không ghi bù.
    expect(await txByKey(`rec:${rule.id}:2026-11-13`)).toBeUndefined();

    const off = okData(
      await recurringActions.setRecurringAutoRecord({ ruleId: rule.id, on: false }),
    );
    expect(off.rule.autoRecordSince).toBeNull();
  });

  it("không bật được khi lịch chưa có danh mục hoặc là khoản thu", async () => {
    const noCat = await makeBill({ categoryId: null });
    expect(
      await recurringActions.setRecurringAutoRecord({ ruleId: noCat.id, on: true }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    const salary = okData(
      await recurringActions.createRecurringRule({
        moneyEpoch: 0,
        idempotencyKey: key(),
        kind: "salary",
        name: "Lương",
        amount: 250_000,
        accountId: FX.accounts.bank,
        categoryId: FX.categories.income,
        frequency: { kind: "monthly", dayOfMonth: 25 },
        startDate: "2026-10-01",
      }),
    ).rule;
    expect(
      await recurringActions.setRecurringAutoRecord({ ruleId: salary.id, on: true }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });
});

describe("D67: tự ghi mặc định", () => {
  const live = (merchant: string) =>
    t.db
      .select()
      .from(s.transactions)
      .where(and(eq(s.transactions.merchant, merchant), isNull(s.transactions.deletedAt)));

  it("tạo lịch chi có danh mục, đến hạn hôm nay: ghi ngay vào giao dịch, mở app không ghi lại", async () => {
    const rule = await makeBill();
    expect(rule.autoRecordSince).toBe(TODAY);
    expect(await txByKey(`rec:${rule.id}:${TODAY}`)).toMatchObject({ amount: 1_490, date: TODAY });
    expect(okData(await recurringActions.syncDueRecurring())).toEqual({ recorded: [], failed: [] });
    expect(await live("Netflix")).toHaveLength(1);
  });

  it("cron lỡ: mở app vào ngày sau thì ghi, đúng ngày đến hạn", async () => {
    const rule = await makeBill({ frequency: { kind: "monthly", dayOfMonth: 15 } });
    process.env.APP_FIXED_NOW = "2026-12-17T03:00:00Z";
    try {
      expect(okData(await recurringActions.syncDueRecurring()).recorded).toEqual([
        { name: "Netflix", amount: 1_490 },
      ]);
    } finally {
      process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
    }
    expect(await txByKey(`rec:${rule.id}:2026-12-15`)).toMatchObject({ date: "2026-12-15" });
  });

  it("đã ghi tay cùng danh mục, đúng số tiền: khớp khoản đó, không ghi trùng", async () => {
    okData(
      await createTransaction({
        moneyEpoch: 0,
        idempotencyKey: key(),
        type: "expense",
        date: "2026-12-11",
        amount: 1_490,
        accountId: FX.accounts.cash,
        merchant: "Netflix",
        splits: [{ categoryId: FX.categories.utilities, amount: 1_490 }],
      }),
    );
    const rule = await makeBill();
    expect(await txByKey(`rec:${rule.id}:${TODAY}`)).toBeUndefined();
    const txs = await live("Netflix");
    expect(txs).toHaveLength(1);
    const planned = await t.db
      .select()
      .from(s.plannedItems)
      .where(eq(s.plannedItems.matchedTransactionId, txs[0]!.id))
      .get();
    expect(planned).toMatchObject({ status: "matched", label: "Netflix" });
  });

  it("xóa giao dịch tự ghi thì app không ghi lại; bấm Đã trả vẫn ghi được", async () => {
    const rule = await makeBill();
    const tx = (await txByKey(`rec:${rule.id}:${TODAY}`))!;
    okData(await deleteTransaction({ id: tx.id }));
    expect(await runAutoRecord(t.db, TODAY)).toEqual({ recorded: [], adopted: [], failed: [] });
    expect(await live("Netflix")).toHaveLength(0);
    const input = { moneyEpoch: 0, ruleId: rule.id, originalDate: TODAY };
    okData(await recurringActions.recordRecurringOccurrence(input));
    expect(await recurringActions.recordRecurringOccurrence(input)).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(await live("Netflix")).toHaveLength(1);
  });

  it("migration 0025 bật cho lịch chi cũ có danh mục, bỏ qua khoản thu và lịch thiếu danh mục", async () => {
    const withCat = await makeBill({ autoRecord: false });
    const noCat = await makeBill({ categoryId: null });
    const salary = await makeBill({ kind: "salary", categoryId: FX.categories.income });
    const sqlText = readFileSync("drizzle/0025_recurring_auto_record_default.sql", "utf8");
    await t.db.run(sql.raw(sqlText));
    const since = async (id: string) =>
      (await t.db.select().from(p.recurringRules).where(eq(p.recurringRules.id, id)).get())!
        .autoRecordSince;
    expect(await since(withCat.id)).toBe("2027-01-01");
    expect(await since(noCat.id)).toBeNull();
    expect(await since(salary.id)).toBeNull();
  });
});

describe("D54: Đã trả một chạm", () => {
  it("ghi số thực trả, trả sớm thì ghi hôm nay; bấm lại không trùng", async () => {
    const rule = await makeBill({
      name: "Tiền điện",
      amount: 6_800,
      frequency: { kind: "monthly", dayOfMonth: 15 },
    });
    const input = { moneyEpoch: 0, ruleId: rule.id, originalDate: "2026-12-15", amount: 7_230 };
    const res = await recurringActions.recordRecurringOccurrence(input);
    expect(okData(res).amount).toBe(7_230);
    const tx = await txByKey(`rec:${rule.id}:2026-12-15`);
    expect(tx).toMatchObject({ amount: 7_230, date: TODAY });
    const again = await recurringActions.recordRecurringOccurrence(input);
    expect(again).toMatchObject({ ok: true, replayed: true });
    const count = await t.db
      .select()
      .from(s.transactions)
      .where(and(eq(s.transactions.merchant, "Tiền điện"), isNull(s.transactions.deletedAt)));
    expect(count.length).toBe(1);
  });
});

describe("D54: đổi giá từ lần tới", () => {
  it("lần tới dùng giá mới, lịch tách chuỗi giữ chế độ tự ghi", async () => {
    const rule = await makeBill({ frequency: { kind: "monthly", dayOfMonth: 20 } });
    okData(await recurringActions.setRecurringAutoRecord({ ruleId: rule.id, on: true }));
    const changed = okData(
      await recurringActions.changeRecurringAmount({
        moneyEpoch: 0,
        idempotencyKey: key(),
        ruleId: rule.id,
        amount: 1_590,
      }),
    ).rule;
    expect(changed.amount).toBe(1_590);
    expect(changed.autoRecordSince).toBe(TODAY);
    expect(changed.upcoming[0]).toMatchObject({ date: "2026-12-20", amount: 1_590 });
  });
});

describe("D54: サブスク → Định kỳ một chạm", () => {
  it("thêm khoản phát hiện được thành lịch (điền sẵn), bật tự ghi; báo giá lịch khác lần trả gần nhất", async () => {
    for (const [date, amount] of [
      ["2026-11-15", 1_490],
      ["2026-11-22", 1_490],
      ["2026-11-29", 1_490],
      ["2026-12-06", 1_590],
    ] as const) {
      okData(
        await createTransaction({
          moneyEpoch: 0,
          idempotencyKey: key(),
          type: "expense",
          date,
          amount,
          accountId: FX.accounts.card,
          merchant: "Spotify",
          splits: [{ categoryId: FX.categories.utilities, amount }],
        }),
      );
    }
    const before = await getSubscriptions();
    const sub = before.items.find((x) => x.key === "spotify")!;
    expect(sub).toMatchObject({
      cadence: "weekly",
      amount: 1_590,
      previousAmount: 1_490,
      rule: null,
    });

    okData(
      await addSubscriptionToRecurring({
        moneyEpoch: 0,
        idempotencyKey: key(),
        key: "spotify",
        autoRecord: true,
      }),
    );
    const rule = await t.db
      .select()
      .from(p.recurringRules)
      .where(eq(p.recurringRules.name, "Spotify"))
      .get();
    expect(rule).toMatchObject({
      kind: "bill",
      amount: 1_590,
      frequency: "weekly",
      weekday: 7,
      accountId: FX.accounts.card,
      categoryId: FX.categories.utilities,
      autoRecordSince: TODAY,
    });
    const after = (await getSubscriptions()).items.find((x) => x.key === "spotify")!;
    expect(after.rule).toMatchObject({ id: rule!.id, amount: 1_590, autoRecord: true });
  });
});

describe("D54: hỏi bù khi danh mục âm", () => {
  it("khoản chi làm danh mục âm trả kèm gợi ý bù; danh mục cố định không được đề nghị", async () => {
    const res = okData(
      await createTransaction({
        moneyEpoch: 0,
        idempotencyKey: key(),
        type: "expense",
        date: TODAY,
        amount: 900_000,
        accountId: FX.accounts.bank,
        splits: [{ categoryId: FX.categories.dining, amount: 900_000 }],
      }),
    );
    expect(res.overspend).toBeDefined();
    expect(res.overspend!.category.id).toBe(FX.categories.dining);
    expect(res.overspend!.over).toBeGreaterThan(0);
    expect(res.overspend!.donors.map((d) => d.id)).not.toContain(FX.categories.dining);
    for (const d of res.overspend!.donors) expect(d.remaining).toBeGreaterThan(0);
  });
});
