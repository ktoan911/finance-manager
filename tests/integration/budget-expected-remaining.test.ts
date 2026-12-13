/**
 * UI-12: chặn race ở server cho ứng kỳ sau và chuyển ngân sách bằng `expectedSourceRemaining`.
 * Số còn lại của nguồn lúc ghi khác số người dùng đã xem trước → CONFLICT kèm số mới, không ghi gì.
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

import * as budgetActions from "@/server/actions/budget";

const TODAY = "2026-12-13";
const A = "2026-11-25";
const B = "2026-12-25";
const key = () => crypto.randomUUID();
let t: TestDb;
const prev = process.env.APP_FIXED_NOW;
beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (prev === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = prev;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

const movementCount = async () => (await t.db.select().from(s.budgetMovements)).length;
const advance = (amount: number, extra: Record<string, unknown> = {}) =>
  budgetActions.advanceBudget({
    moneyEpoch: 0,
    idempotencyKey: key(),
    toPeriodStart: A,
    toCategoryId: FX.categories.dining,
    fromPeriodStart: B,
    fromCategoryId: FX.categories.dining,
    amount,
    ...extra,
  });

describe("UI-12: expectedSourceRemaining", () => {
  it.each([
    ["JPY", "¥30.000", "¥26.000"],
    ["VND", "30.000\u00a0₫", "26.000\u00a0₫"],
  ] as const)(
    "ứng kỳ sau (%s): khớp → ghi; lệch → CONFLICT kèm số mới, không ghi",
    async (currency, expectedMoney, currentMoney) => {
      await t.db.update(s.settings).set({ currency });
      // Kỳ B Ăn ngoài còn ¥26.000 (ca bắt buộc D6).
      const preview = await advance(1_000, { dryRun: true });
      expect(
        preview.ok && preview.data.effects.find((e) => e.periodStart === B)?.remainingBefore,
      ).toBe(26_000);
      const n0 = await movementCount();
      const stale = await advance(1_000, { expectedSourceRemaining: 30_000 });
      expect(stale).toMatchObject({
        ok: false,
        error: {
          code: "CONFLICT",
          details: { expectedSourceRemaining: 30_000, currentSourceRemaining: 26_000 },
          message: expect.stringContaining(`${expectedMoney} → ${currentMoney}`),
          fieldErrors: { expectedSourceRemaining: [`Hiện còn ${currentMoney}`] },
        },
      });
      expect(await movementCount()).toBe(n0);
      expect(await advance(1_000, { expectedSourceRemaining: 26_000 })).toMatchObject({ ok: true });
      expect(await movementCount()).toBe(n0 + 1);
    },
  );

  it("hai yêu cầu song song cùng số đã xem: yêu cầu sau thấy số đã đổi nên bị CONFLICT", async () => {
    const n0 = await movementCount();
    const results = await Promise.all([
      advance(1_000, { expectedSourceRemaining: 26_000 }),
      advance(2_000, { expectedSourceRemaining: 26_000 }),
    ]);
    const okCount = results.filter((r) => r.ok).length;
    const conflicts = results.filter((r) => !r.ok);
    expect(okCount).toBe(1);
    expect(conflicts).toHaveLength(1);
    const winner = results.find((r) => r.ok)!;
    const winnerAmount = winner.ok ? winner.data.movement!.amount : 0;
    expect(conflicts[0]).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", details: { currentSourceRemaining: 26_000 - winnerAmount } },
    });
    expect(await movementCount()).toBe(n0 + 1);
  });

  it("gửi lại cùng khóa sau khi đã ghi không bị CONFLICT dù số còn lại đã đổi", async () => {
    const input = {
      idempotencyKey: key(),
      toPeriodStart: A,
      toCategoryId: FX.categories.dining,
      fromPeriodStart: B,
      fromCategoryId: FX.categories.dining,
      amount: 1_000,
      expectedSourceRemaining: 26_000,
    };
    expect(await budgetActions.advanceBudget({ moneyEpoch: 0, ...input })).toMatchObject({
      ok: true,
    });
    expect(await budgetActions.advanceBudget({ moneyEpoch: 0, ...input })).toMatchObject({
      ok: true,
      replayed: true,
    });
  });

  it("chuyển ngân sách: lệch → CONFLICT; không gửi trường thì hành vi cũ giữ nguyên", async () => {
    await t.db.update(s.settings).set({ currency: "VND" });
    const base = {
      periodStart: A,
      fromCategoryId: FX.categories.groceries,
      toCategoryId: FX.categories.dining,
      amount: 500,
    };
    const dry = await budgetActions.transferBudget({
      moneyEpoch: 0,
      ...base,
      idempotencyKey: key(),
      dryRun: true,
    });
    const remaining = dry.ok
      ? dry.data.effects.find((e) => e.categoryId === FX.categories.groceries)!.remainingBefore
      : NaN;
    const n0 = await movementCount();
    const parallel = await Promise.all([
      budgetActions.transferBudget({
        moneyEpoch: 0,
        ...base,
        idempotencyKey: key(),
        expectedSourceRemaining: remaining,
      }),
      budgetActions.transferBudget({
        moneyEpoch: 0,
        ...base,
        idempotencyKey: key(),
        expectedSourceRemaining: remaining,
      }),
    ]);
    expect(parallel.filter((r) => r.ok)).toHaveLength(1);
    expect(parallel.find((r) => !r.ok)).toMatchObject({
      ok: false,
      error: {
        code: "CONFLICT",
        details: { currentSourceRemaining: remaining - 500 },
        fieldErrors: { expectedSourceRemaining: [expect.stringMatching(/\u00a0₫$/u)] },
      },
    });
    expect(await movementCount()).toBe(n0 + 1);
    expect(
      await budgetActions.transferBudget({ moneyEpoch: 0, ...base, idempotencyKey: key() }),
    ).toMatchObject({
      ok: true,
    });
  });
});
