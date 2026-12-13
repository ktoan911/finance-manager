/**
 * UI2-3 – getCashflow({ accountIds }): số dư/biểu đồ theo tài khoản, "Còn tiêu được" vẫn toàn bộ.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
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

import * as cashflowQueries from "@/server/queries/cashflow";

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


describe("getCashflow account scope", () => {
  it("scopes balance and series to the chosen account, keeps available-until-payday global", async () => {
    const all = await cashflowQueries.getCashflow();
    const cash = await cashflowQueries.getCashflow({ accountIds: [FX.accounts.cash] });
    expect(all.accountScope ?? null).toBeNull();
    expect(cash.accountScope).toEqual([FX.accounts.cash]);
    const cashBalance = all.liquidAccounts.find((a) => a.id === FX.accounts.cash)!.balance;
    expect(cash.currentBalance).toBe(cashBalance);
    expect(cash.availableUntilPayday).toBe(all.availableUntilPayday);
    expect(cash.components).toEqual(all.components);
    expect(cash.lowestPoint.balance).toBeLessThanOrEqual(cash.currentBalance + 100_000);
    // Tài khoản lạ bị bỏ qua → như không lọc.
    const unknown = await cashflowQueries.getCashflow({ accountIds: ["nope"] });
    expect(unknown.currentBalance).toBe(all.currentBalance);
  });
});
