/**
 * getCashflow mở rộng Đợt 2 (D7, D13, D13.1/D13.3, D14.1) trên DB đã migrate + fixture:
 * tiền giữ quỹ tính một lần, lần định kỳ ảo không trùng lần đã sinh, trả thẻ một phần.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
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

import * as cardActions from "@/server/actions/cards";
import * as goalsActions from "@/server/actions/goals";
import * as recurringActions from "@/server/actions/recurring";
import * as settingsActions from "@/server/actions/settings";
import * as transactionsActions from "@/server/actions/transactions";
import { getCashflow } from "@/server/queries/cashflow";
import { withWriteTransaction } from "@/server/repo";
import * as goalsRepo from "@/server/repo/goals";
import { syncAllRules } from "@/server/repo/recurring";

const TODAY = "2026-12-13";
const A = "2026-11-25";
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

const events = (cf: Awaited<ReturnType<typeof getCashflow>>, label: string) =>
  cf.series
    .filter((pt) => pt.kind === "forecast")
    .flatMap((pt) => pt.events.map((e) => ({ ...e, date: pt.date })))
    .filter((e) => e.label === label);

describe("tiền giữ quỹ (D7, D14.1)", () => {
  it("một dòng goal_hold = số giữ đã trừ chi bằng quỹ; không trừ hai lần", async () => {
    const before = await getCashflow();
    expect(before.goalReserve).toEqual({ total: 0, byGoal: [] });
    expect(before.components.some((c) => c.kind === "goal_hold")).toBe(false);

    okData(
      await goalsActions.holdToGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: FX.goals.travel,
        periodStart: A,
        amount: 20_000,
      }),
    );
    const expense = (
      await t.db.select().from(s.transactions).where(eq(s.transactions.type, "expense"))
    ).find((x) => x.amount >= 5_000 && x.deletedAt === null)!;
    okData(
      await goalsActions.linkGoalSpending({
        moneyEpoch: 0,
        goalId: FX.goals.travel,
        transactionId: expense.id,
        amount: 5_000,
      }),
    );

    const after = await getCashflow();
    const holds = after.components.filter((c) => c.kind === "goal_hold");
    expect(holds).toHaveLength(1);
    expect(holds[0]!.amount).toBe(-15_000);
    expect(after.goalReserve?.total).toBe(15_000);
    expect(after.goalReserve?.total).toBe(await goalsRepo.totalHeld(t.db));
    expect(after.goalReserve?.byGoal).toEqual([
      { goal: { id: FX.goals.travel, name: "Quỹ du lịch" }, amount: 15_000 },
    ]);
    // Giao dịch chi đã có từ trước (số dư không đổi): chỉ trừ đúng 15.000 một lần.
    expect(after.availableUntilPayday).toBe(before.availableUntilPayday - 15_000);
    expect(after.components.reduce((a, c) => a + c.amount, 0)).toBe(after.availableUntilPayday);
    // Dự báo số dư không trừ tiền giữ quỹ (đó là dự phòng của "còn tiêu được").
    expect(after.series.at(-1)!.balance).toBe(before.series.at(-1)!.balance);
  });
});

describe("lần định kỳ ảo (D13)", () => {
  it("lần chưa sinh hiện dạng ảo, không trùng lần đã sinh (occurrenceKey)", async () => {
    const rule = okData(
      await recurringActions.createRecurringRule({
        moneyEpoch: 0,
        idempotencyKey: key(),
        kind: "bill" as const,
        name: "Phí gym",
        amount: 4_400,
        accountId: FX.accounts.bank,
        categoryId: FX.categories.utilities,
        frequency: { kind: "monthly" as const, dayOfMonth: 20 },
        startDate: "2026-12-01",
      }),
    ).rule;
    const occKey = `${rule.id}:2026-12-20`;
    const generated = await getCashflow();
    expect(events(generated, "Phí gym")).toHaveLength(1);
    expect(events(generated, "Phí gym")[0]).toMatchObject({
      source: "planned",
      occurrenceKey: null,
    });
    expect(generated.virtualOccurrences).toEqual([]);

    // Gỡ lần đã sinh (mô phỏng lần chưa được sinh): dự báo vẫn có đúng một khoản, dạng ảo.
    const link = await t.db
      .select()
      .from(p.recurringOccurrences)
      .where(eq(p.recurringOccurrences.occurrenceKey, occKey))
      .get();
    await t.db.delete(p.recurringOccurrences).where(eq(p.recurringOccurrences.id, link!.id));
    await t.db.delete(s.plannedItems).where(eq(s.plannedItems.id, link!.plannedItemId));
    const virtual = await getCashflow();
    expect(events(virtual, "Phí gym")).toEqual([
      expect.objectContaining({
        source: "recurring",
        occurrenceKey: occKey,
        plannedItemId: null,
        amount: -4_400,
        date: "2026-12-20",
      }),
    ]);
    expect(virtual.virtualOccurrences).toEqual([
      expect.objectContaining({ occurrenceKey: occKey, amount: 4_400, direction: "out" }),
    ]);
    expect(virtual.availableUntilPayday).toBe(generated.availableUntilPayday);
    expect(virtual.components.find((c) => c.label === "Phí gym")).toMatchObject({
      source: "recurring",
      occurrenceKey: occKey,
      plannedItemId: null,
      accountId: FX.accounts.bank,
    });

    // Đồng bộ lại: lần được sinh thật, không còn bản ảo, vẫn đúng một khoản.
    await withWriteTransaction(t.db, (tx) => syncAllRules(tx, TODAY));
    const resynced = await getCashflow();
    expect(resynced.virtualOccurrences).toEqual([]);
    expect(events(resynced, "Phí gym")).toHaveLength(1);
    expect(resynced.availableUntilPayday).toBe(generated.availableUntilPayday);
  });
});

describe("trả thẻ theo kỳ sao kê (D13.1/D13.3)", () => {
  it("trả một phần: còn phải trả giảm ngay, không tính trùng với lần quẹt hay khoản đã trả", async () => {
    okData(await settingsActions.updateSettings({ moneyEpoch: 0, forecastExtraDays: 40 }));
    okData(
      await cardActions.setCardSchedule({
        cardAccountId: FX.accounts.card,
        closingDay: 24,
        paymentDay: 10,
        paymentMonth: "next_month" as const,
        paymentAccountId: FX.accounts.bank,
        effectiveFrom: "2026-10-01",
      }),
    );
    const before = await getCashflow();
    const stmt = before.cardPayments!.find((c) => c.closeDate === "2026-12-24")!;
    expect(stmt).toMatchObject({ dueDate: "2027-01-10", virtual: false, closed: false });
    expect(stmt.outstanding).toBe(stmt.due - stmt.paid);
    expect(stmt.outstanding).toBeGreaterThan(5_000);
    const payEvent = (cf: typeof before) =>
      cf.series
        .find((pt) => pt.kind === "forecast" && pt.date === "2027-01-10")!
        .events.filter((e) => e.plannedItemId === stmt.plannedItemId);
    expect(payEvent(before).map((e) => e.amount)).toEqual([-stmt.outstanding]);
    // Lần quẹt thẻ không vào dòng tiền: chỉ khoản trả theo kỳ.
    expect(before.liquidAccounts.some((a) => a.id === FX.accounts.card)).toBe(false);

    // Trả trước 5.000 hôm nay (không đồng bộ kế hoạch): dự báo vẫn đúng ngay.
    okData(
      await transactionsActions.createTransfer({
        moneyEpoch: 0,
        idempotencyKey: key(),
        date: TODAY,
        fromAccountId: FX.accounts.bank,
        toAccountId: FX.accounts.card,
        amount: 5_000,
      }),
    );
    const after = await getCashflow();
    // Phân theo FIFO (D13.1): khoản trả vào kỳ cũ nhất còn nợ trước. Tổng còn phải trả giảm đúng 5.000.
    const outstanding = (cf: typeof before) =>
      cf.cardPayments!.reduce((a, c) => a + c.outstanding, 0);
    const paid = (cf: typeof before) => cf.cardPayments!.reduce((a, c) => a + c.paid, 0);
    expect(outstanding(after)).toBe(outstanding(before) - 5_000);
    expect(paid(after)).toBe(paid(before) + 5_000);
    expect(after.cardPayments!.some((c) => c.settlement === "partial")).toBe(true);
    // Mỗi kỳ: dòng trả trong dự báo = đúng phần còn phải trả.
    const cardOut = (cf: typeof before) =>
      cf.series
        .filter((pt) => pt.kind === "forecast")
        .flatMap((pt) => pt.events)
        .filter((e) => e.label.startsWith("Thanh toán Thẻ tín dụng"))
        .reduce((a, e) => a - e.amount, 0);
    expect(cardOut(before)).toBe(outstanding(before));
    expect(cardOut(after)).toBe(outstanding(after));
    // Số dư hôm nay giảm 5.000, khoản trả ngày 10/01 giảm 5.000: cuối tầm dự báo không đổi.
    expect(after.currentBalance).toBe(before.currentBalance - 5_000);
    expect(after.series.at(-1)!.balance).toBe(before.series.at(-1)!.balance);
  });
});
