/**
 * D39: Nhận lương trên DB thật đã migrate + fixture (lương ngày 25; hôm nay 26/12 = ngày 2 của kỳ
 * 25/12–24/01; kỳ trước 25/11–24/12 đã hết, chưa chốt). Kiểm: dồn về Tiết kiệm tự do (chốt kỳ
 * trước, nhả quỹ), phương án theo câu trả lời, áp dụng + sửa số, AI tắt → giải thích theo luật,
 * và hạn mức kỳ hiện tại ⇄ Tiết kiệm tự do.
 */
import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import * as a from "@/db/advisor-schema";
import * as s from "@/db/schema";
import { asLocalDate, type LocalDate } from "@/domain/dates";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({ getServerEnv: () => ({}) }));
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

import type { PaydayAnswers } from "@/contracts/payday";
import { adjustBudget, advanceBudget, setBaseAllocations } from "@/server/actions/budget";
import { applyPayday, explainPaydayPlan, paydaySweep, planPayday } from "@/server/actions/payday";
import { previewSavingsEffect } from "@/server/actions/savings-pool";
import { getPayday, getPaydayStatus } from "@/server/queries/payday";
import { getSavingsPool } from "@/server/queries/savings-pool";
import { computePeriodBudget } from "@/server/repo/budget";
import { insertGoalMovement } from "@/server/repo/goals";

const TODAY = asLocalDate("2026-12-26");
const A = asLocalDate("2026-12-25");
const P = asLocalDate("2026-11-25");
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const key = () => crypto.randomUUID();
const pool = async () => (await getSavingsPool()).available;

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

async function periodId(start: LocalDate) {
  const row = await t.db
    .select()
    .from(s.budgetPeriods)
    .where(eq(s.budgetPeriods.start, start))
    .get();
  return row!;
}

async function holdTravel(amount: number) {
  const pA = await periodId(A);
  await insertGoalMovement(t.db, {
    kind: "goal_hold",
    goalId: FX.goals.travel,
    periodId: pA.id,
    fromCategoryId: null,
    amount,
    reason: "test",
    idempotencyKey: key(),
  });
}

const answers = (over: Partial<PaydayAnswers> = {}): PaydayAnswers => ({
  targetPeriodStart: A,
  income: 300_000,
  savings: { mode: "amount", amount: 60_000 },
  specialItems: [{ name: "Về quê", amount: 50_000, categoryId: null }],
  adjustments: [{ categoryId: FX.categories.dining, direction: "tighten" }],
  ...over,
});

describe("D39: tiền quỹ mục tiêu không còn là tiền tự do", () => {
  it("nạp quỹ trừ khỏi Tiết kiệm tự do, tổng (gồm sổ và quỹ) giữ nguyên", async () => {
    const before = await getSavingsPool();
    await holdTravel(10_000);
    const after = await getSavingsPool();
    expect(after.breakdown.goalsHeld).toBe(before.breakdown.goalsHeld + 10_000);
    expect(after.available).toBe(before.available - 10_000);
    expect(after.totalWithBooks).toBe(before.totalWithBooks);
  });
});

describe("D39: Nhận lương", () => {
  it("trang: kỳ đích, kỳ trước chốt được, quỹ đang giữ, số sau khi dồn", async () => {
    await holdTravel(10_000);
    const vm = await getPayday();
    expect(vm.target).toEqual({ start: A, endExclusive: "2027-01-25", isNext: false });
    expect(vm.sweep.previous).toMatchObject({ start: P, closed: false, canClose: true });
    expect(vm.sweep.goals).toEqual([
      expect.objectContaining({ goalId: FX.goals.travel, held: 10_000 }),
    ]);
    expect(vm.sweep.poolAfter).toBe(vm.sweep.poolNow + 10_000);
    expect(vm.prefill.income).toBeGreaterThan(0);
    expect(vm.categories.length).toBeGreaterThan(0);
    expect((await getPaydayStatus()).due).toBe(true);
  });

  it("dồn: chốt kỳ trước, nhả quỹ về Tiết kiệm tự do; dồn lại không nhả trùng", async () => {
    await holdTravel(10_000);
    const r = await paydaySweep({
      moneyEpoch: 0,
      idempotencyKey: key(),
      targetPeriodStart: A,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.closedPrevious).toBe(true);
    expect(r.data.goalsReleased).toEqual([
      expect.objectContaining({ goalId: FX.goals.travel, amount: 10_000 }),
    ]);
    expect(r.data.poolAfter).toBe(r.data.poolBefore + 10_000);
    expect((await periodId(P)).status).toBe("closed");
    const vm = await getPayday();
    expect(vm.sweep.doneAt).not.toBeNull();
    expect(vm.sweep.goals).toEqual([]);
    expect(vm.sweep.previous?.closed).toBe(true);

    const again = await paydaySweep({ moneyEpoch: 0, idempotencyKey: key(), targetPeriodStart: A });
    expect(again).toMatchObject({ ok: true, data: { closedPrevious: false, goalsReleased: [] } });
  });

  it("phương án: cộng đủ bằng lương, khoản lớn riêng, siết đúng danh mục", async () => {
    const r = await planPayday(answers());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = r.data;
    expect(p.income).toBe(300_000);
    expect(p.desiredSavings).toBe(60_000);
    expect(p.uncategorizedSpecial).toBe(50_000);
    expect(p.limitsTotal + p.goalsTotal + p.debtTotal + p.toFreeSavings).toBe(300_000);
    expect(p.categories.find((c) => c.categoryId === FX.categories.dining)?.adjustment).toBe(
      "tighten",
    );
    const pct = await planPayday(answers({ savings: { mode: "percent", percent: 10 } }));
    expect(pct).toMatchObject({ ok: true, data: { desiredSavings: 30_000 } });

    // Kỳ đích lệch (trang cũ) → CONFLICT.
    expect(
      await planPayday(answers({ targetPeriodStart: asLocalDate("2027-01-25") })),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
  });

  it("AI tắt → giải thích theo luật", async () => {
    const r = await explainPaydayPlan(answers());
    expect(r).toMatchObject({ ok: true, data: { source: "rules" } });
    if (r.ok) expect(r.data.tips.length).toBeGreaterThan(0);
  });

  it("áp dụng: hạn mức (có số sửa), khoản lớn, đánh dấu kỳ đã trả lời, Tiết kiệm tự do khớp", async () => {
    const plan = await planPayday(answers());
    if (!plan.ok) throw new Error("plan");
    const r = await applyPayday({
      moneyEpoch: 0,
      idempotencyKey: key(),
      answers: answers(),
      edits: { categories: [{ categoryId: FX.categories.groceries, amount: 41_000 }], goals: [] },
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const pA = await periodId(A);
    const groceries = await t.db
      .select()
      .from(s.budgetAllocations)
      .where(
        and(
          eq(s.budgetAllocations.periodId, pA.id),
          eq(s.budgetAllocations.categoryId, FX.categories.groceries),
        ),
      )
      .get();
    expect(groceries?.amount).toBe(41_000);
    const planRow = await t.db
      .select()
      .from(a.advisorPeriodPlans)
      .where(eq(a.advisorPeriodPlans.periodStart, A))
      .get();
    expect(planRow?.status).toBe("answered");
    expect(planRow?.autoAppliedAt).not.toBeNull();
    expect(r.data.poolAfter).toBe(await pool());
    expect((await getPaydayStatus()).done).toBe(true);
    expect((await getPayday()).appliedAt).not.toBeNull();
  });

  it("cổng chủ sở hữu", async () => {
    state.authorized = false;
    expect(await planPayday(answers())).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED" },
    });
    await expect(getPayday()).rejects.toThrow(/login/);
  });
});

describe("D39: hạn mức kỳ hiện tại ⇄ Tiết kiệm tự do", () => {
  it("tăng hạn mức lấy từ Tiết kiệm tự do, giảm thì trả về; xem trước khớp số thật", async () => {
    const pA = await periodId(A);
    const current = await t.db
      .select()
      .from(s.budgetAllocations)
      .where(
        and(
          eq(s.budgetAllocations.periodId, pA.id),
          eq(s.budgetAllocations.categoryId, FX.categories.groceries),
        ),
      )
      .get();
    const base = current?.amount ?? 0;
    const preview = await previewSavingsEffect({
      periodStart: A,
      categoryId: FX.categories.groceries,
      delta: 5_000,
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) return;
    expect(preview.data.affects).toBe(true);
    const before = await pool();
    expect(preview.data.before).toBe(before);
    await setBaseAllocations({
      moneyEpoch: 0,
      periodStart: A,
      items: [{ categoryId: FX.categories.groceries, amount: base + 5_000 }],
    });
    expect(await pool()).toBe(preview.data.after);
    expect(preview.data.after).toBeLessThanOrEqual(before);

    await setBaseAllocations({
      moneyEpoch: 0,
      periodStart: A,
      items: [{ categoryId: FX.categories.groceries, amount: base }],
    });
    expect(await pool()).toBe(before);

    const other = await previewSavingsEffect({
      periodStart: asLocalDate("2027-01-25"),
      categoryId: FX.categories.groceries,
      delta: 5_000,
    });
    expect(other).toMatchObject({ ok: true, data: { affects: false } });
  });
});

describe("D40: bù chi lố — từ Tiết kiệm tự do hoặc trừ vào tháng sau", () => {
  it("lố rồi ứng tháng sau: Tiết kiệm tự do được trả lại phần lố; bù từ tiết kiệm: khớp xem trước", async () => {
    const pA = await periodId(A);
    const g = FX.categories.groceries;
    const line = (await computePeriodBudget(t.db, pA)).lines.find((l) => l.categoryId === g)!;
    const spend = Math.max(0, line.remaining) + 6_000;
    const txId = "tx_payday_overspend";
    await t.db.insert(s.transactions).values({
      id: txId,
      type: "expense",
      date: TODAY,
      amount: spend,
      accountId: FX.accounts.card,
      merchant: "Siêu thị lớn",
    });
    await t.db
      .insert(s.transactionSplits)
      .values({ transactionId: txId, categoryId: g, amount: spend });
    const over = (await computePeriodBudget(t.db, pA)).lines.find((l) => l.categoryId === g)!;
    expect(over.remaining).toBe(-6_000);

    const pv = await previewSavingsEffect({
      periodStart: A,
      categoryId: g,
      delta: 6_000,
      source: "next_period",
    });
    if (!pv.ok) throw new Error("preview");
    expect(pv.data.after).toBeGreaterThanOrEqual(pv.data.before);
    const adv = await advanceBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      toPeriodStart: A,
      toCategoryId: g,
      fromPeriodStart: asLocalDate("2027-01-25"),
      fromCategoryId: g,
      amount: 6_000,
      reason: "Tháng này tiêu, tháng sau nhịn",
    });
    expect(adv.ok).toBe(true);
    expect(await pool()).toBe(pv.data.after);
    expect(
      (await getSavingsPool()).breakdown.currentPeriod?.advancedFromNext,
    ).toBeGreaterThanOrEqual(6_000);

    const pv2 = await previewSavingsEffect({ periodStart: A, categoryId: g, delta: 1_000 });
    if (!pv2.ok) throw new Error("preview2");
    const adj = await adjustBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      periodStart: A,
      categoryId: g,
      delta: 1_000,
      reason: "Bù chi lố từ Tiết kiệm tự do",
    });
    expect(adj.ok).toBe(true);
    expect(await pool()).toBe(pv2.data.after);
  });
});

describe("D41: chi lố kỳ trước để âm tới kỳ lương, Nhận lương hỏi bù từ đâu", () => {
  it("chọn trừ vào tháng này: lưu khi dồn, hiện trong phương án, trừ một lần khi áp dụng", async () => {
    const pP = await periodId(P);
    const g = FX.categories.groceries;
    const line = (await computePeriodBudget(t.db, pP)).lines.find((l) => l.categoryId === g)!;
    const spend = Math.max(0, line.remaining) + 7_000;
    const over = spend - line.remaining;
    await t.db.insert(s.transactions).values({
      id: "tx_prev_overspend",
      type: "expense",
      date: asLocalDate("2026-12-20"),
      amount: spend,
      accountId: FX.accounts.card,
      merchant: "Siêu thị",
    });
    await t.db
      .insert(s.transactionSplits)
      .values({ transactionId: "tx_prev_overspend", categoryId: g, amount: spend });

    const vm = await getPayday();
    expect(vm.sweep.previous?.overspent).toContainEqual(
      expect.objectContaining({ categoryId: g, amount: over }),
    );

    const sw = await paydaySweep({
      moneyEpoch: 0,
      idempotencyKey: key(),
      targetPeriodStart: A,
      overspent: [{ categoryId: g, mode: "next" }],
    });
    expect(sw).toMatchObject({
      ok: true,
      data: { deductions: [{ categoryId: g, amount: over }] },
    });
    expect((await getPayday()).sweep.deductions).toEqual([
      expect.objectContaining({ categoryId: g, amount: over }),
    ]);

    const plan = await planPayday(answers());
    expect(plan.ok && plan.data.categories.find((c) => c.categoryId === g)?.overspendDeduct).toBe(
      over,
    );

    const applied = await applyPayday({ moneyEpoch: 0, idempotencyKey: key(), answers: answers() });
    expect(applied).toMatchObject({ ok: true, data: { overspendDeducted: over } });
    // Áp dụng lại: không trừ lặp.
    const again = await applyPayday({ moneyEpoch: 0, idempotencyKey: key(), answers: answers() });
    expect(again).toMatchObject({ ok: true, data: { overspendDeducted: 0 } });
    const moves = await t.db
      .select()
      .from(s.budgetMovements)
      .where(eq(s.budgetMovements.reason, "Trừ chi lố tháng trước (tháng này nhịn)"));
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ kind: "adjustment", amount: over, fromCategoryId: g });
  });
});
