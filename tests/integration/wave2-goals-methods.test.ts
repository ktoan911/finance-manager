/**
 * Backend Đợt 2 (B): quỹ mục tiêu, phương pháp ngân sách + mẫu, Kakeibo, chuyển dư `to_goal`.
 * Action/query thật trên DB libSQL đã migrate + fixture; auth được mock (D8).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as p from "@/db/planning-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  getDbCalls: 0,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({
  getDb: vi.fn(async () => {
    state.getDbCalls += 1;
    return state.db;
  }),
}));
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

import * as budgetActions from "@/server/actions/budget";
import * as goalsActions from "@/server/actions/goals";
import * as methodsActions from "@/server/actions/budget-methods";
import * as kakeiboActions from "@/server/actions/kakeibo";
import * as settingsActions from "@/server/actions/settings";
import * as txActions from "@/server/actions/transactions";
import * as goalsQueries from "@/server/queries/goals";
import * as methodsQueries from "@/server/queries/budget-methods";
import * as kakeiboQueries from "@/server/queries/kakeibo";
import { requireOwner, requireOwnerForAction } from "@/server/auth/require-owner";
import { budgetRepo, periodsRepo } from "@/server/repo";
import * as goalsRepo from "@/server/repo/goals";
import { lineFor } from "@/domain/budget";

const TODAY = "2026-12-13";
const A = "2026-11-25";
const P = "2026-10-25";
const C = "2027-01-25"; // kỳ sau B, chưa tạo
const GOAL = FX.goals.travel;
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
  state.getDbCalls = 0;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

type R<T> =
  | { ok: true; data: T; replayed?: boolean }
  | { ok: false; error: { code: string; message: string; fieldErrors?: Record<string, string[]> } };
function must<T>(r: R<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}
const held = () => goalsRepo.heldOf(t.db, GOAL);
const movementCount = async () => (await t.db.select().from(s.budgetMovements)).length;

// ---------------------------------------------------------------------------
// D8
// ---------------------------------------------------------------------------

const exported = (mods: Record<string, Record<string, unknown>>) =>
  Object.entries(mods).flatMap(([mod, exports]) =>
    Object.entries(exports)
      .filter(([, v]) => typeof v === "function")
      .map(([name, fn]) => [`${mod}.${name}`, fn as (arg?: unknown) => Promise<unknown>] as const),
  );

describe("D8: chưa đăng nhập bị chặn trước khi chạm DB", () => {
  const actions = exported({ goalsActions, methodsActions, kakeiboActions });
  const queries = exported({ goalsQueries, methodsQueries, kakeiboQueries });
  it("đủ export", () => {
    expect(actions.length).toBe(11);
    expect(queries.length).toBe(4);
  });
  it.each(actions)("%s → UNAUTHORIZED", async (_n, fn) => {
    state.authorized = false;
    const before = vi.mocked(requireOwnerForAction).mock.calls.length;
    expect(await fn({})).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(vi.mocked(requireOwnerForAction).mock.calls.length).toBe(before + 1);
    expect(state.getDbCalls).toBe(0);
  });
  it.each(queries)("%s → chuyển hướng", async (_n, fn) => {
    state.authorized = false;
    const before = vi.mocked(requireOwner).mock.calls.length;
    await expect(fn({ goalId: GOAL })).rejects.toThrow(/NEXT_REDIRECT/);
    expect(vi.mocked(requireOwner).mock.calls.length).toBe(before + 1);
    expect(state.getDbCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Quỹ mục tiêu
// ---------------------------------------------------------------------------

describe("quỹ mục tiêu", () => {
  it("W2-5: lịch góp đếm kỳ theo D4c (kỳ đã lưu + lịch mới có kỳ chuyển tiếp), không theo payDay mới", async () => {
    must(
      await goalsActions.updateGoal({
        moneyEpoch: 0,
        id: GOAL,
        targetAmount: 50_000,
        targetDate: "2027-03-24",
      }),
    );
    const before = (await goalsQueries.getGoalDetail({ goalId: GOAL })).goal.contributionPlan;
    expect(before.map((x) => x.period.start)).toEqual([
      A,
      "2026-12-25",
      "2027-01-25",
      "2027-02-25",
    ]);
    must(await settingsActions.updateSettings({ moneyEpoch: 0, payDay: 10 }));
    const after = (await goalsQueries.getGoalDetail({ goalId: GOAL })).goal.contributionPlan;
    // A, B đã lưu giữ mốc; kỳ chuyển tiếp 25/01–09/02; rồi theo ngày 10.
    expect(after.map((x) => [x.period.start, x.period.endExclusive])).toEqual([
      [A, "2026-12-25"],
      ["2026-12-25", "2027-01-25"],
      ["2027-01-25", "2027-02-10"],
      ["2027-02-10", "2027-03-10"],
      ["2027-03-10", "2027-04-10"],
    ]);
    expect(after.reduce((x, y) => x + y.amount, 0)).toBe(50_000);
    expect(after.map((x) => x.amount)).toEqual([10_000, 10_000, 10_000, 10_000, 10_000]);
  });

  it("W2-4: sửa khoản chi nhỏ hơn số đã liên kết → quỹ chỉ bị trừ số thực chi; xóa → trả lại", async () => {
    must(
      await goalsActions.holdToGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 20_000,
      }),
    );
    const tx = must(
      await txActions.createTransaction({
        moneyEpoch: 0,
        type: "expense",
        idempotencyKey: key(),
        date: "2026-12-12",
        accountId: FX.accounts.bank,
        amount: 5_000,
        splits: [{ categoryId: FX.categories.shopping, amount: 5_000 }],
      }),
    ).transaction;
    must(
      await goalsActions.linkGoalSpending({
        moneyEpoch: 0,
        goalId: GOAL,
        transactionId: tx.id,
        amount: 5_000,
      }),
    );
    expect(await held()).toBe(15_000);
    must(
      await txActions.updateTransaction({
        moneyEpoch: 0,
        id: tx.id,
        type: "expense",
        date: "2026-12-12",
        accountId: FX.accounts.bank,
        amount: 2_000,
        splits: [{ categoryId: FX.categories.shopping, amount: 2_000 }],
      }),
    );
    expect(await held()).toBe(18_000);
    must(await txActions.deleteTransaction({ id: tx.id }));
    expect(await held()).toBe(20_000);
    expect((await goalsQueries.getGoalsList()).totalHeld).toBe(20_000);
  });

  it("CRUD + danh sách/chi tiết", async () => {
    const g = must(
      await goalsActions.createGoal({
        moneyEpoch: 0,
        name: "Dự phòng",
        targetAmount: 30_000,
        targetDate: "2027-03-24",
      }),
    );
    expect(g).toMatchObject({ name: "Dự phòng", held: 0, progressPct: 0, archived: false });
    expect(g.contributionPlan.map((x) => x.amount).reduce((a, b) => a + b, 0)).toBe(30_000);
    expect(g.contributionPlan).toHaveLength(4); // 25/11, 25/12, 25/01, 25/02 → chứa 24/03
    const u = must(
      await goalsActions.updateGoal({
        moneyEpoch: 0,
        id: g.id,
        name: "Quỹ dự phòng",
        targetDate: null,
      }),
    );
    expect(u).toMatchObject({ name: "Quỹ dự phòng", targetDate: null, contributionPlan: [] });
    const list = await goalsQueries.getGoalsList();
    expect(list.goals.map((x) => x.name)).toEqual(["Quỹ du lịch", "Quỹ dự phòng"]);
    const bad = await goalsActions.createGoal({ moneyEpoch: 0, name: "", targetAmount: 0 });
    expect(bad).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    await expect(goalsQueries.getGoalDetail({ goalId: "nope" })).rejects.toThrow(/quỹ/);
  });

  it("nạp từ Chưa phân bổ: dryRun không ghi, gửi lại cùng key chỉ một lần, song song vẫn một lần", async () => {
    const k = key();
    const input = {
      idempotencyKey: k,
      goalId: GOAL,
      periodStart: A,
      amount: 10_000,
      reason: "Nạp",
    };
    const n0 = await movementCount();
    const dry = must(await goalsActions.holdToGoal({ moneyEpoch: 0, ...input, dryRun: true }));
    expect(dry).toMatchObject({ heldBefore: 0, heldAfter: 10_000, movementId: null });
    expect(dry.availableAfter).toBe(dry.availableBefore - 10_000);
    expect(await movementCount()).toBe(n0);

    const [r1, r2] = await Promise.all([
      goalsActions.holdToGoal({ moneyEpoch: 0, ...input }),
      goalsActions.holdToGoal({ moneyEpoch: 0, ...input }),
    ]);
    const d1 = must(r1);
    must(r2);
    expect([r1, r2].filter((r) => r.ok && r.replayed)).toHaveLength(1);
    const r3 = await goalsActions.holdToGoal({ moneyEpoch: 0, ...input });
    expect(r3).toMatchObject({ ok: true, replayed: true });
    expect(await held()).toBe(10_000);
    expect(await movementCount()).toBe(n0 + 1);
    expect(d1.goal.held).toBe(10_000);

    // D14.1: nằm ở cột Chuyển ra của Chưa phân bổ kỳ A.
    const period = (await periodsRepo.findPeriodContainingDate(t.db, A))!;
    const comp = await budgetRepo.computePeriodBudget(t.db, period);
    expect(lineFor(comp, null).transferOut).toBe(10_000);

    // Cùng key, khác nội dung → CONFLICT.
    expect(await goalsActions.holdToGoal({ moneyEpoch: 0, ...input, amount: 9_000 })).toMatchObject(
      {
        ok: false,
        error: { code: "CONFLICT" },
      },
    );
  });

  it("nguồn không đủ / rút quá số giữ → VALIDATION kèm số tối đa; rút về Chưa phân bổ", async () => {
    const tooMuch = await goalsActions.holdToGoal({
      moneyEpoch: 0,
      idempotencyKey: key(),
      goalId: GOAL,
      periodStart: A,
      amount: 900_000_000,
    });
    expect(tooMuch).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(!tooMuch.ok && tooMuch.error.fieldErrors?.amount?.[0]).toMatch(/^Tối đa ¥/);

    const fromCat = await goalsActions.holdToGoal({
      moneyEpoch: 0,
      idempotencyKey: key(),
      goalId: GOAL,
      periodStart: A,
      fromCategoryId: FX.categories.groceries,
      amount: 999_999,
    });
    expect(fromCat).toMatchObject({ ok: false, error: { code: "VALIDATION" } });

    must(
      await goalsActions.holdToGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 8_000,
      }),
    );
    const over = await goalsActions.releaseFromGoal({
      moneyEpoch: 0,
      idempotencyKey: key(),
      goalId: GOAL,
      periodStart: A,
      amount: 8_001,
    });
    expect(over).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { amount: ["Tối đa ¥8.000"] } },
    });
    const rel = must(
      await goalsActions.releaseFromGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 3_000,
      }),
    );
    expect(rel).toMatchObject({ heldBefore: 8_000, heldAfter: 5_000 });
    expect(rel.availableAfter).toBe(rel.availableBefore + 3_000);

    const detail = await goalsQueries.getGoalDetail({ goalId: GOAL });
    expect(detail.history.map((h) => [h.kind, h.amount, h.heldAfter])).toEqual([
      ["release", -3_000, 5_000],
      ["hold", 8_000, 8_000],
    ]);
  });

  it("kỳ đã chốt không nhận nạp/rút; quỹ lưu trữ không nhận nạp", async () => {
    must(await budgetActions.closePeriod({ periodStart: P }));
    expect(
      await goalsActions.holdToGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: P,
        amount: 1,
      }),
    ).toMatchObject({ ok: false, error: { code: "PERIOD_CLOSED" } });
    must(await goalsActions.archiveGoal({ id: GOAL }));
    expect(
      await goalsActions.holdToGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 1,
      }),
    ).toMatchObject({ ok: false, error: { code: "ARCHIVED" } });
    expect((await goalsQueries.getGoalsList({ filter: "archived" })).goals).toHaveLength(1);
  });

  it("chi bằng tiền quỹ giảm số giữ đúng một lần; lưu trữ cần quỹ về 0", async () => {
    must(
      await goalsActions.holdToGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 20_000,
      }),
    );
    const expense = (
      await t.db.select().from(s.transactions).where(eq(s.transactions.type, "expense"))
    ).find((x) => x.amount >= 1_000 && x.deletedAt === null)!;
    const link = { goalId: GOAL, transactionId: expense.id, amount: 1_000 };
    expect(must(await goalsActions.linkGoalSpending({ moneyEpoch: 0, ...link })).held).toBe(19_000);
    expect(await goalsActions.linkGoalSpending({ moneyEpoch: 0, ...link })).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(await held()).toBe(19_000);
    expect(
      await goalsActions.linkGoalSpending({ moneyEpoch: 0, ...link, amount: 500 }),
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    const income = (
      await t.db.select().from(s.transactions).where(eq(s.transactions.type, "income"))
    )[0]!;
    expect(
      await goalsActions.linkGoalSpending({
        moneyEpoch: 0,
        goalId: GOAL,
        transactionId: income.id,
        amount: 1,
      }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });

    expect(await goalsActions.archiveGoal({ id: GOAL })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    expect(
      must(await goalsActions.unlinkGoalSpending({ goalId: GOAL, transactionId: expense.id })).held,
    ).toBe(20_000);
    must(
      await goalsActions.releaseFromGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: 20_000,
      }),
    );
    expect(must(await goalsActions.archiveGoal({ id: GOAL })).archived).toBe(true);
    expect(must(await goalsActions.archiveGoal({ id: GOAL, archived: false })).archived).toBe(
      false,
    );
  });

  it("chuyển dư to_goal khi chốt kỳ ghi vào quỹ đúng một lần; danh mục nguồn chặn lưu trữ quỹ", async () => {
    const pPeriod = (await periodsRepo.findPeriodContainingDate(t.db, P))!;
    const pComp = await budgetRepo.computePeriodBudget(t.db, pPeriod);
    const source = pComp.lines.find((l) => l.remaining > 0)!.categoryId!;
    await t.db
      .update(s.categories)
      .set({ rolloverPolicy: "to_goal", rolloverGoalId: GOAL })
      .where(eq(s.categories.id, source));
    const closed = must(await budgetActions.closePeriod({ periodStart: P }));
    const r = closed.rollovers.find((x) => x.categoryId === source);
    expect(r?.destinationLabel).toBe("Quỹ du lịch");
    const after1 = await held();
    expect(after1).toBe(r!.amount);
    must(await budgetActions.closePeriod({ periodStart: P }));
    expect(await held()).toBe(after1);
    const detail = await goalsQueries.getGoalDetail({ goalId: GOAL });
    expect(detail.history[0]).toMatchObject({ kind: "rollover", amount: after1 });
    expect(detail.rolloverSourceCategories.map((c) => c.id)).toEqual([source]);
    must(
      await goalsActions.releaseFromGoal({
        moneyEpoch: 0,
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: A,
        amount: after1,
      }),
    );
    expect(await goalsActions.archiveGoal({ id: GOAL })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
  });
});

// ---------------------------------------------------------------------------
// Phương pháp ngân sách
// ---------------------------------------------------------------------------

describe("phương pháp ngân sách và mẫu", () => {
  const travelSetup = async () => {
    must(
      await goalsActions.updateGoal({
        moneyEpoch: 0,
        id: GOAL,
        targetAmount: 60_000,
        targetDate: "2027-02-01",
      }),
    );
  };
  const methods = ["pay_yourself_first", "sinking_fund", "envelope"] as const;
  const configs = [
    {
      method: "pay_yourself_first" as const,
      params: {
        version: 1 as const,
        basis: "unassigned" as const,
        funds: [{ goalId: GOAL, amount: 30_000 }],
      },
    },
    { method: "sinking_fund" as const, params: { version: 1 as const, goalIds: [GOAL] } },
    {
      method: "envelope" as const,
      params: {
        version: 1 as const,
        envelopes: [{ categoryId: FX.categories.dining, limit: 35_000 }],
      },
    },
  ];

  it("lưu cấu hình và đọc lại kèm thu nhập cơ sở D13.2", async () => {
    must(
      await methodsActions.saveBudgetMethodConfig({ moneyEpoch: 0, ...configs[0]!, enabled: true }),
    );
    const vm = await methodsQueries.getBudgetMethodConfig({ periodStart: A });
    expect(vm.configs).toHaveLength(6);
    const pyf = vm.configs.find((c) => c.method === "pay_yourself_first")!;
    expect(pyf).toMatchObject({ enabled: true, config: configs[0] });
    expect(vm.configs.find((c) => c.method === "kakeibo")).toMatchObject({
      enabled: false,
      updatedAt: null,
    });
    // Lương đã ghi 280.000 + khoản thu đã xác nhận 3.000 (chưa nhận) → lẫn lộn.
    expect(vm.income).toMatchObject({ amount: 283_000, source: "mixed" });
    expect(vm.period).toMatchObject({ start: A, status: "open" });
  });

  it("xem trước không ghi; xung đột cùng quỹ phải chọn; áp dụng idempotent, giữ quỹ một lần", async () => {
    await travelSetup();
    const n0 = await movementCount();
    const pv = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: [...methods],
        configs,
      }),
    );
    expect(await movementCount()).toBe(n0);
    const travel = pv.rows.filter((r) => r.key === `goal:${GOAL}`);
    expect(travel).toHaveLength(1);
    expect(travel[0]!.status).toBe("conflict"); // 30.000 vs 60.000/3 = 20.000
    expect(pv.canApply).toBe(false);
    expect(pv.conflictCount).toBe(1);

    const resolutions = { [`goal:${GOAL}`]: { method: "sinking_fund" as const } };
    const ok = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: [...methods],
        configs,
        resolutions,
      }),
    );
    expect(ok.canApply).toBe(true);
    expect(ok.rows.find((r) => r.key === `goal:${GOAL}`)).toMatchObject({
      before: 0,
      after: 20_000,
      delta: 20_000,
    });
    expect(ok.rows.find((r) => r.key === `category:${FX.categories.dining}`)).toMatchObject({
      before: 30_000,
      after: 35_000,
    });
    expect(ok.unassignedAfter).toBe(ok.unassignedBefore - 25_000);

    // Áp dụng với hash cũ (bản có xung đột) → CONFLICT.
    expect(
      await methodsActions.applyBudgetTemplate({
        moneyEpoch: 0,
        periodStart: A,
        methods: [...methods],
        configs,
        resolutions,
        idempotencyKey: key(),
        previewHash: pv.previewHash,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    const k = key();
    const req = {
      periodStart: A,
      methods: [...methods],
      configs,
      resolutions,
      idempotencyKey: k,
      previewHash: ok.previewHash,
    };
    const [a1, a2] = await Promise.all([
      methodsActions.applyBudgetTemplate({ moneyEpoch: 0, ...req }),
      methodsActions.applyBudgetTemplate({ moneyEpoch: 0, ...req }),
    ]);
    const res = must(a1);
    must(a2);
    expect([a1, a2].filter((r) => r.ok && r.replayed)).toHaveLength(1);
    expect(res).toMatchObject({
      periodStart: A,
      changedCount: 2,
      unassignedAfter: ok.unassignedAfter,
    });
    expect(await methodsActions.applyBudgetTemplate({ moneyEpoch: 0, ...req })).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect(await t.db.select().from(p.budgetTemplateApplications)).toHaveLength(1);
    expect(await t.db.select().from(p.budgetTemplateApplicationItems)).toHaveLength(2);
    expect(await held()).toBe(20_000);
    expect(await movementCount()).toBe(n0 + 1);

    // Bất biến: xem trước lại thấy số chưa phân bổ mới = số "sau" đã áp dụng; quỹ đã đủ mốc kỳ này.
    const again = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: [...methods],
        configs,
        resolutions,
      }),
    );
    expect(again.unassignedBefore).toBe(ok.unassignedAfter);
    expect(again.rows.find((r) => r.key === `goal:${GOAL}`)).toMatchObject({ before: 20_000 });
    const sinkingOnly = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: ["sinking_fund"],
        configs,
      }),
    );
    expect(sinkingOnly.changedCount).toBe(0);

    const detail = await goalsQueries.getGoalDetail({ goalId: GOAL });
    expect(detail.history[0]).toMatchObject({ kind: "template", amount: 20_000 });
  });

  it("lỗi giữa chừng → rollback toàn bộ (không có lịch sử áp dụng, không movement)", async () => {
    await travelSetup();
    const cfg = [
      configs[0]!,
      {
        method: "envelope" as const,
        params: {
          version: 1 as const,
          envelopes: [{ categoryId: FX.categories.fees, limit: 5_000 }],
        },
      },
    ];
    const pv = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: ["pay_yourself_first", "envelope"],
        configs: cfg,
      }),
    );
    expect(pv.canApply).toBe(true);
    // Lưu trữ danh mục sau khi xem trước (hạn mức cơ bản không đổi nên hash vẫn khớp).
    await t.db
      .update(s.categories)
      .set({ archivedAt: Date.now() })
      .where(eq(s.categories.id, FX.categories.fees));
    const n0 = await movementCount();
    const res = await methodsActions.applyBudgetTemplate({
      moneyEpoch: 0,
      periodStart: A,
      methods: ["pay_yourself_first", "envelope"],
      configs: cfg,
      idempotencyKey: key(),
      previewHash: pv.previewHash,
    });
    expect(res).toMatchObject({ ok: false, error: { code: "ARCHIVED" } });
    expect(await t.db.select().from(p.budgetTemplateApplications)).toHaveLength(0);
    expect(await movementCount()).toBe(n0);
    expect(await held()).toBe(0);
  });

  it("dữ liệu đổi sau xem trước → CONFLICT; kỳ đã chốt → PERIOD_CLOSED", async () => {
    const cfg = [configs[2]!];
    const pv = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: ["envelope"],
        configs: cfg,
      }),
    );
    must(
      await budgetActions.setBaseAllocations({
        moneyEpoch: 0,
        periodStart: A,
        items: [{ categoryId: FX.categories.dining, amount: 31_000 }],
      }),
    );
    expect(
      await methodsActions.applyBudgetTemplate({
        moneyEpoch: 0,
        periodStart: A,
        methods: ["envelope"],
        configs: cfg,
        idempotencyKey: key(),
        previewHash: pv.previewHash,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    must(await budgetActions.closePeriod({ periodStart: P }));
    const closed = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: P,
        methods: ["envelope"],
        configs: cfg,
      }),
    );
    expect(closed.canApply).toBe(false);
    expect(closed.issues.map((i) => i.code)).toContain("period_closed");
    expect(
      await methodsActions.applyBudgetTemplate({
        moneyEpoch: 0,
        periodStart: P,
        methods: ["envelope"],
        configs: cfg,
        idempotencyKey: key(),
        previewHash: closed.previewHash,
      }),
    ).toMatchObject({ ok: false, error: { code: "PERIOD_CLOSED" } });
  });

  it("kỳ chưa tạo: xem trước theo hạn mức mặc định, áp dụng tạo kỳ (D6a) trong cùng transaction", async () => {
    const cfg = [
      {
        method: "envelope" as const,
        params: {
          version: 1 as const,
          envelopes: [{ categoryId: FX.categories.dining, limit: 25_000 }],
        },
      },
    ];
    const pv = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: C,
        methods: ["envelope"],
        configs: cfg,
      }),
    );
    expect(pv).toMatchObject({ requiresPeriodCreation: true, period: { status: "not_created" } });
    expect(await t.db.select().from(s.budgetPeriods)).toHaveLength(3);
    const res = must(
      await methodsActions.applyBudgetTemplate({
        moneyEpoch: 0,
        periodStart: C,
        methods: ["envelope"],
        configs: cfg,
        idempotencyKey: key(),
        previewHash: pv.previewHash,
      }),
    );
    expect(res.periodStart).toBe(C);
    const period = (await periodsRepo.findPeriodContainingDate(t.db, C))!;
    const alloc = await t.db
      .select()
      .from(s.budgetAllocations)
      .where(eq(s.budgetAllocations.periodId, period.id));
    expect(alloc.find((a) => a.categoryId === FX.categories.dining)?.amount).toBe(25_000);
    expect(alloc.find((a) => a.categoryId === FX.categories.rent)?.amount).toBe(85_000);
  });

  it("50/30/20 tỷ lệ sai → VALIDATION ở Zod; nhóm tính trên thu nhập cơ sở", async () => {
    const bad = await methodsActions.previewBudgetTemplate({
      periodStart: A,
      methods: ["fifty_thirty_twenty"],
      configs: [
        {
          method: "fifty_thirty_twenty",
          params: { version: 1, ratios: { needs: 50, wants: 30, savings: 10 }, assignments: [] },
        },
      ],
    });
    expect(bad).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    const pv = must(
      await methodsActions.previewBudgetTemplate({
        periodStart: A,
        methods: ["fifty_thirty_twenty"],
        configs: [
          {
            method: "fifty_thirty_twenty",
            params: { version: 1, ratios: { needs: 60, wants: 20, savings: 20 }, assignments: [] },
          },
        ],
      }),
    );
    const details = pv.methodDetails[0]!.details as {
      groups: { amount: number }[];
      provisional: boolean;
    };
    expect(details.groups.map((g) => g.amount)).toEqual([169_800, 56_600, 56_600]);
    expect(details.provisional).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Kakeibo
// ---------------------------------------------------------------------------

describe("kakeibo", () => {
  it("đọc, lưu nháp, lưu ghi chú, chặn bản rỗng và sửa chồng; ghi được kỳ đã chốt", async () => {
    const vm0 = await kakeiboQueries.getKakeiboReflection({ periodStart: A });
    expect(vm0).toMatchObject({ status: null, closingNote: "", updatedAt: null });
    expect(vm0.questions.map((q) => q.id)).toEqual([
      "available",
      "save",
      "spent_on",
      "change_next",
    ]);
    expect(vm0.figures.income).toBe(280_000);
    expect(vm0.figures.spent).toBeGreaterThan(0);

    const draft = must(
      await kakeiboActions.saveReflection({
        moneyEpoch: 0,
        periodStart: A,
        answers: { save: " 30.000 " },
      }),
    );
    expect(draft).toMatchObject({ status: "draft" });
    expect(draft.questions.find((q) => q.id === "save")?.answer).toBe("30.000");
    expect(
      await kakeiboActions.saveReflection({ moneyEpoch: 0, periodStart: A, status: "final" }),
    ).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    const final = must(
      await kakeiboActions.saveReflection({
        moneyEpoch: 0,
        periodStart: A,
        answers: { save: "30.000" },
        closingNote: "Ít ăn ngoài hơn",
        status: "final",
        expectedUpdatedAt: draft.updatedAt!,
      }),
    );
    expect(final).toMatchObject({ status: "final", closingNote: "Ít ăn ngoài hơn" });
    expect(
      await kakeiboActions.saveReflection({
        moneyEpoch: 0,
        periodStart: A,
        closingNote: "x",
        expectedUpdatedAt: draft.updatedAt!,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await t.db.select().from(p.periodReflections)).toHaveLength(1);

    must(await budgetActions.closePeriod({ periodStart: P }));
    expect(
      must(
        await kakeiboActions.saveReflection({
          moneyEpoch: 0,
          periodStart: P,
          closingNote: "Kỳ trước ổn",
        }),
      ).period.status,
    ).toBe("closed");
    expect(
      await kakeiboActions.saveReflection({ moneyEpoch: 0, periodStart: C, closingNote: "?" }),
    ).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });
});
