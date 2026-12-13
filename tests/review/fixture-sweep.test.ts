/**
 * Kiểm định độc lập vòng 1b (docs/reviews/w1-foundation.md): fixture với MỌI "hôm nay" trong 3 năm
 * (gồm năm nhuận 2028), không chỉ 6 ngày như src/fixtures/fixtures.test.ts.
 */
import { afterEach, describe, expect, it } from "vitest";
import { addDays, isLocalDate, type LocalDate } from "@/domain/dates";
import { formatYen } from "@/domain/money";
import {
  buildFixture,
  FX,
  fixtureBudgetAmounts,
  fixtureCashflowVM,
  fixtureOverviewVM,
} from "@/fixtures";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

function* days(from: LocalDate, to: LocalDate): Generator<LocalDate> {
  for (let d = from; d < to; d = addDays(d, 1)) yield d;
}

describe("review FND: buildFixture(today) với mọi ngày 2026-01-01 … 2029-01-01", () => {
  it("xác định, ngày hợp lệ, giao dịch ≤ hôm nay, dòng tách khớp, ca bắt buộc D6, dòng cấu thành cộng đúng", () => {
    const failures: string[] = [];
    for (const today of days("2026-01-01", "2029-01-01")) {
      const fx = buildFixture(today);
      const fail = (msg: string) => failures.push(`${today}: ${msg}`);
      if (JSON.stringify(buildFixture(today)) !== JSON.stringify(fx)) fail("không xác định");

      for (const t of fx.transactions) {
        if (!isLocalDate(t.date)) fail(`ngày sai ${t.date}`);
        if (t.date > today) fail(`giao dịch tương lai ${t.id} ${t.date}`);
        const splits = fx.transactionSplits.filter((s) => s.transactionId === t.id);
        const isCat = t.type === "income" || t.type === "expense" || t.type === "refund";
        if (isCat && splits.reduce((a, s) => a + s.amount, 0) !== t.amount) fail(`split ≠ ${t.id}`);
        if (!isCat && splits.length) fail(`split trên ${t.type} ${t.id}`);
        if (!Number.isSafeInteger(t.amount)) fail(`tiền không nguyên ${t.id}`);
      }
      const txIds = new Set(fx.transactions.map((t) => t.id));
      for (const p of fx.plannedItems) {
        if (!isLocalDate(p.date)) fail(`planned ngày sai ${p.id}`);
        if (p.matchedTransactionId && !txIds.has(p.matchedTransactionId)) {
          fail(`planned ${p.id} khớp giao dịch không tồn tại`);
        }
        if (p.status === "planned" && p.matchedTransactionId)
          fail(`planned ${p.id} vừa planned vừa khớp`);
      }
      const periods = [...fx.budgetPeriods].sort((a, b) => (a.start < b.start ? -1 : 1));
      for (let i = 1; i < periods.length; i++) {
        if (periods[i]!.start !== periods[i - 1]!.endExclusive) fail("budget_periods hở/chồng");
      }

      const a = fixtureBudgetAmounts(fx, fx.periods.current.start).get(FX.categories.dining);
      const b = fixtureBudgetAmounts(fx, fx.periods.next.start).get(FX.categories.dining);
      if (a?.adjustedLimit !== 36_000 || a.spent !== 36_000 || a.remaining !== 0) {
        fail(`A ăn ngoài ${JSON.stringify(a)}`);
      }
      if (b?.base !== 30_000 || b.advanceOut !== 4_000 || b.remaining !== 26_000) {
        fail(`B ăn ngoài ${JSON.stringify(b)}`);
      }

      const ov = fixtureOverviewVM(fx);
      const s = ov.advanceSummary;
      const line = s
        ? `Bù kỳ sau ${formatYen(s.owedToNextPeriod)} · Kỳ sau còn ${formatYen(s.nextPeriodRemaining)}`
        : "null";
      if (line !== "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000") fail(line);

      const cf = fixtureCashflowVM(fx);
      const sum = cf.components.reduce((acc, c) => acc + c.amount, 0);
      if (sum !== cf.availableUntilPayday) fail(`Σ components ${sum} ≠ ${cf.availableUntilPayday}`);
      if (cf.nextPayday !== fx.periods.current.endExclusive) fail("nextPayday");
      for (const c of cf.components) {
        if (c.date && c.date >= cf.nextPayday) fail(`dòng cấu thành ở/ sau ngày lương ${c.date}`);
      }
      if (cf.shortfall && cf.availableUntilPayday >= 0) fail("có shortfall nhưng không âm");
      if (cf.availableUntilPayday < 0 && !cf.shortfall) fail("âm mà không có shortfall");
      if (failures.length > 20) break;
    }
    expect(failures).toEqual([]);
  });
});

describe("review FND: fixture ghi được vào DB thật ở các ngày biên", () => {
  let t: TestDb | undefined;
  afterEach(() => t?.cleanup());
  it.each([
    "2026-12-24",
    "2026-12-31",
    "2027-01-01",
    "2027-01-24",
    "2027-01-25",
    "2027-02-28",
    "2028-02-24",
    "2028-02-25",
    "2028-02-29",
    "2028-03-01",
  ] as const)("today=%s", async (today) => {
    t = await createTestDb();
    await insertFixture(t.db, buildFixture(today));
    await insertFixture(t.db, buildFixture(today), { reset: true });
  });
});
