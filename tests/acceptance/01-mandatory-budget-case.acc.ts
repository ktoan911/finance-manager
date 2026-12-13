/**
 * Kịch bản 1 · Ca bắt buộc ¥30.000 / ¥36.000 (spec §4 "Ca kiểm thử bắt buộc", D6, D6a, D5 idempotency).
 */
import { describe, expect, it } from "vitest";
import { advanceBudget, transferBudget } from "@/server/actions/budget";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getOverview } from "@/server/queries/overview";
import {
  addExpense,
  CATEGORIES,
  expectOk,
  key,
  line,
  onboard,
  setToday,
  withFreshDb,
  type Ids,
} from "./support/app";

const A = "2026-11-25"; // kỳ hiện tại [25/11, 25/12)
const B = "2026-12-25"; // kỳ kế [25/12, 25/01)

withFreshDb();

async function arrangeA(ids: Ids) {
  // Đã chi 36.000 Ăn ngoài trong kỳ A (hai lần).
  await addExpense({
    date: "2026-11-28",
    accountId: ids.acc.cash,
    categoryId: ids.cat.dining,
    amount: 16_000,
  });
  await addExpense({
    date: "2026-12-10",
    accountId: ids.acc.bank,
    categoryId: ids.cat.dining,
    amount: 20_000,
  });
  // Chuyển 2.000 từ Mua sắm (A) sang Ăn ngoài (A).
  expectOk(
    await transferBudget({
      moneyEpoch: 0,
      idempotencyKey: key(),
      periodStart: A,
      fromCategoryId: ids.cat.shopping,
      toCategoryId: ids.cat.dining,
      amount: 2_000,
      reason: "Bù ăn ngoài",
    }),
    "transferBudget",
  );
}

const advanceInput = (ids: Ids, idempotencyKey: string) => ({
  idempotencyKey,
  toPeriodStart: A,
  toCategoryId: ids.cat.dining,
  fromPeriodStart: B,
  fromCategoryId: ids.cat.dining,
  amount: 4_000,
  reason: "Ứng ăn ngoài từ kỳ sau",
});

async function expectFinalState() {
  const a = await getBudgetPeriod({ anchor: "2026-12-13" });
  expect(a.period.start).toBe(A);
  const aDining = line(a.lines, CATEGORIES.dining);
  expect(aDining).toMatchObject({
    base: 30_000,
    transferIn: 2_000,
    advanceIn: 4_000,
    adjustedLimit: 36_000,
    spent: 36_000,
    remaining: 0,
  });
  // Mua sắm A chỉ đổi phân bổ, không chạm giao dịch: 20.000 − 2.000.
  expect(line(a.lines, CATEGORIES.shopping)).toMatchObject({
    transferOut: 2_000,
    remaining: 18_000,
  });

  const b = await getBudgetPeriod({ anchor: B });
  expect(b.period.start).toBe(B);
  expect(b.period.status).not.toBe("not_created"); // ứng từ kỳ tương lai tạo bản ghi kỳ (D6, D6a)
  expect(line(b.lines, CATEGORIES.dining)).toMatchObject({
    base: 30_000,
    advanceOut: 4_000,
    spent: 0,
    remaining: 26_000,
  });
  expect(b.movements.filter((m) => m.kind === "advance")).toHaveLength(1);

  const overview = await getOverview();
  expect(overview.advanceSummary).not.toBeNull();
  expect(overview.advanceSummary!.owedToNextPeriod).toBe(4_000);
  expect(overview.advanceSummary!.nextPeriodRemaining).toBe(26_000);
  expect(overview.advanceSummary!.nextPeriod.start).toBe(B);
}

describe("1 · Ca bắt buộc ¥30.000/¥36.000", () => {
  it("chi 36.000, chuyển 2.000, ứng 4.000 từ kỳ B: A 36.000/36.000/0, B 30.000 → 26.000", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    expect(ids.firstPeriodStart).toBe(A);
    await arrangeA(ids);
    const res = await advanceBudget({ moneyEpoch: 0, ...advanceInput(ids, key()) });
    expectOk(res, "advanceBudget");
    expect(res.ok && res.replayed).toBeFalsy();
    await expectFinalState();
  });

  it("gửi lại advance cùng idempotencyKey: replayed, vẫn chỉ trừ 4.000 một lần", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await arrangeA(ids);
    const k = key();
    const first = await advanceBudget({ moneyEpoch: 0, ...advanceInput(ids, k) });
    const again = await advanceBudget({ moneyEpoch: 0, ...advanceInput(ids, k) });
    const third = await advanceBudget({ moneyEpoch: 0, ...advanceInput(ids, k) });
    expect(expectOk(first).movement?.id).toBeTruthy();
    expect(again.ok && again.replayed).toBe(true);
    expect(third.ok && third.replayed).toBe(true);
    expect(expectOk(again).movement?.id).toBe(expectOk(first).movement?.id);
    await expectFinalState();
  });

  it("gửi song song (Promise.all × 5, cùng key): mọi lần đều ok, chỉ một movement", async () => {
    setToday("2026-12-13");
    const ids = await onboard();
    await arrangeA(ids);
    const k = key();
    const results = await Promise.all(
      Array.from({ length: 5 }, () => advanceBudget({ moneyEpoch: 0, ...advanceInput(ids, k) })),
    );
    for (const r of results) expectOk(r, "advanceBudget song song");
    const movementIds = new Set(results.map((r) => (r.ok ? r.data.movement?.id : null)));
    expect(movementIds.size).toBe(1);
    expect(results.filter((r) => r.ok && !r.replayed)).toHaveLength(1);
    await expectFinalState();
  });
});
