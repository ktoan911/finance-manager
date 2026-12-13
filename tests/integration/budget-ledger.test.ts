/**
 * Sổ cái ngân sách trên DB libSQL thật đã migrate (D6, D6a): ca bắt buộc, gửi lại, gửi song song,
 * chuyển dư, đảo, chốt kỳ và cờ xem lại.
 */
import { afterEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import * as s from "@/db/schema";
import { createDb } from "@/db/create-client";
import { lineFor } from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import {
  allocationsRepo,
  budgetRepo,
  periodsRepo,
  reviewFlagsRepo,
  transactionsRepo,
  withWriteTransaction,
} from "@/server/repo";
import { createTestDb, type TestDb } from "../support/test-db";
import { buildWorld, newKey, type World } from "../support/world";

const TODAY = "2026-12-13" as LocalDate;
let t: TestDb;
afterEach(() => t?.cleanup());

async function scenarioA(): Promise<{ w: World; periodA: string }> {
  t = await createTestDb();
  const w = await buildWorld(t.db);
  const periodA = await withWriteTransaction(t.db, async (tx) => {
    const { period } = await periodsRepo.ensurePeriodContaining(tx, TODAY);
    // Chi ăn ngoài 36.000 trong kỳ A (một phần bằng thẻ: tính vào ngày mua).
    await transactionsRepo.createTransaction(tx, {
      type: "expense",
      date: "2026-11-28" as LocalDate,
      amount: 20_000,
      accountId: w.accounts.card,
      merchant: "Quán cơm A",
      splits: [{ categoryId: w.categories.dining, amount: 20_000 }],
    });
    await transactionsRepo.createTransaction(tx, {
      type: "expense",
      date: "2026-12-10" as LocalDate,
      amount: 16_000,
      accountId: w.accounts.bank,
      splits: [{ categoryId: w.categories.dining, amount: 16_000 }],
    });
    await budgetRepo.createBudgetTransfer(tx, {
      periodId: period.id,
      fromCategoryId: w.categories.shopping,
      toCategoryId: w.categories.dining,
      amount: 2_000,
      reason: "Bù ăn ngoài",
      idempotencyKey: newKey(),
    });
    return period.id;
  });
  return { w, periodA };
}

const advanceInput = (w: World, periodA: string, idempotencyKey: string) => ({
  toPeriodId: periodA,
  toCategoryId: w.categories.dining,
  from: { periodsAhead: 1 },
  fromCategoryId: w.categories.dining,
  amount: 4_000,
  reason: "Ứng kỳ sau",
  idempotencyKey,
});

async function lines(periodId: string, categoryId: string) {
  const period = await periodsRepo.getPeriod(t.db, periodId);
  return lineFor(await budgetRepo.computePeriodBudget(t.db, period), categoryId);
}

async function countAdvances() {
  const rows = await t.db
    .select()
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.kind, "advance"));
  return rows.length;
}

describe("ca bắt buộc D6: ¥30.000 / ¥36.000", () => {
  it("kỳ A còn 0, kỳ B (tạo khi ứng, base từ hạn mức mặc định) còn 26.000; gửi lại chỉ trừ một lần", async () => {
    const { w, periodA } = await scenarioA();
    const k = newKey();
    const first = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.createAdvance(tx, advanceInput(w, periodA, k)),
    );
    expect(first.replayed).toBe(false);
    expect(first.warnings).toEqual([]);

    expect(await lines(periodA, w.categories.dining)).toMatchObject({
      base: 30_000,
      transferIn: 2_000,
      advanceIn: 4_000,
      adjustedLimit: 36_000,
      spent: 36_000,
      remaining: 0,
    });
    const periodB = first.movement.fromPeriodId!;
    const b = await periodsRepo.getPeriod(t.db, periodB);
    expect([b.start, b.endExclusive]).toEqual(["2026-12-25", "2027-01-25"]);
    expect(await lines(periodB, w.categories.dining)).toMatchObject({
      base: 30_000,
      advanceOut: 4_000,
      adjustedLimit: 26_000,
      spent: 0,
      remaining: 26_000,
    });

    const again = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.createAdvance(tx, advanceInput(w, periodA, k)),
    );
    expect(again.replayed).toBe(true);
    expect(again.movement.id).toBe(first.movement.id);
    expect(await countAdvances()).toBe(1);
    expect((await lines(periodB, w.categories.dining)).remaining).toBe(26_000);
  });

  it("hai lần gửi song song (Promise.all) vẫn chỉ một lần", async () => {
    const { w, periodA } = await scenarioA();
    const k = newKey();
    const results = await Promise.all([
      withWriteTransaction(t.db, (tx) => budgetRepo.createAdvance(tx, advanceInput(w, periodA, k))),
      withWriteTransaction(t.db, (tx) => budgetRepo.createAdvance(tx, advanceInput(w, periodA, k))),
    ]);
    expect(results.map((r) => r.replayed).sort()).toEqual([false, true]);
    expect(results[0].movement.id).toBe(results[1].movement.id);
    expect(await countAdvances()).toBe(1);
    expect((await lines(results[0].movement.fromPeriodId!, w.categories.dining)).remaining).toBe(
      26_000,
    );
    expect(await t.db.select().from(s.budgetPeriods)).toHaveLength(2);
  });

  it("song song từ hai kết nối khác nhau (hai client) vẫn chỉ một lần", async () => {
    const { w, periodA } = await scenarioA();
    const other = await createDb({ url: t.url });
    try {
      const k = newKey();
      const results = await Promise.all([
        withWriteTransaction(t.db, (tx) =>
          budgetRepo.createAdvance(tx, advanceInput(w, periodA, k)),
        ),
        withWriteTransaction(other, (tx) =>
          budgetRepo.createAdvance(tx, advanceInput(w, periodA, k)),
        ),
      ]);
      expect(new Set(results.map((r) => r.movement.id)).size).toBe(1);
      expect(await countAdvances()).toBe(1);
    } finally {
      other.$client.close();
    }
  });

  it("cảnh báo khi ứng làm kỳ nguồn âm (vẫn ghi)", async () => {
    const { w, periodA } = await scenarioA();
    const preview = await budgetRepo.previewAdvance(t.db, {
      toPeriodId: periodA,
      periodsAhead: 1,
      fromCategoryId: w.categories.dining,
      amount: 35_000,
    });
    expect(preview).toMatchObject({
      remainingBefore: 30_000,
      remainingAfter: -5_000,
      wouldGoNegative: true,
    });
    expect(preview.sourcePeriod).toMatchObject({ id: null, start: "2026-12-25", projected: true });
    const res = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.createAdvance(tx, { ...advanceInput(w, periodA, newKey()), amount: 35_000 }),
    );
    expect(res.warnings).toEqual([
      expect.objectContaining({
        code: "SOURCE_PERIOD_NEGATIVE",
        categoryId: w.categories.dining,
        remaining: -5_000,
      }),
    ]);
  });

  it("chuyển ngân sách không chạm giao dịch hay số dư", async () => {
    const { periodA } = await scenarioA();
    const before = await t.db.select().from(s.transactions);
    expect(before).toHaveLength(2);
    const period = await periodsRepo.getPeriod(t.db, periodA);
    const comp = await budgetRepo.computePeriodBudget(t.db, period);
    expect(comp.totals.transferIn).toBe(comp.totals.transferOut);
  });
});

describe("đảo movement", () => {
  it("chỉ đảo được một lần; gửi lại cùng key trả kết quả gốc", async () => {
    const { w, periodA } = await scenarioA();
    const adv = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.createAdvance(tx, advanceInput(w, periodA, newKey())),
    );
    const k = newKey();
    const rev = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.reverseMovement(tx, {
        movementId: adv.movement.id,
        reason: "Nhầm",
        idempotencyKey: k,
      }),
    );
    expect(rev.replayed).toBe(false);
    const replay = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.reverseMovement(tx, { movementId: adv.movement.id, idempotencyKey: k }),
    );
    expect(replay).toMatchObject({ replayed: true, movement: { id: rev.movement.id } });
    await expect(
      withWriteTransaction(t.db, (tx) =>
        budgetRepo.reverseMovement(tx, { movementId: adv.movement.id, idempotencyKey: newKey() }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      withWriteTransaction(t.db, (tx) =>
        budgetRepo.reverseMovement(tx, { movementId: rev.movement.id, idempotencyKey: newKey() }),
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await lines(adv.movement.fromPeriodId!, w.categories.dining)).remaining).toBe(30_000);
    expect((await lines(periodA, w.categories.dining)).remaining).toBe(-4_000);
  });
});

describe("chốt kỳ, chuyển dư, cờ xem lại", () => {
  it("chốt hai lần / chạy lại chuyển dư không sinh trùng; không chuyển phần đã dùng để bù", async () => {
    const { w, periodA } = await scenarioA();
    await withWriteTransaction(t.db, (tx) =>
      budgetRepo.createAdvance(tx, advanceInput(w, periodA, newKey())),
    );
    await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.createTransaction(tx, {
        type: "expense",
        date: "2026-12-01" as LocalDate,
        amount: 5_000,
        accountId: w.accounts.cash,
        splits: [{ categoryId: w.categories.shopping, amount: 5_000 }],
      }),
    );
    const today = "2026-12-26" as LocalDate;
    const first = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.closePeriod(tx, periodA, today),
    );
    expect(first.replayed).toBe(false);
    const shopping = first.rolloverMovements.find(
      (m) => m.fromCategoryId === w.categories.shopping,
    );
    // Mua sắm: 10.000 − 2.000 đã chuyển bù − 5.000 chi = 3.000.
    expect(shopping?.amount).toBe(3_000);
    expect(
      first.rolloverMovements.find((m) => m.fromCategoryId === w.categories.dining),
    ).toBeUndefined();

    const second = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.closePeriod(tx, periodA, today),
    );
    expect(second.replayed).toBe(true);
    const rerun = await withWriteTransaction(t.db, (tx) => budgetRepo.rerunRollover(tx, periodA));
    expect(rerun.inserted).toBe(0);
    const rollovers = await t.db
      .select()
      .from(s.budgetMovements)
      .where(
        and(eq(s.budgetMovements.kind, "rollover"), eq(s.budgetMovements.fromPeriodId, periodA)),
      );
    expect(rollovers).toHaveLength(first.rolloverMovements.length);

    // Kỳ B nhận dư Mua sắm 3.000 (carry) và vẫn bị ứng 4.000 ở Ăn ngoài.
    const b = first.nextPeriod.id;
    expect(await lines(b, w.categories.shopping)).toMatchObject({
      base: 10_000,
      rolloverIn: 3_000,
      remaining: 13_000,
    });
    expect((await lines(b, w.categories.dining)).remaining).toBe(26_000);
  });

  it("sửa giao dịch cũ thuộc kỳ đã chốt: tạo cờ, snapshot giữ nguyên; kỳ đã chốt chặn sửa base, điều chỉnh có cờ", async () => {
    const { w, periodA } = await scenarioA();
    const old = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.date, "2026-12-10"))
      .get();
    await withWriteTransaction(t.db, (tx) =>
      budgetRepo.closePeriod(tx, periodA, "2026-12-26" as LocalDate),
    );
    const snapBefore = await budgetRepo.getSnapshot(t.db, periodA);

    const upd = await withWriteTransaction(t.db, (tx) =>
      transactionsRepo.updateTransaction(tx, old!.id, {
        type: "expense",
        date: "2026-12-10" as LocalDate,
        amount: 18_000,
        accountId: w.accounts.bank,
        splits: [{ categoryId: w.categories.dining, amount: 18_000 }],
      }),
    );
    expect(upd.flaggedPeriodIds).toEqual([periodA]);
    const flags = await reviewFlagsRepo.listReviewFlags(t.db, {
      periodId: periodA,
      unresolvedOnly: true,
    });
    expect(flags).toEqual([
      expect.objectContaining({ reason: "transaction_updated", transactionId: old!.id }),
    ]);
    expect(await budgetRepo.getSnapshot(t.db, periodA)).toEqual(snapBefore);
    // Số liệu sống thay đổi nhưng snapshot không.
    expect((await lines(periodA, w.categories.dining)).spent).toBe(38_000);
    expect(snapBefore.find((l) => l.categoryId === w.categories.dining)?.spent).toBe(36_000);

    await expect(
      withWriteTransaction(t.db, (tx) =>
        allocationsRepo.setAllocation(tx, {
          periodId: periodA,
          categoryId: w.categories.dining,
          amount: 40_000,
        }),
      ),
    ).rejects.toMatchObject({ code: "PERIOD_CLOSED" });
    await expect(
      withWriteTransaction(t.db, (tx) =>
        budgetRepo.createBudgetTransfer(tx, {
          periodId: periodA,
          fromCategoryId: w.categories.grocery,
          toCategoryId: w.categories.dining,
          amount: 1,
          idempotencyKey: newKey(),
        }),
      ),
    ).rejects.toMatchObject({ code: "PERIOD_CLOSED" });
    const adj = await withWriteTransaction(t.db, (tx) =>
      budgetRepo.createBudgetAdjustment(tx, {
        periodId: periodA,
        categoryId: w.categories.dining,
        amount: 2_000,
        reason: "Bù phần sửa sau chốt",
        idempotencyKey: newKey(),
      }),
    );
    expect(adj.flaggedPeriodIds).toEqual([periodA]);
    // Không có ứng trong kịch bản này: 30.000 + 2.000 + 2.000 (điều chỉnh) − 38.000 = −4.000.
    expect(await lines(periodA, w.categories.dining)).toMatchObject({
      adjustments: 2_000,
      remaining: -4_000,
    });

    const resolved = await withWriteTransaction(t.db, (tx) =>
      reviewFlagsRepo.resolveReviewFlag(tx, flags[0]!.id, "Đã bù"),
    );
    expect(resolved.resolvedAt).not.toBeNull();
  });

  it("kỳ đang mở: sửa hạn mức cơ bản ghi đè; kỳ rỗng tính được", async () => {
    t = await createTestDb();
    const w = await buildWorld(t.db);
    const period = await withWriteTransaction(
      t.db,
      async (tx) => (await periodsRepo.ensurePeriodContaining(tx, TODAY)).period,
    );
    const empty = await budgetRepo.computePeriodBudget(t.db, period);
    expect(empty.totals).toMatchObject({ spent: 0, base: 168_000, remaining: 168_000 });
    await withWriteTransaction(t.db, (tx) =>
      allocationsRepo.setAllocation(tx, {
        periodId: period.id,
        categoryId: w.categories.dining,
        amount: 25_000,
      }),
    );
    expect((await lines(period.id, w.categories.dining)).base).toBe(25_000);
    // Tạo lại kỳ (idempotent) không ghi đè hạn mức đã sửa.
    await withWriteTransaction(t.db, (tx) => allocationsRepo.seedDefaultAllocations(tx, period.id));
    expect((await lines(period.id, w.categories.dining)).base).toBe(25_000);
  });
});
