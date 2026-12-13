/**
 * Kiểm định vòng 5: backend Đợt 2 (docs/reviews/w2-backend.md). `it.fails` = đang lỗi.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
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

import * as accountActions from "@/server/actions/accounts";
import * as cardActions from "@/server/actions/cards";
import * as goalsActions from "@/server/actions/goals";
import * as recurringActions from "@/server/actions/recurring";
import * as txActions from "@/server/actions/transactions";
import * as recurringQueries from "@/server/queries/recurring";
import * as goalsRepo from "@/server/repo/goals";

const key = () => crypto.randomUUID();
const setToday = (d: string) => (process.env.APP_FIXED_NOW = `${d}T03:00:00Z`);
let t: TestDb;
beforeEach(async () => {
  setToday("2026-12-13");
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture("2026-12-13"));
});
afterEach(() => t?.cleanup());

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
}

const cardPlans = async (cardId: string) =>
  (
    await t.db
      .select({ plan: s.plannedItems })
      .from(p.cardStatements)
      .innerJoin(s.plannedItems, eq(s.plannedItems.id, p.cardStatements.plannedItemId))
      .where(eq(p.cardStatements.cardAccountId, cardId))
  ).map((r) => r.plan);

describe("W2-1: lịch định kỳ không được sinh tiếp khi thời gian trôi", () => {
  it.fails(
    "W2-1: sau 6 tháng vẫn có khoản kế hoạch cho tháng tới mà không cần thao tác trên luật",
    async () => {
      const rule = okData(
        await recurringActions.createRecurringRule({
          idempotencyKey: key(),
          kind: "bill",
          name: "Tiền nhà",
          amount: 85_000,
          accountId: FX.accounts.bank,
          categoryId: FX.categories.rent,
          frequency: { kind: "monthly", dayOfMonth: 27 },
          startDate: "2026-12-01",
        }),
      ).rule;
      setToday("2027-06-13");
      await recurringQueries.getRecurringList(); // người dùng mở trang
      const items = await t.db
        .select({ date: s.plannedItems.date })
        .from(p.recurringOccurrences)
        .innerJoin(s.plannedItems, eq(s.plannedItems.id, p.recurringOccurrences.plannedItemId))
        .where(eq(p.recurringOccurrences.ruleId, rule.id));
      expect(items.map((i) => i.date)).toContain("2027-06-27");
    },
  );
});

describe("W2-2: kế hoạch trả thẻ không cập nhật khi quẹt/trả thẻ qua giao dịch thường", () => {
  it.fails(
    "W2-2: quẹt thêm ¥5.000 trong kỳ hiện tại → kế hoạch trả 10/01 tăng ¥5.000",
    async () => {
      okData(
        await cardActions.setCardSchedule({
          cardAccountId: FX.accounts.card,
          closingDay: 24,
          paymentDay: 10,
          paymentMonth: "next_month",
          paymentAccountId: FX.accounts.bank,
          effectiveFrom: "2026-10-01",
        }),
      );
      const before = (await cardPlans(FX.accounts.card)).find((x) => x.date === "2027-01-10")!;
      okData(
        await txActions.createTransaction({
          type: "expense",
          idempotencyKey: key(),
          date: "2026-12-12",
          accountId: FX.accounts.card,
          amount: 5_000,
          splits: [{ categoryId: FX.categories.shopping, amount: 5_000 }],
        }),
      );
      const after = (await cardPlans(FX.accounts.card)).find((x) => x.date === "2027-01-10")!;
      expect(after.amount).toBe(before.amount + 5_000);
    },
  );
});

describe("W2-3: dư nợ đầu của thẻ không có kế hoạch trả", () => {
  it.fails("W2-3: thẻ mới có dư nợ đầu ¥50.000 → có khoản kế hoạch trả ¥50.000", async () => {
    const card = okData(
      await accountActions.createAccount({
        idempotencyKey: key(),
        name: "Thẻ phụ",
        type: "credit_card",
        openingBalance: -50_000,
        openingDate: "2026-12-01",
      }),
    ).account;
    okData(
      await cardActions.setCardSchedule({
        cardAccountId: card.id,
        closingDay: 15,
        paymentDay: 10,
        paymentMonth: "next_month",
        paymentAccountId: FX.accounts.bank,
        effectiveFrom: "2026-12-01",
      }),
    );
    const plans = await t.db
      .select()
      .from(s.plannedItems)
      .where(
        and(eq(s.plannedItems.accountId, FX.accounts.bank), eq(s.plannedItems.status, "planned")),
      );
    const total = (await cardPlans(card.id)).reduce((a, x) => a + x.amount, 0);
    expect(plans.length).toBeGreaterThan(0);
    expect(total).toBe(50_000);
  });
});

describe("W2-4: chi bằng tiền quỹ rồi xóa giao dịch", () => {
  it.fails("W2-4: xóa khoản chi đã liên kết quỹ → số giữ trở lại như trước", async () => {
    const GOAL = FX.goals.travel;
    okData(
      await goalsActions.holdToGoal({
        idempotencyKey: key(),
        goalId: GOAL,
        periodStart: "2026-11-25",
        amount: 20_000,
      }),
    );
    const tx = okData(
      await txActions.createTransaction({
        type: "expense",
        idempotencyKey: key(),
        date: "2026-12-12",
        accountId: FX.accounts.bank,
        amount: 3_000,
        splits: [{ categoryId: FX.categories.shopping, amount: 3_000 }],
      }),
    ).transaction;
    okData(
      await goalsActions.linkGoalSpending({ goalId: GOAL, transactionId: tx.id, amount: 3_000 }),
    );
    expect(await goalsRepo.heldOf(t.db, GOAL)).toBe(17_000);
    okData(await txActions.deleteTransaction({ id: tx.id }));
    expect(await goalsRepo.heldOf(t.db, GOAL)).toBe(20_000);
  });
});

describe("hiệu năng: 200 luật định kỳ", () => {
  it("tạo 200 luật hằng tháng rồi đọc danh sách", async () => {
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      okData(
        await recurringActions.createRecurringRule({
          idempotencyKey: key(),
          kind: "bill",
          name: `Hóa đơn ${i}`,
          amount: 1_000 + i,
          accountId: FX.accounts.bank,
          categoryId: FX.categories.utilities,
          frequency: { kind: "monthly", dayOfMonth: 1 + (i % 28) },
          startDate: "2026-12-01",
        }),
      );
    }
    const tCreate = performance.now() - t0;
    const t1 = performance.now();
    const list = await recurringQueries.getRecurringList();
    const tList = performance.now() - t1;
    console.log(
      `[W2 perf] tạo 200 luật ${tCreate.toFixed(0)} ms, getRecurringList ${tList.toFixed(0)} ms`,
    );
    expect(list).toBeTruthy();
  }, 120_000);
});

describe("hiệu năng: 5 năm sao kê thẻ", () => {
  it("thẻ 5 năm, 3.000 lần quẹt: setCardSchedule và gọi lại (đồng bộ 60 kỳ)", async () => {
    const card = okData(
      await accountActions.createAccount({
        idempotencyKey: key(),
        name: "Thẻ 5 năm",
        type: "credit_card",
        openingBalance: 0,
        openingDate: "2021-12-01",
      }),
    ).account;
    const rows = Array.from({ length: 3000 }, (_, i) => {
      const d = new Date(Date.UTC(2021, 11, 1) + Math.floor((i * 1826) / 3000) * 86_400_000);
      return {
        id: `perf_${i}`,
        date: d.toISOString().slice(0, 10) as `${number}-${number}-${number}`,
        amount: 500 + (i % 700),
      };
    });
    for (let i = 0; i < rows.length; i += 200) {
      await t.db.insert(s.transactions).values(
        rows.slice(i, i + 200).map((r) => ({
          id: r.id,
          type: "expense" as const,
          date: r.date,
          amount: r.amount,
          accountId: card.id,
        })),
      );
      await t.db.insert(s.transactionSplits).values(
        rows.slice(i, i + 200).map((r) => ({
          transactionId: r.id,
          categoryId: FX.categories.shopping,
          amount: r.amount,
        })),
      );
    }
    const input = {
      cardAccountId: card.id,
      closingDay: 15,
      paymentDay: 10,
      paymentMonth: "next_month" as const,
      paymentAccountId: FX.accounts.bank,
      effectiveFrom: "2021-12-01",
    };
    const t0 = performance.now();
    okData(await cardActions.setCardSchedule(input));
    const first = performance.now() - t0;
    const t1 = performance.now();
    okData(await cardActions.setCardSchedule(input));
    const again = performance.now() - t1;
    console.log(
      `[W2 perf] 5 năm thẻ: lần đầu ${first.toFixed(0)} ms, gọi lại ${again.toFixed(0)} ms`,
    );
    expect(
      (
        await t.db
          .select()
          .from(p.cardStatements)
          .where(eq(p.cardStatements.cardAccountId, card.id))
      ).length,
    ).toBeGreaterThan(55);
  }, 120_000);
});
