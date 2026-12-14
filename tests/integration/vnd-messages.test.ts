/**
 * #3 (UX audit 2026-12-14, D28): mọi câu hiển thị dựng ở server theo đơn vị sổ. Sổ VND không được
 * hiện "¥" trong cảnh báo âm, lỗi action, thông điệp quỹ, khớp kế hoạch, chia tiền…
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import type { LocalDate } from "@/domain/dates";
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

import * as budgetActions from "@/server/actions/budget";
import * as goalsActions from "@/server/actions/goals";
import * as plannedActions from "@/server/actions/planned";
import * as budgetQueries from "@/server/queries/budget";
import * as matchingQueries from "@/server/queries/matching";

const TODAY = "2026-12-13" as LocalDate;
const A = "2026-11-25";
const B = "2026-12-25";
const NBSP = " ";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const key = () => crypto.randomUUID();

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
  // Sổ đổi sang VND theo kiểu "chỉ đổi ký hiệu": số giữ nguyên, epoch giữ nguyên cho gọn test.
  await t.db.update(s.settings).set({ currency: "VND" }).where(eq(s.settings.id, 1));
});
afterEach(() => t?.cleanup());

const noYen = (text: string) => expect(text).not.toContain("¥");

async function addExpense(id: string, amount: number, categoryId: string, date: LocalDate = TODAY) {
  await t.db.insert(s.transactions).values({
    id,
    type: "expense",
    date,
    amount,
    accountId: FX.accounts.bank,
    merchant: "Test",
  });
  await t.db
    .insert(s.transactionSplits)
    .values({ id: `${id}_1`, transactionId: id, categoryId, amount });
}

describe("#3 server messages follow the book currency (VND)", () => {
  it("budget page warnings: overspent category is shown in ₫", async () => {
    await addExpense("big_dining", 900_000, FX.categories.dining);
    const vm = await budgetQueries.getBudgetPeriod({ anchor: A });
    const over = vm.warnings.find((w) => w.code === "CATEGORY_OVERSPENT");
    expect(over).toBeDefined();
    expect(over!.message).toMatch(new RegExp(`vượt [\\d.]+${NBSP}₫$`));
    for (const w of vm.warnings) noYen(w.message);
  });

  it("budget action warning: advancing makes the source period negative (₫)", async () => {
    const r = await budgetActions.advanceBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      toPeriodStart: A,
      toCategoryId: FX.categories.dining,
      fromPeriodStart: B,
      fromCategoryId: FX.categories.dining,
      amount: 30_000,
      dryRun: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const warn = r.warnings?.find((w) => w.code === "SOURCE_PERIOD_NEGATIVE");
    expect(warn?.message).toContain(`−4.000${NBSP}₫`);
    for (const w of r.warnings ?? []) noYen(w.message);
  });

  it("goal hold beyond the unassigned pool: field error 'Tối đa … ₫'", async () => {
    const r = await goalsActions.holdToGoal({
      moneyEpoch: 0,
      idempotencyKey: key(),
      goalId: FX.goals.travel,
      periodStart: A,
      amount: 900_000_000,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("VALIDATION");
    expect(r.error.fieldErrors?.amount?.[0]).toMatch(new RegExp(`^Tối đa [\\d.]+${NBSP}₫$`));
  });

  it("goal archive with money still held: CONFLICT message in ₫", async () => {
    const held = await goalsActions.holdToGoal({
      moneyEpoch: 0,
      idempotencyKey: key(),
      goalId: FX.goals.travel,
      periodStart: A,
      amount: 1_000,
    });
    expect(held.ok).toBe(true);
    const r = await goalsActions.archiveGoal({ id: FX.goals.travel, archived: true });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("CONFLICT");
    expect(r.error.message).toMatch(new RegExp(`Quỹ còn giữ [\\d.]+${NBSP}₫`));
    noYen(r.error.message);
  });

  it("goal release beyond held: field error in ₫", async () => {
    const r = await goalsActions.releaseFromGoal({
      moneyEpoch: 0,
      idempotencyKey: key(),
      goalId: FX.goals.travel,
      periodStart: A,
      amount: 900_000_000,
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.fieldErrors?.amount?.[0]).toMatch(new RegExp(`^Tối đa [\\d.]+${NBSP}₫$`));
  });

  it("matching: shortfall error and candidate reasons in ₫", async () => {
    await addExpense("elec_part", 5_000, FX.categories.utilities);
    const r = await plannedActions.matchPlannedItem({
      moneyEpoch: 0,
      plannedItemId: "plan_electric_A",
      transactionId: "elec_part",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.fieldErrors?.remainder?.[0]).toContain(`1.800${NBSP}₫`);

    const vm = await matchingQueries.getMatchCandidates({ plannedItemId: "plan_electric_A" });
    const reasons = vm.candidates.flatMap((c) => c.reasons);
    expect(reasons.some((x) => x.includes(`5.000${NBSP}₫ so với 6.800${NBSP}₫`))).toBe(true);
    for (const x of reasons) noYen(x);
  });
});
