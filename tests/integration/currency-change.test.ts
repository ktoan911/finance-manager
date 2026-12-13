/**
 * D18: đổi đơn vị tiền JPY ↔ VND trên DB libSQL đã migrate + fixture (auth mock).
 * Đổi qua lại, tổng không lệch, idempotent, dryRun không ghi, kỳ đã chốt có cờ xem lại.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import type { ChangeCurrencyInput } from "@/contracts";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import { savingsScenarios } from "@/db/savings-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" } },
    ),
    requireOwnerForRoute: vi.fn(),
  };
});

import * as budgetActions from "@/server/actions/budget";
import * as methodsActions from "@/server/actions/budget-methods";
import * as goalsActions from "@/server/actions/goals";
import { saveSavingsScenario } from "@/server/actions/savings";
import * as settingsActions from "@/server/actions/settings";
import * as txActions from "@/server/actions/transactions";
import * as goalsRepo from "@/server/repo/goals";
import * as overviewQueries from "@/server/queries/overview";
import * as settingsQueries from "@/server/queries/settings";

const TODAY = "2026-12-13";
const P = "2026-10-25";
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
  state.authorized = true;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

type R<T> =
  | { ok: true; data: T; replayed?: boolean }
  | { ok: false; error: { code: string; message: string } };
function must<T>(r: R<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

async function confirmFresh(input: ChangeCurrencyInput) {
  const preview = await settingsActions.changeCurrency({ ...input, dryRun: true });
  return preview.ok
    ? settingsActions.changeCurrency({
        ...input,
        previewFingerprint: preview.data.previewFingerprint!,
      })
    : preview;
}

const MONEY_TABLES = [
  "accounts",
  "goals",
  "categories",
  "transactions",
  "transaction_splits",
  "planned_items",
  "budget_allocations",
  "budget_movements",
  "period_snapshots",
  "budget_method_configs",
] as const;

async function dump() {
  const out: Record<string, unknown[]> = {};
  for (const table of MONEY_TABLES) {
    out[table] = await t.db.all(
      sql`SELECT * FROM ${sql.identifier(table)} ORDER BY ${sql.identifier("id")}`,
    );
  }
  out.settings = await t.db.all(sql`SELECT reserve_amount FROM settings`);
  return out;
}

async function assertInvariants() {
  const badSplits = await t.db.all(sql`
    SELECT t.id FROM transactions t JOIN transaction_splits sp ON sp.transaction_id = t.id
    GROUP BY t.id HAVING SUM(sp.amount) <> MAX(t.amount)`);
  expect(badSplits).toEqual([]);
  const badSnap = await t.db.all(sql`
    SELECT id FROM period_snapshots WHERE adjusted_limit <> base + adjustments + transfer_in
      - transfer_out + advance_in - advance_out + rollover_in - rollover_out
      OR remaining <> adjusted_limit - spent`);
  expect(badSnap).toEqual([]);
}

const allocTotals = async () =>
  (await t.db.all(
    sql`SELECT period_id, SUM(amount) AS total FROM budget_allocations GROUP BY period_id ORDER BY period_id`,
  )) as { period_id: string; total: number }[];

describe("D18: đổi đơn vị tiền", () => {
  it("dryRun đếm bản ghi nhưng không ghi gì", async () => {
    const before = await dump();
    const res = must(
      await settingsActions.changeCurrency({
        idempotencyKey: key(),
        to: "VND",
        mode: "convert",
        rateNum: 170,
        rateDen: 1,
        dryRun: true,
      }),
    );
    expect(res).toMatchObject({ dryRun: true, from: "JPY", to: "VND", changeId: null });
    expect(res.affected.transactions).toBeGreaterThan(0);
    expect(res.affected.transaction_splits).toBeGreaterThan(0);
    expect(res.affectedTotal).toBeGreaterThan(10);
    expect(res.settings.currency).toBe("JPY");
    expect(res.examples.length).toBeGreaterThan(0);
    expect(res.examples.length).toBeLessThanOrEqual(5);
    expect(res.examples.every((example) => example.after === example.before * 170)).toBe(true);
    expect(await dump()).toEqual(before);
    expect(await t.db.select().from(s.currencyChanges)).toHaveLength(0);
  });

  it("ví dụ lấy số đã làm tròn theo nhóm, khớp số thực khi ghi", async () => {
    // Hai hạn mức 5 và 5 cho tổng 5 ở tỷ giá 1/2. Hạn mức đầu được 3 sau khi cân tổng.
    await t.db.run(sql`UPDATE budget_allocations SET amount = 5 WHERE id IN (
      SELECT a.id FROM budget_allocations a JOIN budget_periods p ON p.id = a.period_id
      WHERE a.amount > 0 ORDER BY p.start DESC, a.id LIMIT 2
    )`);
    const input = {
      idempotencyKey: key(),
      to: "VND",
      mode: "convert",
      rateNum: 1,
      rateDen: 2,
    } as const;
    const preview = must(await settingsActions.changeCurrency({ ...input, dryRun: true }));
    const allocation = preview.examples.find((example) => example.table === "budget_allocations");
    expect(allocation).toMatchObject({ before: 5, after: 3 });
    const [before] = await t.db.all<{ amount: number }>(
      sql`SELECT amount FROM budget_allocations WHERE id = ${allocation!.recordId}`,
    );
    expect(before!.amount).toBe(allocation!.before);
    const saved = must(
      await settingsActions.changeCurrency({
        ...input,
        previewFingerprint: preview.previewFingerprint!,
      }),
    );
    expect(saved.examples).toEqual([]);
    const [after] = await t.db.all<{ amount: number }>(
      sql`SELECT amount FROM budget_allocations WHERE id = ${allocation!.recordId}`,
    );
    expect(after!.amount).toBe(allocation!.after);
  });

  it.each(["edit", "insert"])(
    "trả CONFLICT và giữ nguyên sổ khi bản xem trước cũ (%s)",
    async (change) => {
      const input = {
        idempotencyKey: key(),
        to: "VND",
        mode: "convert",
        rateNum: 180,
        rateDen: 1,
      } as const;
      const preview = must(await settingsActions.changeCurrency({ ...input, dryRun: true }));
      const confirm = { ...input, previewFingerprint: preview.previewFingerprint! };
      if (change === "edit") {
        await t.db.run(
          sql`UPDATE accounts SET opening_balance = opening_balance + 1 WHERE id = ${FX.accounts.bank}`,
        );
      } else {
        must(
          await txActions.createTransaction({
            moneyEpoch: 0,
            type: "expense",
            idempotencyKey: key(),
            date: TODAY,
            accountId: FX.accounts.bank,
            amount: 123,
            splits: [{ categoryId: FX.categories.dining, amount: 123 }],
          }),
        );
      }
      const fresh = must(await settingsActions.changeCurrency({ ...input, dryRun: true }));
      expect(fresh.previewFingerprint).not.toBe(preview.previewFingerprint);
      if (change === "edit") expect(fresh.affectedTotal).toBe(preview.affectedTotal);
      const before = await dump();
      const count = Object.values(fresh.displayAffected).reduce((sum, n) => sum + n, 0);
      expect(await settingsActions.changeCurrency(confirm)).toMatchObject({
        ok: false,
        error: { code: "CONFLICT", details: { currentRecordCount: count } },
      });
      expect(await dump()).toEqual(before);
      expect(await t.db.select().from(s.currencyChanges)).toEqual([]);
      expect((await settingsQueries.getAppStatus()).currency).toBe("JPY");
      expect(
        must(
          await settingsActions.changeCurrency({
            ...confirm,
            previewFingerprint: fresh.previewFingerprint!,
          }),
        ).settings.currency,
      ).toBe("VND");
    },
  );

  it("xác nhận thiếu dấu vân tay không ghi gì", async () => {
    const result = await settingsActions.changeCurrency({
      idempotencyKey: key(),
      to: "VND",
      mode: "relabel",
    });
    expect(result).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await t.db.select().from(s.currencyChanges)).toEqual([]);
  });

  it("xem trước trên sổ trống không tạo cài đặt hay lịch sử", async () => {
    const empty = await createTestDb();
    state.db = empty.db;
    try {
      const preview = must(
        await settingsActions.changeCurrency({
          idempotencyKey: key(),
          to: "VND",
          mode: "relabel",
          dryRun: true,
        }),
      );
      expect(preview.examples).toEqual([]);
      expect(preview.isEmpty).toBe(true);
      expect(preview.settings.currency).toBe("JPY");
      expect(await empty.db.select().from(s.settings)).toEqual([]);
      expect((await settingsQueries.getSettings()).currencyChanges).toEqual([]);
    } finally {
      await empty.cleanup();
    }
  });

  it("chỉ có số dư đầu vẫn cần xem trước", async () => {
    const empty = await createTestDb();
    state.db = empty.db;
    try {
      await empty.db.insert(s.accounts).values({
        name: "Ví tiền",
        type: "cash",
        openingBalance: -1000,
        openingDate: TODAY,
        includeInCashflow: true,
      });
      const preview = must(
        await settingsActions.changeCurrency({
          idempotencyKey: key(),
          to: "VND",
          mode: "relabel",
          dryRun: true,
        }),
      );
      expect(preview).toMatchObject({
        isEmpty: false,
        displayAffected: { accounts: 1 },
        examples: [{ before: -1000, after: -1000 }],
      });
    } finally {
      await empty.cleanup();
    }
  });

  it("chỉ có kịch bản tiết kiệm vẫn cần xem trước và giữ đơn vị lúc lưu", async () => {
    const empty = await createTestDb();
    state.db = empty.db;
    try {
      must(
        await saveSavingsScenario({
          moneyEpoch: 0,
          idempotencyKey: key(),
          name: "Tiết kiệm",
          computedCurrency: "JPY",
          calc: {
            startDate: TODAY,
            horizonMonths: 12,
            initialDeposit: 100_000,
            monthlyDeposit: 0,
            product: { termMonths: 12, ratePpm: 300, ordinaryRatePpm: 100 },
            tax: { kind: "japan" },
          },
        }),
      );
      const input = { idempotencyKey: key(), to: "VND", mode: "relabel" } as const;
      const preview = must(await settingsActions.changeCurrency({ ...input, dryRun: true }));
      expect(preview).toMatchObject({ isEmpty: false, displayAffected: {} });
      must(
        await settingsActions.changeCurrency({
          ...input,
          previewFingerprint: preview.previewFingerprint!,
        }),
      );
      expect(await empty.db.select().from(savingsScenarios)).toMatchObject([{ currency: "JPY" }]);
    } finally {
      await empty.cleanup();
    }
  });

  it("hai cách đổi đều xem trước số kỳ đã chốt và chỉ thêm cờ khi ghi", async () => {
    must(await budgetActions.closePeriod({ periodStart: P }));
    const flagsBefore = await t.db.select().from(s.periodReviewFlags);
    for (const mode of ["relabel", "convert"] as const) {
      const input = {
        idempotencyKey: key(),
        to: "VND",
        mode,
        ...(mode === "convert" ? { rateNum: 180, rateDen: 1 } : {}),
      } as const;
      const preview = must(await settingsActions.changeCurrency({ ...input, dryRun: true }));
      expect(preview).toMatchObject({ flaggedPeriods: 1, flaggedPeriodStarts: [P] });
    }
    expect(await t.db.select().from(s.periodReviewFlags)).toEqual(flagsBefore);
    must(await confirmFresh({ idempotencyKey: key(), to: "VND", mode: "relabel" }));
    expect(await t.db.select().from(s.periodReviewFlags)).toHaveLength(flagsBefore.length + 1);
  });

  it("chỉ đổi ký hiệu: số giữ nguyên, settings + AppStatus theo đơn vị mới", async () => {
    const before = await dump();
    const { moneyEpoch } = await settingsQueries.getAppStatus();
    const preview = must(
      await settingsActions.changeCurrency({
        idempotencyKey: key(),
        to: "VND",
        mode: "relabel",
        dryRun: true,
      }),
    );
    expect(Object.values(preview.displayAffected).some((n) => n > 1)).toBe(true);
    expect(preview.examples.length).toBeGreaterThan(0);
    expect(preview.examples.every((example) => example.before === example.after)).toBe(true);
    expect((await settingsQueries.getAppStatus()).moneyEpoch).toBe(moneyEpoch);
    const res = must(await confirmFresh({ idempotencyKey: key(), to: "VND", mode: "relabel" }));
    expect(res).toMatchObject({ mode: "relabel", affected: { settings: 1 }, rateNum: null });
    expect(res.settings.currency).toBe("VND");
    expect(await dump()).toEqual(before);
    expect(await settingsQueries.getAppStatus()).toMatchObject({
      currency: "VND",
      moneyEpoch: moneyEpoch + 1,
    });
    expect((await settingsQueries.getSettings()).settings.currency).toBe("VND");
    expect(await confirmFresh({ idempotencyKey: key(), to: "VND", mode: "relabel" })).toMatchObject(
      { ok: false, error: { code: "VALIDATION" } },
    );
  });

  it("SettingsVM trả lịch sử mới nhất trước, giữ chiều và phân số tỷ giá", async () => {
    const relabel = must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "VND",
        mode: "relabel",
      }),
    );
    const earlier = Date.UTC(2000, 0, 1);
    await t.db.run(
      sql`UPDATE currency_changes SET created_at = ${earlier} WHERE id = ${relabel.changeId}`,
    );
    const convert = must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "JPY",
        mode: "convert",
        rateNum: 3,
        rateDen: 2,
      }),
    );
    const { currencyChanges } = await settingsQueries.getSettings();
    expect(currencyChanges).toEqual([
      {
        id: convert.changeId,
        createdAt: expect.any(Number),
        from: "VND",
        to: "JPY",
        mode: "convert",
        rateNum: 3,
        rateDen: 2,
      },
      {
        id: relabel.changeId,
        createdAt: earlier,
        from: "JPY",
        to: "VND",
        mode: "relabel",
        rateNum: null,
        rateDen: null,
      },
    ]);
  });

  it("quy đổi qua lại theo tỷ giá: tổng không lệch, trở về đúng số cũ; kỳ đã chốt có cờ", async () => {
    must(await budgetActions.closePeriod({ periodStart: P }));
    const original = await dump();
    const totals = await allocTotals();
    const flagsBefore = (await t.db.select().from(s.periodReviewFlags)).length;

    const toVnd = must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "VND",
        mode: "convert",
        rateNum: 170,
        rateDen: 1,
      }),
    );
    expect(toVnd).toMatchObject({ dryRun: false, from: "JPY", to: "VND", flaggedPeriods: 1 });
    expect(toVnd.settings.currency).toBe("VND");
    expect(toVnd.settings.reserveAmount).toBe(30_000 * 170);
    await assertInvariants();
    expect(await allocTotals()).toEqual(totals.map((x) => ({ ...x, total: x.total * 170 })));
    expect((await t.db.select().from(s.periodReviewFlags)).length).toBe(flagsBefore + 1);
    // Ca bắt buộc D6 vẫn đúng sau quy đổi (×170).
    const ov = await overviewQueries.getOverview();
    expect(ov.advanceSummary).toMatchObject({
      owedToNextPeriod: 4_000 * 170,
      nextPeriodRemaining: 26_000 * 170,
    });

    // Tỷ giá lẻ (không chia hết) vẫn giữ bất biến.
    must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "JPY",
        mode: "convert",
        rateNum: 1,
        rateDen: 170,
      }),
    );
    expect(await dump()).toEqual(original);
    await assertInvariants();

    must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "VND",
        mode: "convert",
        rateNum: 1733,
        rateDen: 10,
      }),
    );
    await assertInvariants();
    const odd = await allocTotals();
    for (const [i, x] of totals.entries()) {
      expect(odd[i]!.total).toBe(Math.round((x.total * 1733) / 10));
    }
    expect(await t.db.select().from(s.currencyChanges)).toHaveLength(3);
  });

  it("idempotent: gửi lại và gửi song song cùng khóa chỉ quy đổi một lần", async () => {
    const { moneyEpoch } = await settingsQueries.getAppStatus();
    const input = {
      idempotencyKey: key(),
      to: "VND" as const,
      mode: "convert" as const,
      rateNum: 100,
      rateDen: 1,
    };
    const preview = must(await settingsActions.changeCurrency({ ...input, dryRun: true }));
    const confirm = { ...input, previewFingerprint: preview.previewFingerprint! };
    const [a, b] = await Promise.all([
      settingsActions.changeCurrency(confirm),
      settingsActions.changeCurrency(confirm),
    ]);
    must(a);
    must(b);
    expect([a, b].filter((r) => r.ok && r.replayed)).toHaveLength(1);
    expect(await settingsActions.changeCurrency(confirm)).toMatchObject({
      ok: true,
      replayed: true,
    });
    expect((await settingsQueries.getSettings()).settings.reserveAmount).toBe(3_000_000);
    expect(await t.db.select().from(s.currencyChanges)).toHaveLength(1);
    expect((await settingsQueries.getAppStatus()).moneyEpoch).toBe(moneyEpoch + 1);
    expect(await settingsActions.changeCurrency({ ...input, rateNum: 200 })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT" },
    });
  });

  it("tỷ giá làm số tiền thành 0 → VALIDATION, không ghi gì; thiếu tỷ giá → VALIDATION", async () => {
    const before = await dump();
    const res = await settingsActions.changeCurrency({
      idempotencyKey: key(),
      to: "VND",
      mode: "convert",
      rateNum: 1,
      rateDen: 1_000_000,
    });
    expect(res).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(await dump()).toEqual(before);
    expect((await settingsQueries.getSettings()).settings.currency).toBe("JPY");
    expect(
      await settingsActions.changeCurrency({ idempotencyKey: key(), to: "VND", mode: "convert" }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
  });

  it("cấu hình phương pháp ngân sách (JSON) cũng được quy đổi", async () => {
    must(
      await methodsActions.saveBudgetMethodConfig({
        moneyEpoch: 0,
        method: "envelope",
        enabled: true,
        params: { version: 1, envelopes: [{ categoryId: "cat_dining", limit: 35_000 }] },
      }),
    );
    must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "VND",
        mode: "convert",
        rateNum: 170,
        rateDen: 1,
      }),
    );
    const [row] = await t.db.all<{ params: string }>(
      sql`SELECT params FROM budget_method_configs WHERE method = 'envelope'`,
    );
    expect(JSON.parse(row!.params).envelopes[0].limit).toBe(35_000 * 170);
  });

  it("R6-1: dòng tách nhỏ không bị đẩy về 0/âm (phần dư lớn nhất); R6-2: số giữ mọi quỹ = quy đổi số cũ", async () => {
    must(await confirmFresh({ idempotencyKey: key(), to: "VND", mode: "relabel" }));
    const { moneyEpoch } = await settingsQueries.getAppStatus();
    const tx = must(
      await txActions.createTransaction({
        moneyEpoch,
        type: "expense",
        idempotencyKey: key(),
        date: "2026-12-12",
        accountId: FX.accounts.bank,
        amount: 1_000,
        splits: [
          { categoryId: FX.categories.shopping, amount: 255 },
          { categoryId: FX.categories.dining, amount: 255 },
          { categoryId: FX.categories.groceries, amount: 255 },
          { categoryId: FX.categories.train, amount: 235 },
        ],
      }),
    ).transaction;
    // Quỹ: nạp nhiều lần, rút, chi bằng quỹ (số lẻ để làm tròn lệch).
    for (const amount of [1_085, 2_255, 935]) {
      must(
        await goalsActions.holdToGoal({
          moneyEpoch,
          idempotencyKey: key(),
          goalId: FX.goals.travel,
          periodStart: "2026-11-25",
          amount,
        }),
      );
    }
    must(
      await goalsActions.releaseFromGoal({
        moneyEpoch,
        idempotencyKey: key(),
        goalId: FX.goals.travel,
        periodStart: "2026-11-25",
        amount: 1_275,
      }),
    );
    must(
      await goalsActions.linkGoalSpending({
        moneyEpoch,
        goalId: FX.goals.travel,
        transactionId: tx.id,
        amount: 1_000,
      }),
    );
    const heldBefore = await goalsRepo.heldOf(t.db, FX.goals.travel);
    expect(heldBefore).toBe(1_085 + 2_255 + 935 - 1_275 - 1_000);

    must(
      await confirmFresh({
        idempotencyKey: key(),
        to: "JPY",
        mode: "convert",
        rateNum: 1,
        rateDen: 170,
      }),
    );
    await assertInvariants();
    const splits = await t.db.all<{ amount: number }>(
      sql`SELECT amount FROM transaction_splits WHERE transaction_id = ${tx.id} ORDER BY sort_order`,
    );
    expect(splits.map((x) => x.amount)).toEqual([2, 2, 1, 1]);
    expect(await goalsRepo.heldOf(t.db, FX.goals.travel)).toBe(Math.round(heldBefore / 170));
  });

  it("R6-4: guard mở chỉ cho đổi cột tiền; cột khác của sổ cái vẫn bị chặn", async () => {
    must(await budgetActions.closePeriod({ periodStart: P }));
    await t.db.run(sql`INSERT OR IGNORE INTO ledger_reset_guard (id) VALUES (1)`);
    try {
      await t.db.run(sql`UPDATE budget_movements SET amount = amount + 1`);
      await t.db.run(sql`UPDATE period_snapshots SET spent = spent + 1, remaining = remaining - 1`);
      await expect(
        t.db.run(sql`UPDATE budget_movements SET kind = 'adjustment'`),
      ).rejects.toThrow();
      await expect(t.db.run(sql`UPDATE budget_movements SET reason = 'x'`)).rejects.toThrow();
      await expect(
        t.db.run(sql`UPDATE budget_movements SET idempotency_key = idempotency_key || 'x'`),
      ).rejects.toThrow();
      await expect(
        t.db.run(
          sql`UPDATE period_snapshots SET category_id = 'cat_rent' WHERE category_id IS NULL`,
        ),
      ).rejects.toThrow();
    } finally {
      await t.db.run(sql`DELETE FROM ledger_reset_guard`);
    }
  });

  it("sổ cái vẫn chỉ-thêm ngoài thao tác đổi đơn vị", async () => {
    await expect(t.db.run(sql`UPDATE budget_movements SET amount = amount + 1`)).rejects.toThrow();
  });

  it("chưa đăng nhập → UNAUTHORIZED", async () => {
    state.authorized = false;
    expect(
      await settingsActions.changeCurrency({ idempotencyKey: key(), to: "VND", mode: "relabel" }),
    ).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
  });
});
