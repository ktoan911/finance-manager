/**
 * D20 – khớp kế hoạch khác số tiền: thiếu tiền bắt buộc chọn giữ/đóng phần còn lại; giữ thì phần
 * còn lại vẫn ở dự báo; đóng thì rời hẳn; gửi lại không tạo trùng; khác hướng/tài khoản bị chặn.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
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

import * as plannedActions from "@/server/actions/planned";
import * as cashflowQueries from "@/server/queries/cashflow";
import * as matchingQueries from "@/server/queries/matching";
import { remainderKeyOf } from "@/server/repo/matching";

const TODAY = "2026-12-13";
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
  // Tiền điện dự kiến ¥6.800 (plan_electric_A); hóa đơn thật ¥5.000.
  await t.db.insert(s.transactions).values({
    id: "elec_part",
    type: "expense",
    date: "2026-12-13",
    amount: 5_000,
    accountId: FX.accounts.bank,
    merchant: "Điện lực",
  });
  await t.db.insert(s.transactionSplits).values({
    id: "elec_part_1",
    transactionId: "elec_part",
    categoryId: FX.categories.utilities,
    amount: 5_000,
  });
});
afterEach(() => t?.cleanup());

const plan = async (id: string) =>
  (await t.db.select().from(s.plannedItems).where(eq(s.plannedItems.id, id)).get())!;
const remainderOf = async (id: string) =>
  t.db
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.idempotencyKey, remainderKeyOf(id)));

describe("D20 match with remainder", () => {
  it("requires a remainder choice when the transaction is smaller than the plan", async () => {
    const r = await plannedActions.matchPlannedItem({
      moneyEpoch: 0,
      plannedItemId: "plan_electric_A",
      transactionId: "elec_part",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("VALIDATION");
      expect(r.error.fieldErrors?.remainder?.[0]).toContain("¥1.800");
    }
    expect((await plan("plan_electric_A")).status).toBe("planned");
  });

  it("keep: plan matched, remainder ¥1.800 stays in the forecast; resend does not duplicate", async () => {
    const input = {
      plannedItemId: "plan_electric_A",
      transactionId: "elec_part",
      remainder: "keep" as const,
    };
    expect((await plannedActions.matchPlannedItem({ moneyEpoch: 0, ...input })).ok).toBe(true);
    expect((await plannedActions.matchPlannedItem({ moneyEpoch: 0, ...input })).ok).toBe(true);
    expect((await plan("plan_electric_A")).status).toBe("matched");
    const rem = await remainderOf("plan_electric_A");
    expect(rem).toHaveLength(1);
    expect(rem[0]).toMatchObject({ amount: 1_800, status: "planned", direction: "out" });
    const vm = await cashflowQueries.getCashflow();
    expect(vm.plannedItems.find((p) => p.id === rem[0]!.id)?.amount).toBe(1_800);
    expect(vm.plannedItems.some((p) => p.id === "plan_electric_A")).toBe(false);

    // Bỏ khớp gốc: khoản còn lại bị hủy để không tính hai lần.
    expect((await plannedActions.unmatchPlannedItem({ plannedItemId: "plan_electric_A" })).ok).toBe(
      true,
    );
    expect((await remainderOf("plan_electric_A"))[0]!.status).toBe("cancelled");
  });

  it("close: plan matched and leaves the forecast completely", async () => {
    const r = await plannedActions.matchPlannedItem({
      moneyEpoch: 0,
      plannedItemId: "plan_electric_A",
      transactionId: "elec_part",
      remainder: "close",
    });
    expect(r.ok).toBe(true);
    expect(await remainderOf("plan_electric_A")).toHaveLength(0);
    const vm = await cashflowQueries.getCashflow();
    expect(vm.plannedItems.some((p) => p.id === "plan_electric_A")).toBe(false);
  });

  it("rejects a transaction in the wrong direction or account", async () => {
    const r = await plannedActions.matchPlannedItem({
      moneyEpoch: 0,
      plannedItemId: "plan_bonus_A",
      transactionId: "elec_part",
      remainder: "close",
    });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.fieldErrors?.transactionId?.[0]).toMatch(/không cùng hướng/);
  });

  it("ranks candidates by amount gap", async () => {
    const vm = await matchingQueries.getMatchCandidates({
      plannedItemId: "plan_electric_A",
      searchDays: 10,
    });
    const gaps = vm.candidates
      .filter((c) => !c.alreadyMatchedElsewhere)
      .map((c) => Math.abs(c.transaction!.amount - 6_800));
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
  });
});
