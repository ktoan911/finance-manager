/**
 * UX audit 2026-12-14, D28: #30 cảnh báo tiền mặt âm; #31 đối chiếu "Đã chi" giữa Tổng quan,
 * Báo cáo ("Phần tôi thực sự chịu") và Giao dịch.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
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

import * as sharingActions from "@/server/actions/sharing";
import { getAccounts } from "@/server/queries/accounts";
import { getOverview } from "@/server/queries/overview";
import { getComparisonReport } from "@/server/queries/reports";
import { listTransactions } from "@/server/queries/transactions";

const TODAY = "2026-12-13" as LocalDate;
const NBSP = " ";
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

async function addExpense(
  id: string,
  amount: number,
  date: LocalDate,
  accountId: string = FX.accounts.bank,
) {
  await t.db.insert(s.transactions).values({
    id,
    type: "expense",
    date,
    amount,
    accountId,
    merchant: "Test",
  });
  await t.db.insert(s.transactionSplits).values({
    id: `${id}_1`,
    transactionId: id,
    categoryId: FX.categories.dining,
    amount,
  });
}

describe("#30 negative cash balance warning", () => {
  // Fixture: Tiền mặt đang âm (seed −¥6.440 ở audit).
  const cashBalance = async () =>
    (await getAccounts()).accounts.find((a) => a.id === FX.accounts.cash)!.balance;

  it("warns on accounts page and home data when cash is negative (VND text)", async () => {
    const balance = await cashBalance();
    expect(balance).toBeLessThan(0);
    await t.db.update(s.settings).set({ currency: "VND" }).where(eq(s.settings.id, 1));

    const accounts = await getAccounts();
    expect(accounts.warnings).toHaveLength(1);
    expect(accounts.warnings[0]).toMatchObject({
      code: "NEGATIVE_BALANCE",
      accountId: FX.accounts.cash,
      accountType: "cash",
      balance,
    });
    expect(accounts.warnings[0]!.message).toContain("đang âm −");
    expect(accounts.warnings[0]!.message).toContain(`${NBSP}₫`);

    const overview = await getOverview();
    expect(overview.accountWarnings).toEqual(accounts.warnings);
  });

  it("no warning once the balance is corrected; archived accounts never warn", async () => {
    const balance = await cashBalance();
    await t.db.insert(s.transactions).values({
      id: "fix_cash",
      type: "adjustment",
      date: TODAY,
      amount: -balance,
      accountId: FX.accounts.cash,
    });
    expect(await cashBalance()).toBe(0);
    expect((await getAccounts()).warnings).toEqual([]);
    expect((await getOverview()).accountWarnings).toEqual([]);

    // Âm do khoản ghi cho ngày sau hôm nay: chưa cảnh báo (số dư tính đến hết hôm nay).
    await addExpense("cash_future", 3_000, "2026-12-20" as LocalDate, FX.accounts.cash);
    expect((await getAccounts()).warnings).toEqual([]);

    await addExpense("cash_now", 3_000, TODAY, FX.accounts.cash);
    expect((await getAccounts()).warnings).toHaveLength(1);
    await t.db
      .update(s.accounts)
      .set({ archivedAt: Date.now() })
      .where(eq(s.accounts.id, FX.accounts.cash));
    expect((await getAccounts()).warnings).toEqual([]);
  });
});

describe("#31 'Đã chi' reconciliation across pages", () => {
  it("transactions list separates spending dated after today", async () => {
    const base = (await listTransactions({})).totals;
    await addExpense("future_rent", 7_000, "2026-12-20" as LocalDate);
    const after = (await listTransactions({})).totals;
    expect(after.spending).toBe(base.spending + 7_000);
    expect(after.spendingAfterToday).toBe((base.spendingAfterToday ?? 0) + 7_000);
  });

  it("tổng chi từng ngày: trọn ngày dù bị cắt trang, cộng lại đúng tổng, theo bộ lọc", async () => {
    await addExpense("day_a", 1_100, "2026-12-09" as LocalDate);
    await addExpense("day_b", 2_200, "2026-12-09" as LocalDate);
    const all = await listTransactions({ pageSize: 100 });
    expect(all.pagination.totalPages).toBe(1);
    expect(all.dailySpending.reduce((x, d) => x + d.amount, 0)).toBe(all.totals.spending);
    const day = all.dailySpending.find((d) => d.date === "2026-12-09")!.amount;
    expect(day).toBeGreaterThanOrEqual(3_300);

    const size = 10;
    const pages = await Promise.all(
      Array.from({ length: Math.ceil(all.items.length / size) }, (_, i) =>
        listTransactions({ pageSize: size, page: i + 1 }),
      ),
    );
    for (const p of pages)
      for (const d of p.dailySpending) expect(all.dailySpending).toContainEqual(d);

    const found = await listTransactions({ q: "day_a" });
    for (const d of found.dailySpending) expect(d.amount).toBe(1_100);
  });

  it("report my_cost explains the gap to overview spending (others' share)", async () => {
    const a = await sharingActions.createPerson({ name: "An" });
    if (!a.ok) throw new Error("createPerson");
    await addExpense("dinner", 6_000, "2026-12-10" as LocalDate);
    const shared = await sharingActions.upsertCostShare({
      moneyEpoch: 0,
      splitId: "dinner_1",
      kind: "split",
      myShare: 4_450,
      participants: [{ personId: a.data.id, amount: 1_550 }],
    });
    expect(shared.ok).toBe(true);

    const overview = await getOverview();
    const report = await getComparisonReport({});
    expect(report.measure).toBe("my_cost");
    expect(report.totals.spendingGap).toEqual({
      spending: overview.spending.thisPeriod.current,
      difference: 1_550,
    });
    expect(report.totals.current).toBe(overview.spending.thisPeriod.current - 1_550);

    const wallet = await getComparisonReport({ measure: "wallet" });
    expect(wallet.totals.spendingGap ?? null).toBeNull();
  });
});
