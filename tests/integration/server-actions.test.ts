/**
 * Query/action thật trên DB libSQL đã migrate + fixture, auth được mock (D8).
 * - Mọi export của src/server/actions|queries gọi cổng chủ sở hữu TRƯỚC khi chạm DB.
 * - Luồng chính đi qua action: ca bắt buộc D6, dryRun, gửi lại, song song, chốt kỳ, cờ xem lại.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as planning from "@/db/planning-schema";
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

import * as accountsActions from "@/server/actions/accounts";
import * as automationActions from "@/server/actions/automation";
import * as automationQueries from "@/server/queries/automation";
import * as budgetActions from "@/server/actions/budget";
import * as categoriesActions from "@/server/actions/categories";
import * as plannedActions from "@/server/actions/planned";
import * as settingsActions from "@/server/actions/settings";
import * as transactionsActions from "@/server/actions/transactions";
import * as accountsQueries from "@/server/queries/accounts";
import * as budgetQueries from "@/server/queries/budget";
import * as cashflowQueries from "@/server/queries/cashflow";
import * as overviewQueries from "@/server/queries/overview";
import * as referenceQueries from "@/server/queries/reference";
import * as settingsQueries from "@/server/queries/settings";
import * as transactionsQueries from "@/server/queries/transactions";
import { requireOwner, requireOwnerForAction } from "@/server/auth/require-owner";

const TODAY = "2026-12-13";
const A = "2026-11-25"; // kỳ hiện tại
const B = "2026-12-25"; // kỳ kế
const P = "2026-10-25"; // kỳ trước (đã kết thúc, chưa chốt)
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

// ---------------------------------------------------------------------------
// D8: cổng chủ sở hữu ở mọi export
// ---------------------------------------------------------------------------

const ACTION_MODULES = {
  accountsActions,
  automationActions,
  budgetActions,
  categoriesActions,
  plannedActions,
  settingsActions,
  transactionsActions,
};
const QUERY_MODULES = {
  accountsQueries,
  automationQueries,
  budgetQueries,
  cashflowQueries,
  overviewQueries,
  referenceQueries,
  settingsQueries,
  transactionsQueries,
};

const exportedFunctions = (mods: Record<string, Record<string, unknown>>) =>
  Object.entries(mods).flatMap(([mod, exports]) =>
    Object.entries(exports)
      .filter(([, v]) => typeof v === "function")
      .map(([name, fn]) => [`${mod}.${name}`, fn as (arg?: unknown) => Promise<unknown>] as const),
  );

describe("D8: mọi action/query gọi requireOwner trước khi chạm DB", () => {
  const actions = exportedFunctions(ACTION_MODULES);
  const queries = exportedFunctions(QUERY_MODULES);

  it("có đủ export để quét", () => {
    expect(actions.length).toBeGreaterThanOrEqual(25);
    expect(queries.length).toBeGreaterThanOrEqual(9);
  });

  it.each(actions)("%s: chưa đăng nhập → UNAUTHORIZED, không đọc DB", async (_name, fn) => {
    state.authorized = false;
    const calls = vi.mocked(requireOwnerForAction).mock.calls.length;
    const res = (await fn({})) as { ok: boolean; error?: { code: string } };
    expect(res).toEqual({ ok: false, error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" } });
    expect(vi.mocked(requireOwnerForAction).mock.calls.length).toBe(calls + 1);
    expect(state.getDbCalls).toBe(0);
  });

  it.each(queries)("%s: chưa đăng nhập → chuyển hướng, không đọc DB", async (_name, fn) => {
    state.authorized = false;
    const calls = vi.mocked(requireOwner).mock.calls.length;
    await expect(fn(undefined)).rejects.toThrow(/NEXT_REDIRECT/);
    expect(vi.mocked(requireOwner).mock.calls.length).toBe(calls + 1);
    expect(state.getDbCalls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Query đọc DB thật
// ---------------------------------------------------------------------------

describe("query", () => {
  it("Tổng quan: Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000; ba chỉ số tách riêng", async () => {
    const vm = await overviewQueries.getOverview();
    expect(vm.advanceSummary).toMatchObject({
      owedToNextPeriod: 4_000,
      nextPeriodRemaining: 26_000,
    });
    const dining = vm.budget.lines.find((l) => l.category.id === FX.categories.dining);
    expect(dining).toMatchObject({
      base: 30_000,
      adjustedLimit: 36_000,
      spent: 36_000,
      remaining: 0,
    });
    expect(vm.budget.period).toMatchObject({ start: A, status: "open" });
    expect(vm.nextPayday).toBe(B);
    expect(typeof vm.headline.availableUntilPayday).toBe("number");
    expect(vm.headline.currentBalance).toBeGreaterThan(vm.headline.availableUntilPayday);
  });

  it("Ngân sách kỳ B: base 30.000, phải bù 4.000, còn 26.000; kỳ chưa tạo là bản xem trước", async () => {
    const b = await budgetQueries.getBudgetPeriod({ anchor: B });
    expect(b.lines.find((l) => l.category.id === FX.categories.dining)).toMatchObject({
      base: 30_000,
      advanceOut: 4_000,
      remaining: 26_000,
    });
    const future = await budgetQueries.getBudgetPeriod({ anchor: "2027-03-01" });
    expect(future).toMatchObject({
      isPreview: true,
      period: { status: "not_created", periodId: null },
    });
    expect(future.setup?.previewAllocations.length).toBeGreaterThan(0);
    // Đọc không tạo kỳ (D6a).
    expect(await t.db.select().from(s.budgetPeriods)).toHaveLength(3);
  });

  it("Dòng tiền, tài khoản, giao dịch, cài đặt, lựa chọn form", async () => {
    const cf = await cashflowQueries.getCashflow();
    const sum = cf.components.reduce((a, c) => a + c.amount, 0);
    expect(sum).toBe(cf.availableUntilPayday);
    expect(cf.series.some((p) => p.kind === "actual")).toBe(true);
    expect(cf.series.some((p) => p.kind === "forecast")).toBe(true);
    const accounts = await accountsQueries.getAccounts();
    expect(accounts.accounts).toHaveLength(4);
    const list = await transactionsQueries.listTransactions({ categoryId: FX.categories.dining });
    expect(list.totals.spending).toBe(36_000);
    const settings = await settingsQueries.getSettings();
    expect(settings.owner.email).toBe("owner@example.com");
    expect((await settingsQueries.getAppStatus()).onboardingCompleted).toBe(true);
    expect((await referenceQueries.getFormOptions()).categories.length).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// Action
// ---------------------------------------------------------------------------

describe("D48: khoản cố định hàng tháng", () => {
  it("đổi nhóm nhiều danh mục một lần, chỉ đếm danh mục thật sự đổi; danh mục thu bị từ chối", async () => {
    const r = await categoriesActions.setSpendingGroups({
      moneyEpoch: 0,
      items: [
        { id: FX.categories.dining, spendingGroup: "fixed" },
        { id: FX.categories.rent, spendingGroup: "essential" },
        { id: FX.categories.groceries, spendingGroup: "essential" },
      ],
    });
    expect(r).toMatchObject({ ok: true, data: { updated: 2 } });
    const rows = await t.db.select().from(s.categories);
    const group = (id: string) => rows.find((c) => c.id === id)?.spendingGroup;
    expect(group(FX.categories.dining)).toBe("fixed");
    expect(group(FX.categories.rent)).toBe("essential");

    const bad = await categoriesActions.setSpendingGroups({
      moneyEpoch: 0,
      items: [
        { id: FX.categories.dining, spendingGroup: "flexible" },
        { id: FX.categories.income, spendingGroup: "fixed" },
      ],
    });
    expect(bad).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    // Cả lô hủy: Ăn ngoài vẫn là Cố định.
    const after = await t.db
      .select()
      .from(s.categories)
      .where(eq(s.categories.id, FX.categories.dining));
    expect(after[0]!.spendingGroup).toBe("fixed");
  });

  it("D50: khoản cố định kèm ngày trả ⇒ lịch định kỳ gắn danh mục, hiện ở Dòng tiền; gửi lại không tạo trùng", async () => {
    const key = crypto.randomUUID();
    const input = {
      moneyEpoch: 0,
      items: [{ id: FX.categories.dining, spendingGroup: "fixed" as const }],
      schedules: [
        {
          categoryId: FX.categories.dining,
          dayOfMonth: 20,
          accountId: FX.accounts.bank,
          amount: 12_345,
          idempotencyKey: key,
        },
      ],
    };
    expect(await categoriesActions.setSpendingGroups(input)).toMatchObject({
      ok: true,
      data: { updated: 1, schedulesCreated: 1 },
    });
    expect(await categoriesActions.setSpendingGroups({ ...input, items: [] })).toMatchObject({
      ok: true,
      data: { updated: 0, schedulesCreated: 0 },
    });
    const rules = await t.db.select().from(planning.recurringRules);
    const mine = rules.filter((r) => r.categoryId === FX.categories.dining);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: "bill", amount: 12_345, name: "Ăn ngoài" });
    const cf = await cashflowQueries.getCashflow();
    expect(cf.components.some((c) => c.label.includes("Ăn ngoài") && c.amount === -12_345)).toBe(
      true,
    );
  });
});

describe("action ngân sách", () => {
  it("ứng: dryRun không ghi; gửi thật; gửi lại và gửi song song chỉ một lần", async () => {
    const input = {
      idempotencyKey: key(),
      toPeriodStart: A,
      toCategoryId: FX.categories.dining,
      fromPeriodStart: B,
      fromCategoryId: FX.categories.dining,
      amount: 1_000,
      reason: "Ứng thêm",
    };
    const before = await t.db.select().from(s.budgetMovements);
    const dry = await budgetActions.advanceBudget({ moneyEpoch: 0, ...input, dryRun: true });
    expect(dry.ok && dry.data.movement).toBeNull();
    expect(dry.ok && dry.data.effects.find((e) => e.periodStart === B)).toMatchObject({
      remainingBefore: 26_000,
      remainingAfter: 25_000,
    });
    expect(await t.db.select().from(s.budgetMovements)).toHaveLength(before.length);

    const [r1, r2] = await Promise.all([
      budgetActions.advanceBudget({ moneyEpoch: 0, ...input }),
      budgetActions.advanceBudget({ moneyEpoch: 0, ...input }),
    ]);
    const r3 = await budgetActions.advanceBudget({ moneyEpoch: 0, ...input });
    for (const r of [r1, r2, r3]) expect(r.ok).toBe(true);
    const ids = [r1, r2, r3].map((r) => (r.ok ? r.data.movement?.id : null));
    expect(new Set(ids).size).toBe(1);
    expect([r1, r2, r3].filter((r) => r.ok && r.replayed)).toHaveLength(2);
    expect(await t.db.select().from(s.budgetMovements)).toHaveLength(before.length + 1);
  });

  it("ứng làm kỳ nguồn âm: vẫn ghi, kèm cảnh báo SOURCE_PERIOD_NEGATIVE", async () => {
    const res = await budgetActions.advanceBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      toPeriodStart: A,
      toCategoryId: FX.categories.dining,
      fromPeriodStart: B,
      fromCategoryId: FX.categories.dining,
      amount: 30_000,
    });
    expect(res.ok && res.warnings?.map((w) => w.code)).toEqual(["SOURCE_PERIOD_NEGATIVE"]);
  });

  it("đảo một lần; lần hai CONFLICT", async () => {
    const first = await budgetActions.reverseMovement({
      idempotencyKey: key(),
      movementId: FX.movements.advanceA,
    });
    expect(first.ok).toBe(true);
    const second = await budgetActions.reverseMovement({
      idempotencyKey: key(),
      movementId: FX.movements.advanceA,
    });
    expect(second).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    const vm = await overviewQueries.getOverview();
    expect(vm.advanceSummary).toBeNull();
  });

  it("chốt kỳ trước: dryRun không ghi; chốt; chốt lại replayed; sửa giao dịch cũ → cờ + snapshot giữ nguyên", async () => {
    const dry = await budgetActions.closePeriod({ periodStart: P, dryRun: true });
    expect(dry.ok && dry.data.dryRun).toBe(true);
    expect(await t.db.select().from(s.periodSnapshots)).toHaveLength(0);

    const closed = await budgetActions.closePeriod({ periodStart: P });
    expect(closed).toMatchObject({ ok: true, data: { dryRun: false, periodStart: P } });
    expect(closed.ok && closed.replayed).toBeFalsy();
    const snapshots = await t.db.select().from(s.periodSnapshots);
    expect(snapshots.length).toBeGreaterThan(0);
    const rollovers = await t.db
      .select()
      .from(s.budgetMovements)
      .where(eq(s.budgetMovements.kind, "rollover"));

    // Ngay sau khi chốt: có "Số liệu khi chốt", số sống khớp snapshot (không lệch cột nào).
    const justClosed = await budgetQueries.getBudgetPeriod({ anchor: P });
    expect(justClosed.closedSnapshot?.closedAt).toBe(
      new Date(closed.ok ? closed.data.closedAt! : 0).toISOString(),
    );
    expect(justClosed.closedSnapshot?.lines).toHaveLength(snapshots.length);
    expect(justClosed.closedSnapshot?.lines.at(-1)?.categoryId).toBeNull(); // Chưa phân bổ ở cuối
    expect(justClosed.lines.every((l) => l.snapshotDiff === null)).toBe(true);
    // Kỳ đang mở thì không có snapshot.
    const openA = await budgetQueries.getBudgetPeriod({ anchor: A });
    expect(openA.closedSnapshot).toBeNull();
    expect(openA.lines.every((l) => l.snapshotDiff === undefined)).toBe(true);

    const again = await budgetActions.closePeriod({ periodStart: P });
    expect(again.ok && again.replayed).toBe(true);
    expect(
      await t.db.select().from(s.budgetMovements).where(eq(s.budgetMovements.kind, "rollover")),
    ).toHaveLength(rollovers.length);

    const notEnded = await budgetActions.closePeriod({ periodStart: A });
    expect(notEnded).toMatchObject({ ok: false, error: { code: "CONFLICT" } });

    // Sửa một khoản chi của kỳ đã chốt.
    const list = await transactionsQueries.listTransactions({
      time: { kind: "payPeriod", anchor: P },
      type: "expense",
    });
    const old = list.items.find((i) => i.splits.length === 1 && !i.feeOfTransactionId)!;
    const upd = await transactionsActions.updateTransaction({
      moneyEpoch: 0,
      id: old.id,
      type: "expense",
      date: old.date,
      accountId: old.account.id,
      amount: old.amount + 100,
      splits: [{ categoryId: old.splits[0]!.category.id, amount: old.amount + 100 }],
      expectedUpdatedAt: old.updatedAt,
    });
    expect(upd.ok && upd.warnings?.map((w) => w.code)).toContain("CLOSED_PERIOD_FLAGGED");
    expect(await t.db.select().from(s.periodSnapshots)).toEqual(snapshots);
    const budgetP = await budgetQueries.getBudgetPeriod({ anchor: P });
    expect(budgetP.reviewFlags).toHaveLength(1);
    expect(budgetP.closing.status).toBe("closed");
    // Hiện tại khác Số liệu khi chốt đúng ở cột đã chi/còn lại; snapshot trong VM không đổi.
    const editedCat = old.splits[0]!.category.id;
    expect(budgetP.closedSnapshot).toEqual(justClosed.closedSnapshot);
    expect(budgetP.lines.find((l) => l.category.id === editedCat)?.snapshotDiff).toEqual({
      spent: 100,
      remaining: -100,
    });
    expect(budgetP.lines.filter((l) => l.snapshotDiff !== null)).toHaveLength(1);

    // Kỳ đã chốt: không sửa base, điều chỉnh có cờ và giải quyết cờ.
    const base = await budgetActions.setBaseAllocations({
      moneyEpoch: 0,
      periodStart: P,
      items: [{ categoryId: FX.categories.dining, amount: 1 }],
    });
    expect(base).toMatchObject({ ok: false, error: { code: "PERIOD_CLOSED" } });
    const adj = await budgetActions.adjustBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      periodStart: P,
      categoryId: old.splits[0]!.category.id,
      delta: 100,
      reason: "Bù phần sửa sau chốt",
      resolvesReviewFlagIds: [budgetP.reviewFlags[0]!.id],
    });
    expect(adj.ok).toBe(true);
    const after = await budgetQueries.getBudgetPeriod({ anchor: P });
    expect(
      after.reviewFlags.find((f) => f.id === budgetP.reviewFlags[0]!.id)?.resolvedAt,
    ).not.toBeNull();
    // Sau điều chỉnh +100: còn lại về như lúc chốt, chênh nằm ở cột điều chỉnh.
    expect(after.lines.find((l) => l.category.id === editedCat)?.snapshotDiff).toEqual({
      adjustments: 100,
      adjustedLimit: 100,
      spent: 100,
    });
  });

  it("thiết lập ngân sách kỳ chưa tạo: tạo kỳ + hạn mức mặc định; gọi lại replayed", async () => {
    const first = await budgetActions.setupBudgetPeriod({
      idempotencyKey: key(),
      periodStart: "2027-02-25",
    });
    expect(first.ok && first.data.allocations.length).toBeGreaterThan(0);
    const again = await budgetActions.setupBudgetPeriod({
      idempotencyKey: key(),
      periodStart: "2027-02-25",
    });
    expect(again.ok && again.replayed).toBe(true);
  });
});

describe("action giao dịch, tài khoản, kế hoạch, thiết lập", () => {
  it("tạo chi gửi song song cùng key → một giao dịch; dòng tách lệch tổng → VALIDATION", async () => {
    const input = {
      type: "expense" as const,
      idempotencyKey: key(),
      date: TODAY,
      accountId: FX.accounts.cash,
      amount: 1_200,
      splits: [{ categoryId: FX.categories.dining, amount: 1_200 }],
    };
    const count = (await t.db.select().from(s.transactions)).length;
    const [a, b] = await Promise.all([
      transactionsActions.createTransaction({ moneyEpoch: 0, ...input }),
      transactionsActions.createTransaction({ moneyEpoch: 0, ...input }),
    ]);
    expect(a.ok && b.ok && a.data.transaction.id === b.data.transaction.id).toBe(true);
    expect(await t.db.select().from(s.transactions)).toHaveLength(count + 1);

    const bad = await transactionsActions.createTransaction({
      moneyEpoch: 0,
      ...input,
      idempotencyKey: key(),
      splits: [{ categoryId: FX.categories.dining, amount: 1_000 }],
    });
    expect(bad).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { splits: expect.any(Array) } },
    });
  });

  it("chuyển kèm phí, khớp kế hoạch; xóa chuyển xóa luôn phí", async () => {
    const plan = await plannedActions.createPlannedItem({
      moneyEpoch: 0,
      idempotencyKey: key(),
      date: "2026-12-20",
      direction: "out",
      amount: 5_000,
      accountId: FX.accounts.bank,
      label: "Nạp PASMO",
    });
    expect(plan.ok).toBe(true);
    const tr = await transactionsActions.createTransfer({
      moneyEpoch: 0,
      idempotencyKey: key(),
      date: TODAY,
      fromAccountId: FX.accounts.bank,
      toAccountId: FX.accounts.pasmo,
      amount: 5_000,
      fee: { amount: 110, categoryId: FX.categories.fees },
      plannedItemId: plan.ok ? plan.data.plannedItem.id : undefined,
    });
    expect(tr.ok && tr.data.transaction.fee?.amount).toBe(110);
    expect(tr.ok && tr.data.transaction.matchedPlannedItemId).toBe(
      plan.ok && plan.data.plannedItem.id,
    );
    const del = await transactionsActions.deleteTransaction({
      id: tr.ok ? tr.data.transaction.id : "",
    });
    expect(del.ok && del.data.alsoDeletedIds).toHaveLength(1);
    // Kế hoạch được bỏ khớp khi giao dịch bị xóa.
    const cf = await cashflowQueries.getCashflow();
    expect(cf.plannedItems.some((p) => p.label === "Nạp PASMO")).toBe(true);
  });

  it("tạo tài khoản gửi lại cùng key không nhân đôi số dư đầu (FND-3)", async () => {
    const input = {
      idempotencyKey: key(),
      name: "Ví phụ",
      type: "cash" as const,
      openingBalance: 500_000,
      openingDate: TODAY,
    };
    const before = (await accountsQueries.getAccounts()).totals.liquid;
    const [a, b] = await Promise.all([
      accountsActions.createAccount({ moneyEpoch: 0, ...input }),
      accountsActions.createAccount({ moneyEpoch: 0, ...input }),
    ]);
    expect(a.ok && b.ok && a.data.account.id === b.data.account.id).toBe(true);
    expect((await accountsQueries.getAccounts()).totals.liquid).toBe(before + 500_000);
    const cat = {
      idempotencyKey: key(),
      name: "Sách",
      kind: "expense" as const,
      spendingGroup: "flexible" as const,
    };
    const c1 = await categoriesActions.createCategory({ moneyEpoch: 0, ...cat });
    const c2 = await categoriesActions.createCategory({ moneyEpoch: 0, ...cat });
    expect(c1.ok && c2.ok && c2.replayed && c1.data.category.id === c2.data.category.id).toBe(true);
  });

  it("sửa kế hoạch: khoản chi không được 'đã xác nhận' (FND-4)", async () => {
    const res = await plannedActions.updatePlannedItem({
      moneyEpoch: 0,
      id: "plan_electric_A",
      confirmed: true,
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { confirmed: expect.any(Array) } },
    });
  });

  it("thiết lập ban đầu chỉ chạy một lần, kể cả gửi song song", async () => {
    t.cleanup();
    t = await createTestDb();
    state.db = t.db;
    const input = {
      payDay: 25,
      accounts: [
        { name: "Ngân hàng", type: "bank" as const, openingBalance: 100_000, openingDate: TODAY },
      ],
      categories: [
        {
          name: "Ăn ngoài",
          kind: "expense" as const,
          spendingGroup: "flexible" as const,
          defaultLimit: 30_000,
        },
      ],
    };
    const [a, b] = await Promise.all([
      settingsActions.completeOnboarding({ moneyEpoch: 0, ...input }),
      settingsActions.completeOnboarding({ moneyEpoch: 0, ...input }),
    ]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(a.ok ? b : a).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(await t.db.select().from(s.accounts)).toHaveLength(1);
    const budget = await budgetQueries.getBudgetPeriod();
    expect(budget.period.status).toBe("open");
    expect(budget.lines[0]).toMatchObject({ base: 30_000 });
  });

  it("đổi ngày lương qua action: kỳ đã tạo giữ mốc, trả effectiveFrom", async () => {
    const res = await settingsActions.updateSettings({ moneyEpoch: 0, payDay: 10 });
    expect(res.ok && res.data.scheduleEffectiveFrom).toBe("2027-01-25");
    const a = await budgetQueries.getBudgetPeriod({ anchor: "2026-12-01" });
    expect(a.period).toMatchObject({ start: A, endExclusive: B });
    const after = await budgetQueries.getBudgetPeriod({ anchor: "2027-01-30" });
    expect(after.period).toMatchObject({
      start: "2027-01-25",
      endExclusive: "2027-02-10",
      isTransition: true,
    });
  });

  it("lỗi không lường trước → INTERNAL, không lộ chi tiết SQL", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    state.db = {
      ...t.db,
      transaction: () => {
        throw new Error("SQLITE_ERROR: no such table: secret_internal_table");
      },
      $client: t.db.$client,
    } as unknown as Db;
    const res = await accountsActions.createAccount({
      moneyEpoch: 0,
      idempotencyKey: key(),
      name: "X",
      type: "cash",
      openingDate: TODAY,
    });
    expect(res).toEqual({
      ok: false,
      error: { code: "INTERNAL", message: "Đã có lỗi, vui lòng thử lại." },
    });
    expect(JSON.stringify(res)).not.toContain("secret_internal_table");
    spy.mockRestore();
  });
});

describe("ARCHIVED: mutation tham chiếu tài khoản/danh mục đã lưu trữ", () => {
  async function archiveCashAndShopping() {
    expect((await accountsActions.archiveAccount({ id: FX.accounts.cash })).ok).toBe(true);
    expect((await categoriesActions.archiveCategory({ id: FX.categories.shopping })).ok).toBe(true);
  }
  const archived = (fields: string[]) => ({
    ok: false,
    error: {
      code: "ARCHIVED",
      fieldErrors: Object.fromEntries(fields.map((f) => [f, [expect.any(String)]])),
    },
  });

  it("giao dịch, chuyển, kế hoạch, hạn mức, chuyển/ứng ngân sách → ARCHIVED với đúng trường", async () => {
    await archiveCashAndShopping();
    const tx = await transactionsActions.createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: TODAY,
      accountId: FX.accounts.cash,
      amount: 500,
      splits: [{ categoryId: FX.categories.shopping, amount: 500 }],
    });
    expect(tx).toMatchObject(archived(["accountId", "splits.0.categoryId"]));
    expect(tx.ok ? null : Object.keys(tx.error.fieldErrors ?? {}).sort()).toEqual([
      "accountId",
      "splits.0.categoryId",
    ]);

    const tr = await transactionsActions.createTransfer({
      moneyEpoch: 0,
      idempotencyKey: key(),
      date: TODAY,
      fromAccountId: FX.accounts.bank,
      toAccountId: FX.accounts.cash,
      amount: 1_000,
    });
    expect(tr).toMatchObject(archived(["toAccountId"]));

    const plan = await plannedActions.createPlannedItem({
      moneyEpoch: 0,
      idempotencyKey: key(),
      date: "2026-12-20",
      direction: "out",
      amount: 1_000,
      accountId: FX.accounts.cash,
      categoryId: FX.categories.shopping,
      label: "Mua đồ",
    });
    expect(plan).toMatchObject(archived(["accountId", "categoryId"]));

    const base = await budgetActions.setBaseAllocations({
      moneyEpoch: 0,
      periodStart: A,
      items: [
        { categoryId: FX.categories.dining, amount: 31_000 },
        { categoryId: FX.categories.shopping, amount: 1 },
      ],
    });
    expect(base).toMatchObject(archived(["items.1.categoryId"]));

    const transfer = await budgetActions.transferBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      periodStart: A,
      fromCategoryId: FX.categories.shopping,
      toCategoryId: FX.categories.dining,
      amount: 100,
    });
    expect(transfer).toMatchObject(archived(["fromCategoryId"]));

    const advance = await budgetActions.advanceBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      toPeriodStart: A,
      toCategoryId: FX.categories.shopping,
      fromPeriodStart: B,
      fromCategoryId: FX.categories.dining,
      amount: 100,
    });
    expect(advance).toMatchObject(archived(["toCategoryId"]));
    // Không có gì được ghi.
    expect(
      (await t.db.select().from(s.budgetAllocations).where(eq(s.budgetAllocations.amount, 31_000)))
        .length,
    ).toBe(0);
  });

  it("lỗi dữ liệu thường vẫn là VALIDATION (kèm cả trường đã lưu trữ)", async () => {
    await archiveCashAndShopping();
    const res = await transactionsActions.createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: TODAY,
      accountId: FX.accounts.cash,
      amount: 500,
      splits: [{ categoryId: FX.categories.income, amount: 500 }],
    });
    expect(res).toMatchObject({
      ok: false,
      error: { code: "VALIDATION", fieldErrors: { accountId: [expect.any(String)] } },
    });
  });

  it("sửa khoản kế hoạch cũ đang trỏ tài khoản đã lưu trữ vẫn được (tham chiếu sẵn có)", async () => {
    const plan = await plannedActions.createPlannedItem({
      moneyEpoch: 0,
      idempotencyKey: key(),
      date: "2026-12-20",
      direction: "out",
      amount: 1_000,
      accountId: FX.accounts.cash,
      label: "Tiền chợ",
    });
    expect(plan.ok).toBe(true);
    await archiveCashAndShopping();
    const upd = await plannedActions.updatePlannedItem({
      moneyEpoch: 0,
      id: plan.ok ? plan.data.plannedItem.id : "",
      amount: 1_200,
    });
    expect(upd.ok && upd.data.plannedItem.amount).toBe(1_200);
  });
});

describe("BE-5/BE-6: gửi lại cùng khóa", () => {
  it("khóa dùng cho thao tác khác → CONFLICT (tài khoản, danh mục, kế hoạch, điều chỉnh)", async () => {
    const k = key();
    expect(
      (
        await accountsActions.createAccount({
          moneyEpoch: 0,
          idempotencyKey: k,
          name: "Ví A",
          type: "cash",
          openingDate: TODAY,
        })
      ).ok,
    ).toBe(true);
    expect(
      await accountsActions.createAccount({
        moneyEpoch: 0,
        idempotencyKey: k,
        name: "Ví B",
        type: "cash",
        openingDate: TODAY,
      }),
    ).toMatchObject({ ok: false, error: { code: "CONFLICT" } });
    expect(
      await categoriesActions.createCategory({
        moneyEpoch: 0,
        idempotencyKey: k,
        name: "Ví A",
        kind: "income",
      }),
    ).toMatchObject({ ok: true }); // bảng khác: khóa độc lập theo bảng
    const pk = key();
    const plan = {
      idempotencyKey: pk,
      date: "2026-12-20",
      direction: "out" as const,
      amount: 1_000,
      accountId: FX.accounts.bank,
      label: "Gym",
    };
    expect((await plannedActions.createPlannedItem({ moneyEpoch: 0, ...plan })).ok).toBe(true);
    expect(
      await plannedActions.createPlannedItem({ moneyEpoch: 0, ...plan, amount: 2_000 }),
    ).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    const ak = key();
    const adj = {
      idempotencyKey: ak,
      periodStart: A,
      categoryId: FX.categories.dining,
      delta: 500,
      reason: "Thêm",
    };
    expect((await budgetActions.adjustBudget({ moneyEpoch: 0, ...adj })).ok).toBe(true);
    expect(await budgetActions.adjustBudget({ moneyEpoch: 0, ...adj, delta: -500 })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
    expect(await budgetActions.adjustBudget({ moneyEpoch: 0, ...adj })).toMatchObject({
      ok: true,
      replayed: true,
    });
  });

  it("gửi lại sau khi trạng thái đổi vẫn trả bản gốc (kế hoạch sau khi lưu trữ tài khoản)", async () => {
    const plan = {
      idempotencyKey: key(),
      date: "2026-12-20",
      direction: "out" as const,
      amount: 1_000,
      accountId: FX.accounts.cash,
      label: "Chợ",
    };
    const first = await plannedActions.createPlannedItem({ moneyEpoch: 0, ...plan });
    expect(first.ok).toBe(true);
    expect((await accountsActions.archiveAccount({ id: FX.accounts.cash })).ok).toBe(true);
    const again = await plannedActions.createPlannedItem({ moneyEpoch: 0, ...plan });
    expect(again).toMatchObject({ ok: true, replayed: true });
    expect(again.ok && first.ok && again.data.plannedItem.id === first.data.plannedItem.id).toBe(
      true,
    );
  });
});

describe("FE-4/FE-6: điều hướng kỳ và độ phủ dữ liệu", () => {
  it("prevAnchor/nextAnchor theo kỳ đã lưu/lịch có hiệu lực; dataStartDate và periodHasData", async () => {
    const ov = await overviewQueries.getOverview();
    // Fixture: số dư đầu và giao dịch đầu tiên ở đầu kỳ trước (P).
    expect(ov.filter.nav).toEqual({
      prevAnchor: P,
      nextAnchor: B,
      dataStartDate: P,
      periodHasData: "full",
      previousPeriodHasData: "full",
    });

    // Kỳ trước P: kỳ so sánh trước nó chưa có dữ liệu.
    const atP = await overviewQueries.getOverview({ time: { kind: "payPeriod", anchor: P } });
    expect(atP.filter.nav).toMatchObject({
      prevAnchor: "2026-09-25",
      periodHasData: "full",
      previousPeriodHasData: "none",
    });

    // Khoảng bắt đầu trước ngày có dữ liệu → partial; hoàn toàn trước → none.
    const list = await transactionsQueries.listTransactions({
      time: { kind: "custom", start: "2026-10-20", endExclusive: "2026-11-01" },
    });
    expect(list.nav?.periodHasData).toBe("partial");
    const empty = await transactionsQueries.listTransactions({
      time: { kind: "month", anchor: "2026-09-10" },
    });
    expect(empty.nav).toMatchObject({
      periodHasData: "none",
      prevAnchor: "2026-08-01",
      nextAnchor: "2026-10-01",
    });

    const cf = await cashflowQueries.getCashflow();
    expect(cf.historyNav).toMatchObject({ prevAnchor: P, nextAnchor: B, periodHasData: "full" });

    const budget = await budgetQueries.getBudgetPeriod({ anchor: "2026-10-01" });
    expect(budget.nav).toMatchObject({
      prevAnchor: "2026-08-25",
      nextAnchor: P,
      periodHasData: "none",
    });
  });

  it("sau khi đổi ngày lương: nút kỳ sau đi tới kỳ chuyển tiếp theo lịch mới", async () => {
    expect((await settingsActions.updateSettings({ moneyEpoch: 0, payDay: 10 })).ok).toBe(true);
    const atB = await overviewQueries.getOverview({ time: { kind: "payPeriod", anchor: B } });
    expect(atB.filter.range).toMatchObject({ start: B, endExclusive: "2027-01-25" });
    expect(atB.filter.nav).toMatchObject({ prevAnchor: A, nextAnchor: "2027-01-25" });
    const transition = await overviewQueries.getOverview({
      time: { kind: "payPeriod", anchor: "2027-01-30" },
    });
    expect(transition.filter.range).toMatchObject({
      start: "2027-01-25",
      endExclusive: "2027-02-10",
    });
    expect(transition.filter.nav?.nextAnchor).toBe("2027-02-10");
  });
});
