/**
 * D25b trên DB thật đã migrate + fixture (không gọi AI thật: thiếu key ⇒ văn bản theo luật).
 * Kiểm: UX #1 (không làm Chưa phân bổ âm, nạp khi có tiền), #2 (áp dụng lại chỉ ghi phần chênh),
 * #4 (thẻ gợi ý đọc số hiện tại + đã áp dụng), #11 (không đề xuất dưới số đã chi), kế hoạch tháng
 * (§3), tự phân bổ sau 3 ngày + hoàn tác, tự bù chi lố (§4), tiền thừa kỳ trước là tiết kiệm.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as adv from "@/db/advisor-schema";
import * as s from "@/db/schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({ getServerEnv: () => ({}) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});

import {
  applyAllocationPlan,
  ensureMonthlyReview,
  planAllocation,
  runAdvisorAutomation,
  savePeriodPlan,
  undoAdvisorAction,
  updateAdvisorSettings,
} from "@/server/actions/advisor";
import { adjustBudget, closePeriod, setBaseAllocations } from "@/server/actions/budget";
import { createTransaction } from "@/server/actions/transactions";
import { createLoan } from "@/server/actions/loans";
import {
  getAdvisorHint,
  getAdvisorSettings,
  getPeriodPlan,
  listAdvisorActions,
} from "@/server/queries/advisor";
import { getBudgetPeriod } from "@/server/queries/budget";
import { SERVER_KEYS, writeServerValue } from "@/server/repo/server-kv";

const TODAY = "2026-12-13";
const CURRENT = "2026-11-25";
const PREVIOUS = "2026-10-25";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const setToday = (d: string) => {
  process.env.APP_FIXED_NOW = `${d}T03:00:00Z`;
};
const setAuto = (on: boolean) =>
  t.db
    .insert(adv.advisorSettings)
    .values({ id: 1, autoEnabled: on })
    .onConflictDoUpdate({ target: adv.advisorSettings.id, set: { autoEnabled: on } });

beforeAll(() => setToday(TODAY));
afterAll(() => {
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});
beforeEach(async () => {
  setToday(TODAY);
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

const budget = (anchor = CURRENT) => getBudgetPeriod({ anchor });
const goalHolds = () =>
  t.db
    .select()
    .from(s.budgetMovements)
    .where(
      and(eq(s.budgetMovements.toGoalId, FX.goals.travel), eq(s.budgetMovements.kind, "goal_hold")),
    );
async function addUnassigned(amount: number) {
  const res = await adjustBudget({
    moneyEpoch: 0,
    idempotencyKey: crypto.randomUUID(),
    periodStart: CURRENT,
    categoryId: null,
    delta: amount,
    reason: "test: có tiền vào Chưa phân bổ",
  });
  expect(res.ok).toBe(true);
}
async function planCurrent(variant: "rule_50_30_20" | "balanced" = "rule_50_30_20") {
  const res = await planAllocation({ variant, targetPeriodStart: CURRENT });
  if (!res.ok) throw new Error(JSON.stringify(res.error));
  return res.data.plan;
}
async function applyCurrent(
  plan: Awaited<ReturnType<typeof planCurrent>>,
  extra: Record<string, unknown> = {},
) {
  return applyAllocationPlan({
    moneyEpoch: 0,
    idempotencyKey: crypto.randomUUID(),
    variant: plan.variant,
    targetPeriodStart: CURRENT,
    planHash: plan.planHash,
    ...extra,
  });
}

describe("D25b P0: áp dụng phương án", () => {
  beforeEach(() => setAuto(false));

  it("#1: Chưa phân bổ = 0 ⇒ không nạp, không âm; có tiền thì nạp phần còn chờ", async () => {
    const plan = await planCurrent();
    const travel = plan.applyPreview!.goals.find((g) => g.goalId === FX.goals.travel)!;
    expect(plan.applyPreview!.unassignedAvailable).toBe(0);
    expect(travel.holdNow).toBe(0);
    expect(travel.pendingAfter).toBeGreaterThan(0);
    const res = await applyCurrent(plan);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.goalHolds).toEqual([]);
    expect(res.data.goalPending).toEqual([{ goalId: FX.goals.travel, amount: travel.target }]);
    const b = await budget();
    expect(b.unassigned.remaining).toBeGreaterThanOrEqual(0);
    expect(b.warnings.some((w) => w.message.includes("đang âm"))).toBe(false);

    // Có tiền vào Chưa phân bổ ⇒ "nạp khi có tiền" (tự động bật). Kỳ đã được tự phân bổ rồi để
    // chỉ còn việc nạp phần chờ.
    await t.db
      .insert(adv.advisorPeriodPlans)
      .values({ periodStart: CURRENT, status: "none", autoAppliedAt: Date.now() });
    await setAuto(true);
    const holdsBefore = (await goalHolds()).length;
    await addUnassigned(5_000);
    const run = await runAdvisorAutomation();
    expect(run.ok).toBe(true);
    if (!run.ok) return;
    expect(run.data.autoActions.map((a) => a.kind)).toEqual(["goal_settle"]);
    expect(run.data.autoActions[0]).toMatchObject({ amount: 5_000, undoable: true });
    expect((await goalHolds()).length).toBe(holdsBefore + 1);
    expect((await budget()).unassigned.remaining).toBe(0);
    // Không còn tiền ⇒ chạy lại không nạp thêm.
    const again = await runAdvisorAutomation();
    expect(again.ok && again.data.autoActions.some((a) => a.kind === "goal_settle")).toBe(false);
  });

  it("#2: áp dụng hai lần chỉ ghi phần chênh; số nhỏ hơn thì nhả bớt", async () => {
    await addUnassigned(100_000);
    const plan = await planCurrent();
    const want = plan.goals.find((g) => g.goal.id === FX.goals.travel)!.proposed;
    expect(want).toBeGreaterThan(0);
    const first = await applyCurrent(plan);
    expect(first.ok && first.data.goalHolds).toEqual([
      expect.objectContaining({ goalId: FX.goals.travel, amount: want }),
    ]);
    const heldAfterFirst = (await goalHolds()).length;

    // Áp dụng lại (khóa mới): phương án cho biết đã nạp, lần này nạp 0.
    const again = await planCurrent();
    const step = again.applyPreview!.goals.find((g) => g.goalId === FX.goals.travel)!;
    expect(step).toMatchObject({ alreadyHeld: want, holdNow: 0, pendingAfter: 0 });
    expect(again.applyPreview!.previouslyApplied).toMatchObject({ variant: "rule_50_30_20" });
    const second = await applyCurrent(again);
    expect(second.ok && second.data.goalHolds).toEqual([]);
    expect((await goalHolds()).length).toBe(heldAfterFirst);
    expect((await budget()).unassigned.remaining).toBe(100_000 - want);

    // Phương án không nạp quỹ (Theo mục tiêu, tiết kiệm 0) ⇒ nhả đúng phần đã nạp.
    const none = await planAllocation({
      variant: "target",
      desiredSavings: 0,
      targetPeriodStart: CURRENT,
    });
    if (!none.ok) throw new Error("plan failed");
    const third = await applyCurrent(none.data.plan, { desiredSavings: 0 });
    expect(third.ok && third.data.goalReleases).toEqual([
      expect.objectContaining({ goalId: FX.goals.travel, amount: want }),
    ]);
    expect((await budget()).unassigned.remaining).toBe(100_000);
  });

  it("#4: thẻ gợi ý đọc số hiện tại và trạng thái đã áp dụng", async () => {
    setToday("2026-11-30"); // kỳ hiện tại chưa qua nửa ⇒ kỳ đích mặc định = kỳ hiện tại
    await addUnassigned(50_000);
    const before = await getAdvisorHint();
    expect(before.applied).toBeNull();
    expect(before.plan?.targetPeriod.start).toBe(CURRENT);
    const plan = await planCurrent();
    expect((await applyCurrent(plan)).ok).toBe(true);
    const after = await getAdvisorHint();
    expect(after.applied).toMatchObject({ variant: "rule_50_30_20", periodStart: CURRENT });
    const travel = after.plan!.goals.find((g) => g.goal.id === FX.goals.travel)!;
    expect(travel.held).toBe(plan.goals.find((g) => g.goal.id === FX.goals.travel)!.proposed);
    // Hạn mức "hiện tại" trên thẻ = hạn mức thật sau áp dụng.
    const b = await budget();
    for (const l of after.plan!.categories) {
      const real = b.lines.find((x) => x.category.id === l.category.id)?.base;
      if (real !== undefined) expect(l.currentLimit).toBe(real);
    }
  });

  it("#11: kỳ đang chạy không đề xuất dưới số đã chi; mặc định nhắm kỳ kế khi đã qua quá nửa", async () => {
    const plan = await planCurrent("balanced");
    const b = await budget();
    for (const l of plan.categories) {
      const spent = b.lines.find((x) => x.category.id === l.category.id)?.spent ?? 0;
      expect(l.proposed).toBeGreaterThanOrEqual(spent);
    }
    const dining = plan.categories.find((l) => l.category.id === FX.categories.dining)!;
    expect(dining.spentSoFar).toBeGreaterThanOrEqual(36_000);
    const def = await planAllocation({});
    expect(def.ok && def.data.plan.targetPeriod.start).toBe("2026-12-25");
  });
});

describe("D25b §3 kế hoạch tháng + §4 tự phân bổ, hoàn tác", () => {
  it("đã qua quá nửa kỳ mà chưa từng tự phân bổ ⇒ không tự đổi hạn mức kỳ gần hết", async () => {
    const res = await ensureMonthlyReview();
    expect(res.ok && res.data.autoActions).toEqual([]);
    expect((await getPeriodPlan()).shouldAsk).toBe(true);
  });

  it("mặc định BẬT; quá 3 ngày chưa trả lời ⇒ tự phân bổ một lần; hoàn tác một chạm", async () => {
    setToday("2026-11-30"); // ngày thứ 6 của kỳ 25/11–24/12
    expect((await getAdvisorSettings()).autoEnabled).toBe(true);
    expect((await getPeriodPlan()).shouldAsk).toBe(true);
    const before = await budget();
    const res = await ensureMonthlyReview();
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const auto = res.data.autoActions!.find((a) => a.kind === "auto_allocate")!;
    expect(auto).toBeDefined();
    expect(auto.title).toContain("AI đã tự phân bổ");
    expect(res.data.periodPlan).toMatchObject({ status: "auto_skipped", shouldAsk: false });
    const after = await budget();
    expect(after.unassigned.remaining).toBeGreaterThanOrEqual(0);
    // Chạy lại không phân bổ thêm.
    const again = await ensureMonthlyReview();
    expect(again.ok && again.data.autoActions!.some((a) => a.kind === "auto_allocate")).toBe(false);
    expect((await listAdvisorActions()).map((a) => a.id)).toContain(auto.id);

    const undone = await undoAdvisorAction({ id: auto.id });
    expect(undone).toMatchObject({ ok: true, data: { undoable: false } });
    const restored = await budget();
    for (const l of before.lines) {
      expect(restored.lines.find((x) => x.category.id === l.category.id)?.base).toBe(l.base);
    }
    expect(await undoAdvisorAction({ id: auto.id })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
  });

  it("trả lời khoản đặc biệt ⇒ tự áp dụng lại: danh mục 'Khoản đặc biệt tháng này', không lấy từ nhu cầu", async () => {
    setToday("2026-11-30"); // kế hoạch tháng của kỳ hiện tại (chưa qua nửa)
    const before = await budget();
    const saved = await savePeriodPlan({
      moneyEpoch: 0,
      items: [
        { name: "Đám cưới bạn", maxAmount: 30_000 },
        { name: "Sửa xe", maxAmount: 20_000, categoryId: FX.categories.shopping },
      ],
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.plan).toMatchObject({ status: "answered", total: 50_000, shouldAsk: false });
    expect(saved.data.autoActions.map((a) => a.kind)).toEqual(["auto_allocate"]);
    const b = await budget();
    const special = b.lines.find((l) => l.category.name === "Khoản đặc biệt tháng này");
    expect(special?.base).toBe(30_000);
    const shoppingLine = saved.data.allocation.categories.find(
      (l) => l.category.id === FX.categories.shopping,
    )!;
    expect(shoppingLine.special).toBe(20_000);
    // Nhu cầu không bị cắt vì khoản đặc biệt.
    for (const id of [FX.categories.rent, FX.categories.groceries, FX.categories.train]) {
      const l = saved.data.allocation.categories.find((x) => x.category.id === id)!;
      expect(l.proposed).toBeGreaterThanOrEqual(
        before.lines.find((x) => x.category.id === id)!.spent,
      );
    }
    // "Không có gì đặc biệt" ⇒ hạn mức khoản đặc biệt về 0.
    const none = await savePeriodPlan({ moneyEpoch: 0, noSpecial: true });
    expect(none.ok && none.data.plan.status).toBe("none");
    const b2 = await budget();
    expect(b2.lines.find((l) => l.category.name === "Khoản đặc biệt tháng này")?.base ?? 0).toBe(0);
    // Danh mục không hợp lệ ⇒ VALIDATION.
    expect(
      await savePeriodPlan({
        moneyEpoch: 0,
        items: [{ name: "x", maxAmount: 1_000, categoryId: FX.categories.income }],
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    // Sai moneyEpoch ⇒ CONFLICT.
    expect(await savePeriodPlan({ moneyEpoch: 7, noSpecial: true })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
  });

  it("kỳ hiện tại đã qua quá nửa ⇒ kế hoạch tháng gắn kỳ kế; khoản đặc biệt hiện trong phương án mặc định", async () => {
    const NEXT = "2026-12-25";
    const asked = await getPeriodPlan();
    expect(asked).toMatchObject({ isNextPeriod: true, shouldAsk: true });
    expect(asked.period.start).toBe(NEXT);
    expect(asked.question).toContain("Kỳ tới");
    const saved = await savePeriodPlan({
      moneyEpoch: 0,
      items: [{ name: "Đám cưới bạn", maxAmount: 30_000 }],
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.plan.period.start).toBe(NEXT);
    expect(saved.data.allocation.targetPeriod.start).toBe(NEXT);
    // Bảng phân bổ mặc định (planAllocation không chỉ định kỳ) và thẻ gợi ý có khoản đặc biệt.
    const def = await planAllocation({});
    expect(def.ok && def.data.plan.targetPeriod.start).toBe(NEXT);
    expect(def.ok && def.data.plan.specialItems?.map((x) => x.name)).toEqual(["Đám cưới bạn"]);
    const hint = await getAdvisorHint();
    expect(hint.plan?.specialItems?.map((x) => x.amount)).toEqual([30_000]);
    // Tự động bật ⇒ áp dụng cho kỳ kế; kỳ hiện tại không đổi.
    expect(saved.data.autoActions.map((a) => a.kind)).toEqual(["auto_allocate"]);
    const next = await budget(NEXT);
    expect(next.lines.find((l) => l.category.name === "Khoản đặc biệt tháng này")?.base).toBe(
      30_000,
    );
    const cur = await budget();
    expect(cur.lines.find((l) => l.category.name === "Khoản đặc biệt tháng này")?.base ?? 0).toBe(
      0,
    );
    const ensure = await ensureMonthlyReview();
    expect(ensure.ok && ensure.data.periodPlan?.period.start).toBe(NEXT);
  });

  it("tắt tự động ⇒ lưu kế hoạch không tự áp dụng", async () => {
    expect((await updateAdvisorSettings({ autoEnabled: false })).ok).toBe(true);
    const saved = await savePeriodPlan({
      moneyEpoch: 0,
      items: [{ name: "Quà", maxAmount: 10_000 }],
    });
    expect(saved.ok && saved.data.autoActions).toEqual([]);
    const ensure = await ensureMonthlyReview();
    expect(ensure.ok && ensure.data.autoActions).toEqual([]);
  });
});

describe("D41: mặc định để âm trong kỳ (không tự bù)", () => {
  it("chi lố khi chưa bật tự bù ⇒ danh mục âm, không có việc AI nào", async () => {
    const shopping = (await budget()).lines.find((l) => l.category.id === FX.categories.shopping)!;
    const res = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      type: "expense",
      date: TODAY,
      accountId: FX.accounts.cash,
      amount: shopping.remaining + 5_000,
      splits: [{ categoryId: FX.categories.shopping, amount: shopping.remaining + 5_000 }],
    });
    expect(res.ok && res.data.autoActions).toBeUndefined();
    const after = (await budget()).lines.find((l) => l.category.id === FX.categories.shopping)!;
    expect(after.remaining).toBe(-5_000);
  });
});

describe("D25b §4 tự bù chi lố", () => {
  // D41: tự bù chỉ chạy khi bật rõ ràng.
  beforeEach(() => writeServerValue(t.db, SERVER_KEYS.autoRebalance, true));
  async function line(categoryId: string) {
    return (await budget()).lines.find((l) => l.category.id === categoryId)!;
  }
  async function spend(categoryId: string, amount: number) {
    return createTransaction({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      type: "expense",
      date: TODAY,
      accountId: FX.accounts.cash,
      amount,
      splits: [{ categoryId, amount }],
    });
  }

  it("vượt đáng kể ⇒ chuyển từ danh mục cùng nhóm còn dư; không lấy từ Chưa phân bổ; hoàn tác được", async () => {
    // Cho Phí giao dịch (linh hoạt) dư nhiều để làm nguồn.
    expect(
      (
        await setBaseAllocations({
          moneyEpoch: 0,
          periodStart: CURRENT,
          items: [{ categoryId: FX.categories.fees, amount: 40_000 }],
        })
      ).ok,
    ).toBe(true);
    const shopping = await line(FX.categories.shopping);
    const unassignedBefore = (await budget()).unassigned.remaining;
    const res = await spend(FX.categories.shopping, shopping.remaining + 5_000);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const act = res.data.autoActions?.[0];
    expect(act).toMatchObject({ kind: "auto_rebalance", amount: 5_000, undoable: true });
    expect(act!.title).toContain("Phí giao dịch");
    expect((await line(FX.categories.shopping)).remaining).toBe(0);
    expect((await budget()).unassigned.remaining).toBe(unassignedBefore);
    const moves = await t.db
      .select()
      .from(s.budgetMovements)
      .where(like(s.budgetMovements.reason, "AI tự bù"));
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ kind: "transfer", fromCategoryId: FX.categories.fees });

    expect((await undoAdvisorAction({ id: act!.id })).ok).toBe(true);
    expect((await line(FX.categories.shopping)).remaining).toBe(-5_000);
  });

  it("vượt nhỏ ⇒ không bù, chỉ báo", async () => {
    const shopping = await line(FX.categories.shopping);
    const res = await spend(FX.categories.shopping, shopping.remaining + 100);
    expect(res.ok && res.data.autoActions?.[0]).toMatchObject({
      kind: "rebalance_skipped",
      undoable: false,
    });
    expect(
      await t.db.select().from(s.budgetMovements).where(like(s.budgetMovements.reason, "AI tự bù")),
    ).toHaveLength(0);
  });

  it("tắt tự động ⇒ không tự bù", async () => {
    await setAuto(false);
    const shopping = await line(FX.categories.shopping);
    const res = await spend(FX.categories.shopping, shopping.remaining + 10_000);
    expect(res.ok && res.data.autoActions).toBeUndefined();
  });
});

describe("D25b tiền thừa kỳ này là tiết kiệm kỳ sau", () => {
  it("chốt kỳ (tự động bật): dư của danh mục carry về Chưa phân bổ + thu nhập chưa phân bổ; không tăng hạn mức tiêu", async () => {
    const prev = await budget(PREVIOUS);
    const currentBefore = await budget();
    const closed = await closePeriod({ periodStart: PREVIOUS });
    expect(closed.ok).toBe(true);
    if (!closed.ok) return;
    for (const r of closed.data.rollovers) {
      expect(r.destinationLabel).not.toContain(
        prev.lines.find((l) => l.category.id === r.categoryId)!.category.name + " ·",
      );
    }
    const current = await budget();
    for (const l of current.lines) {
      const was = currentBefore.lines.find((x) => x.category.id === l.category.id)!;
      expect(l.adjustedLimit).toBe(was.adjustedLimit); // không thành hạn mức tiêu
    }
    const leftover = prev.lines.reduce((acc, l) => acc + Math.max(0, l.remaining), 0);
    const overspend = prev.lines.reduce((acc, l) => acc + Math.max(0, -l.remaining), 0);
    const baseTotal = prev.lines.reduce((acc, l) => acc + l.base, 0);
    const fromIncome = Math.max(0, 280_000 - baseTotal - overspend);
    const gained = current.unassigned.adjustedLimit - currentBefore.unassigned.adjustedLimit;
    expect(gained).toBe(leftover + fromIncome);

    const plan = await planCurrent();
    expect(plan.carryoverSavings).toBe(gained);
    expect(plan.carryoverProjected).toBe(false);
    expect(plan.ratios!.carryoverPct).toBeGreaterThan(0);

    // Chốt lại (replay) không ghi trùng.
    expect((await closePeriod({ periodStart: PREVIOUS })).ok).toBe(true);
    expect((await budget()).unassigned.adjustedLimit).toBe(current.unassigned.adjustedLimit);
  });

  it("tắt tự động hoặc danh mục được giữ ⇒ chuyển dư carry như cũ", async () => {
    await updateAdvisorSettings({ keepCarryCategoryIds: [FX.categories.groceries] });
    const prev = await budget(PREVIOUS);
    const groceries = prev.lines.find((l) => l.category.id === FX.categories.groceries)!;
    expect((await closePeriod({ periodStart: PREVIOUS })).ok).toBe(true);
    const cur = (await budget()).lines.find((l) => l.category.id === FX.categories.groceries)!;
    expect(cur.rolloverIn).toBe(Math.max(0, groceries.remaining));
  });

  it("kỳ trước đã hết nhưng chưa chốt ⇒ tiền thừa dự kiến", async () => {
    const plan = await planCurrent();
    expect(plan.carryoverProjected).toBe(true);
    expect(plan.carryoverSavings ?? 0).toBeGreaterThanOrEqual(0);
  });
});

describe("D25b trả nợ trong xô 20 %", () => {
  it("khoản trả nợ đến hạn trong kỳ đích hiện trong phương án và tính trước vào 20 %", async () => {
    const NEXT = "2026-12-25";
    const res = await createLoan({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      direction: "borrowed",
      counterpartyName: "Bạn A",
      amount: 300_000,
      startDate: "2026-12-01",
      accountId: FX.accounts.bank,
      installment: { amount: 25_000, firstDueDate: "2027-01-10", intervalMonths: 1 },
    });
    expect(res.ok).toBe(true);
    const plan = await planAllocation({ targetPeriodStart: NEXT });
    if (!plan.ok) throw new Error(JSON.stringify(plan.error));
    const p = plan.data.plan;
    expect(p.debtTotal).toBe(25_000);
    expect(p.debtRepayments).toEqual([
      expect.objectContaining({ amount: 25_000, date: "2027-01-10", overdue: false }),
    ]);
    const bucket20 = Math.ceil((p.income.amount * 0.2) / 500) * 500;
    expect(p.desiredSavings).toBe(Math.max(0, bucket20 - 25_000));
    const limits = p.categories.reduce((a, l) => a + l.proposed, 0);
    const goals = p.goals.reduce((a, g) => a + g.proposed, 0);
    expect(limits + goals + p.savings + p.otherCommitments + 25_000).toBe(p.totalAllocated);
    expect(p.totalAllocated).toBeLessThanOrEqual(p.income.amount);
    expect(p.ratios?.debtPct).toBeGreaterThan(0);
    // Kỳ không có lần trả nào ⇒ không có dòng trả nợ.
    const cur = await planAllocation({ targetPeriodStart: CURRENT });
    expect(cur.ok && cur.data.plan.debtTotal).toBe(0);
  });
});
