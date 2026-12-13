import { describe, expect, it } from "vitest";
import type { LocalDate } from "../dates";
import { payPeriodContaining, shiftPeriod } from "../dates";
import { yen } from "../money";
import {
  applyMyShare,
  averageOfCompletedPeriods,
  breakdownBy,
  buildSpendEntries,
  compareToAverage,
  comparePeriods,
  compareTotals,
  filterEntries,
  listPreviousPeriods,
  roundDiv,
  sameDayComparison,
  sortBreakdown,
  summarizeSpending,
  type ReportCategory,
  type ReportTransaction,
} from "./index";

const cats: ReportCategory[] = [
  { id: "rent", name: "Tiền nhà", group: "fixed" },
  { id: "food", name: "Ăn ngoài", group: "flexible" },
  { id: "groc", name: "Đi chợ", group: "essential" },
  { id: "gift", name: "Quà", group: "one_off" },
  { id: "misc", name: "Khác", group: null },
];

let n = 0;
const tx = (
  type: ReportTransaction["type"],
  date: string,
  splits: [string, number][],
  extra: Partial<ReportTransaction> = {},
): ReportTransaction => ({
  id: `t${++n}`,
  type,
  date: date as LocalDate,
  accountId: "bank",
  merchant: null,
  splits: splits.map(([categoryId, amount]) => ({ categoryId, amount })),
  ...extra,
});
const R = (a: string, b: string) => ({ start: a as LocalDate, endExclusive: b as LocalDate });

describe("buildSpendEntries / summarizeSpending", () => {
  it("counts expense (+) and refund (−) by refund date; ignores transfer/income/adjustment/deleted", () => {
    const entries = buildSpendEntries(
      [
        tx("expense", "2026-12-01", [["food", 1000]], { id: "e1" }),
        tx("refund", "2026-12-10", [["food", 300]], { id: "r1", refundOfTransactionId: "e1" }),
        tx("transfer", "2026-12-02", [], { id: "x" }),
        tx("income", "2026-12-03", [["food", 5000]]),
        tx("adjustment", "2026-12-04", []),
        tx("expense", "2026-12-05", [["food", 999]], { deleted: true }),
      ],
      cats,
    );
    expect(entries.map((e) => [e.transactionId, e.amount])).toEqual([
      ["e1", 1000],
      ["r1", -300],
    ]);
    // Hoàn ở kỳ sau không sửa kỳ gốc
    expect(summarizeSpending(entries, R("2026-12-01", "2026-12-08")).total).toBe(1000);
    expect(summarizeSpending(entries, R("2026-12-08", "2026-12-15")).total).toBe(-300);
    expect(summarizeSpending(entries, R("2026-12-01", "2026-12-15"))).toMatchObject({
      total: 700,
      purchaseCount: 1,
    });
  });

  it("groups by category group, split override and 'unassigned'; groups always sum to total", () => {
    const entries = buildSpendEntries(
      [
        tx("expense", "2026-12-01", [
          ["rent", 70000],
          ["groc", 3000],
          ["food", 1200],
          ["gift", 5000],
          ["misc", 400],
        ]),
        {
          ...tx("expense", "2026-12-02", []),
          splits: [{ categoryId: "food", amount: 800, group: "one_off" }],
        },
        tx("expense", "2026-12-03", [["unknown-cat", 100]]),
      ],
      cats,
    );
    const s = summarizeSpending(entries, R("2026-12-01", "2026-12-31"));
    expect(s.byGroup).toEqual({
      fixed: 70000,
      essential: 3000,
      flexible: 1200,
      one_off: 5800,
      unassigned: 500,
    });
    expect(Object.values(s.byGroup).reduce((a, b) => a + b, 0)).toBe(s.total);
    expect(s.total).toBe(80500);
  });

  it("rejects non-integer amounts", () => {
    expect(() =>
      buildSpendEntries([tx("expense", "2026-12-01", [["food", 10.5]])], cats),
    ).toThrow();
  });

  it("filters by account, category, merchant and group", () => {
    const entries = buildSpendEntries(
      [
        tx("expense", "2026-12-01", [["food", 100]], { accountId: "a", merchant: " Lawson  " }),
        tx("expense", "2026-12-01", [["groc", 200]], { accountId: "b", merchant: "ＬＡＷＳＯＮ" }),
        tx("expense", "2026-12-01", [["food", 300]], { accountId: "b" }),
      ],
      cats,
    );
    expect(filterEntries(entries, { accountIds: ["b"] })).toHaveLength(2);
    expect(filterEntries(entries, { categoryIds: ["food"] })).toHaveLength(2);
    expect(filterEntries(entries, { merchants: ["LAWSON"] })).toHaveLength(1);
    expect(filterEntries(entries, { merchants: [null] })).toHaveLength(1);
    expect(filterEntries(entries, { groups: ["essential"], accountIds: ["b"] })).toHaveLength(1);
    expect(filterEntries(entries, {})).toHaveLength(3);
  });
});

describe("sameDayComparison", () => {
  it("compares the same number of elapsed days (19 days: 25/11–13/12 vs 25/10–12/11)", () => {
    const c = sameDayComparison(
      R("2026-11-25", "2026-12-25"),
      R("2026-10-25", "2026-11-25"),
      "2026-12-13",
    );
    expect(c.elapsedDays).toBe(19);
    expect(c.currentRange).toEqual(R("2026-11-25", "2026-12-14"));
    expect(c.comparisonRange).toEqual(R("2026-10-25", "2026-11-13"));
    expect(c).toMatchObject({
      currentIsPartial: true,
      clamped: false,
      lengthsDiffer: false,
      notStarted: false,
    });
  });

  it("clamps when the comparison period is shorter (month with 28 days)", () => {
    const c = sameDayComparison(
      R("2026-03-01", "2026-04-01"),
      R("2026-02-01", "2026-03-01"),
      "2026-03-30",
    );
    expect(c.elapsedDays).toBe(30);
    expect(c.comparisonDays).toBe(28);
    expect(c.clamped).toBe(true);
    expect(c.lengthsDiffer).toBe(true);
    expect(c.comparisonRange).toEqual(R("2026-02-01", "2026-03-01"));
  });

  it("compares whole previous period for a completed period and flags different lengths", () => {
    const c = sameDayComparison(
      R("2026-03-01", "2026-04-01"),
      R("2026-02-01", "2026-03-01"),
      "2026-04-20",
    );
    expect(c.currentIsPartial).toBe(false);
    expect(c.elapsedDays).toBe(31);
    expect(c.comparisonDays).toBe(28);
    expect(c.lengthsDiffer).toBe(true);
    expect(c.clamped).toBe(false);
  });

  it("handles last day of period (complete only the day after), not-started periods and first day", () => {
    const cur = R("2026-12-01", "2027-01-01");
    const prev = R("2026-11-01", "2026-12-01");
    expect(sameDayComparison(cur, prev, "2026-12-31").currentIsPartial).toBe(true);
    expect(sameDayComparison(cur, prev, "2026-12-31").elapsedDays).toBe(31);
    expect(sameDayComparison(cur, prev, "2027-01-01").currentIsPartial).toBe(false);
    expect(sameDayComparison(cur, prev, "2026-12-01").elapsedDays).toBe(1);
    const future = sameDayComparison(cur, prev, "2026-11-20");
    expect(future).toMatchObject({ notStarted: true, elapsedDays: 0, comparisonDays: 0 });
  });

  it("works across the year boundary with ISO weeks", () => {
    const cur = R("2026-12-28", "2027-01-04");
    const prev = shiftPeriod("week", cur, -1, { payDay: 25 });
    expect(prev).toEqual(R("2026-12-21", "2026-12-28"));
    const c = sameDayComparison(cur, prev, "2027-01-01");
    expect(c.elapsedDays).toBe(5);
    expect(c.comparisonRange).toEqual(R("2026-12-21", "2026-12-26"));
  });

  it("supports a stored transitional period as the comparison", () => {
    const c = sameDayComparison(
      R("2026-12-25", "2027-01-25"),
      R("2026-12-10", "2026-12-25"),
      "2027-01-10",
    );
    expect(c.elapsedDays).toBe(17);
    expect(c.comparisonDays).toBe(15);
    expect(c.clamped).toBe(true);
  });
});

describe("comparePeriods / compareTotals", () => {
  const entries = buildSpendEntries(
    [
      tx("expense", "2026-10-26", [["food", 1000]]),
      tx("expense", "2026-11-14", [["food", 5000]]), // ngoài 19 ngày đầu của kỳ trước
      tx("expense", "2026-11-26", [["food", 1500]]),
      tx("expense", "2026-12-20", [["food", 7000]]), // sau asOf
    ],
    cats,
  );
  it("uses only elapsed days on both sides", () => {
    const r = comparePeriods(
      entries,
      R("2026-11-25", "2026-12-25"),
      R("2026-10-25", "2026-11-25"),
      "2026-12-13",
    );
    expect(r).toMatchObject({
      current: 1500,
      comparison: 1000,
      difference: 500,
      noDenominator: false,
    });
    expect(r.ratio).toBeCloseTo(0.5);
    expect(r.currentHasData && r.comparisonHasData).toBe(true);
  });
  it("reports no denominator and missing data", () => {
    const r = comparePeriods(
      [],
      R("2026-11-25", "2026-12-25"),
      R("2026-10-25", "2026-11-25"),
      "2026-12-13",
    );
    expect(r).toMatchObject({
      current: 0,
      comparison: 0,
      ratio: null,
      noDenominator: true,
      currentHasData: false,
    });
    expect(compareTotals(yen(100), yen(0))).toMatchObject({ ratio: null, difference: 100 });
    expect(compareTotals(yen(-50), yen(-100)).ratio).toBeCloseTo(0.5);
  });
  it("not-started period yields zero without throwing", () => {
    const r = comparePeriods(
      entries,
      R("2027-01-01", "2027-02-01"),
      R("2026-12-01", "2027-01-01"),
      "2026-12-13",
    );
    expect(r.current).toBe(0);
    expect(r.days.notStarted).toBe(true);
  });
});

describe("averageOfCompletedPeriods", () => {
  const ctx = { payDay: 25 };
  const current = payPeriodContaining("2026-12-13", 25);
  const entries = buildSpendEntries(
    [
      tx("expense", "2026-09-05", [["food", 1000]]),
      tx("expense", "2026-10-30", [["food", 2000]]),
      tx("expense", "2026-10-05", [["food", 4001]]),
      tx("expense", "2026-12-05", [["food", 9999]]), // kỳ đang chạy
    ],
    cats,
  );
  const candidates = listPreviousPeriods("payPeriod", current, ctx, 6);

  it("lists previous periods newest first", () => {
    expect(candidates[0]).toEqual(R("2026-10-25", "2026-11-25"));
    expect(candidates[1]).toEqual(R("2026-09-25", "2026-10-25"));
  });

  it("excludes the running period and averages up to N completed periods (unrounded then rounded)", () => {
    const a = averageOfCompletedPeriods({
      entries,
      candidates: [current, ...candidates],
      asOf: "2026-12-13",
      dataStart: "2026-08-01",
    });
    expect(a.excluded[0]).toEqual({ range: current, reason: "not_completed" });
    expect(a.used.map((u) => u.total)).toEqual([2000, 4001, 1000]);
    expect(a.sampleCount).toBe(3);
    expect(a.insufficient).toBe(false);
    expect(a.sum).toBe(7001);
    expect(a.averageExact).toBeCloseTo(7001 / 3);
    expect(a.average).toBe(2334);
  });

  it("includes ¥0 periods that have data coverage, excludes periods before the data start", () => {
    const a = averageOfCompletedPeriods({
      entries: [],
      candidates,
      asOf: "2026-12-13",
      dataStart: "2026-09-25",
      count: 5,
    });
    expect(a.used.map((u) => u.total)).toEqual([0, 0]);
    expect(a.excluded.map((e) => e.reason)).toEqual(["no_data", "no_data", "no_data", "no_data"]);
    expect(a.average).toBe(0);
    expect(a.insufficient).toBe(true);
  });

  it("marks a period that starts before the data as partial_data", () => {
    const a = averageOfCompletedPeriods({
      entries,
      candidates,
      asOf: "2026-12-13",
      dataStart: "2026-10-01",
      count: 3,
    });
    expect(a.used).toHaveLength(1);
    expect(a.excluded.find((e) => e.range.start === "2026-09-25")?.reason).toBe("partial_data");
    expect(a.excluded.find((e) => e.range.start === "2026-08-25")?.reason).toBe("no_data");
  });

  it("returns null average without sample and with no data at all", () => {
    const a = averageOfCompletedPeriods({
      entries: [],
      candidates,
      asOf: "2026-12-13",
      dataStart: null,
    });
    expect(a).toMatchObject({
      sampleCount: 0,
      average: null,
      averageExact: null,
      insufficient: true,
    });
    expect(compareToAverage(yen(100), a)).toBeNull();
  });

  it("validates count 1–12", () => {
    for (const count of [0, 13, 1.5]) {
      expect(() =>
        averageOfCompletedPeriods({
          entries,
          candidates,
          asOf: "2026-12-13",
          dataStart: null,
          count,
        }),
      ).toThrow(RangeError);
    }
  });

  it("compares a partial current period with the full-period average without double rounding", () => {
    const a = averageOfCompletedPeriods({
      entries,
      candidates,
      asOf: "2026-12-13",
      dataStart: "2026-08-01",
    });
    const c = compareToAverage(yen(2000), a)!;
    // (2000*3 − 7001)/3 = −333.67 → −334
    expect(c.difference).toBe(-334);
    expect(c.comparison).toBe(2334);
    expect(c.noDenominator).toBe(false);
  });

  it("roundDiv rounds half away from zero", () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(-5, 2)).toBe(-3);
    expect(roundDiv(4, 3)).toBe(1);
    expect(roundDiv(-4, 3)).toBe(-1);
    expect(roundDiv(0, 3)).toBe(0);
    expect(() => roundDiv(1, 0)).toThrow(RangeError);
  });
});

describe("breakdownBy", () => {
  const entries = buildSpendEntries(
    [
      tx(
        "expense",
        "2026-12-01",
        [
          ["food", 700],
          ["food", 300],
        ],
        { id: "a", merchant: "Quán cơm A" },
      ),
      tx(
        "expense",
        "2026-12-02",
        [
          ["food", 500],
          ["groc", 500],
        ],
        { id: "b", merchant: "Quán cơm A" },
      ),
      tx("expense", "2026-12-03", [["groc", 2000]], { id: "c", merchant: null }),
      tx("refund", "2026-12-09", [["food", 400]], {
        id: "r",
        merchant: "Quán cơm A",
        refundOfTransactionId: "a",
      }),
      tx("refund", "2026-12-09", [["groc", 100]], {
        id: "r2",
        merchant: null,
        refundOfTransactionId: "zz",
      }),
    ],
    cats,
  );
  const range = R("2026-12-01", "2026-12-31");

  it("counts distinct purchases per merchant; split lines and refunds do not inflate the count", () => {
    const b = breakdownBy(entries, "merchant", range);
    const a = b.rows.find((r) => r.key === "Quán cơm A")!;
    expect(a).toMatchObject({
      purchaseCount: 2,
      total: 1600,
      average: 800,
      transactionIds: ["a", "b"],
      refundTransactionIds: ["r"],
    });
    const none = b.rows.find((r) => r.key === null)!;
    expect(none).toMatchObject({ purchaseCount: 1, total: 1900, linkedOriginalIds: ["zz"] });
    expect(b.distinctPurchaseCount).toBe(3);
    expect(b.total).toBe(3500);
  });

  it("same transaction split across two categories appears in both rows; two splits in one category count once", () => {
    const b = breakdownBy(entries, "category", range);
    const food = b.rows.find((r) => r.key === "food")!;
    const groc = b.rows.find((r) => r.key === "groc")!;
    expect(food).toMatchObject({ purchaseCount: 2, total: 1100, transactionIds: ["a", "b"] });
    expect(groc).toMatchObject({ purchaseCount: 2, total: 2400, transactionIds: ["b", "c"] });
    expect(b.rows.reduce((s, r) => s + r.total, 0)).toBe(b.total);
    expect(b.rows.reduce((s, r) => s + r.purchaseCount, 0)).toBeGreaterThan(
      b.distinctPurchaseCount,
    );
  });

  it("refund-only rows have zero purchases and average null", () => {
    const only = buildSpendEntries(
      [tx("refund", "2026-12-01", [["food", 300]], { merchant: "X" })],
      cats,
    );
    const b = breakdownBy(only, "merchant");
    expect(b.rows[0]).toMatchObject({ purchaseCount: 0, total: -300, average: null });
    expect(b.distinctPurchaseCount).toBe(0);
  });

  it("is limited to the range, and groups by spending group", () => {
    const b = breakdownBy(entries, "group", R("2026-12-02", "2026-12-03"));
    expect(b.rows.map((r) => r.key).sort()).toEqual(["essential", "flexible"]);
  });

  it("sorts stably with nulls last", () => {
    const rows = breakdownBy(entries, "merchant", range).rows;
    expect(sortBreakdown(rows, "name", "asc").map((r) => r.key)).toEqual(["Quán cơm A", null]);
    expect(sortBreakdown(rows, "name", "desc").map((r) => r.key)).toEqual(["Quán cơm A", null]);
    expect(sortBreakdown(rows, "purchaseCount", "desc").map((r) => r.key)).toEqual([
      "Quán cơm A",
      null,
    ]);
    expect(sortBreakdown(rows, "total", "asc").map((r) => r.total)).toEqual([1600, 1900]);
    const withNullAvg = [...rows, { ...rows[0]!, key: "Z", average: null, purchaseCount: 0 }];
    expect(sortBreakdown(withNullAvg, "average", "asc").at(-1)?.key).toBe("Z");
    expect(sortBreakdown(withNullAvg, "average", "desc").at(-1)?.key).toBe("Z");
  });
});

describe("applyMyShare", () => {
  it("replaces expense lines with my share allocated proportionally, remainder to the last line", () => {
    const entries = buildSpendEntries(
      [
        tx(
          "expense",
          "2026-12-13",
          [
            ["food", 4000],
            ["groc", 2000],
          ],
          { id: "s" },
        ),
        tx("expense", "2026-12-13", [["food", 100]], { id: "o" }),
      ],
      cats,
    );
    const mine = applyMyShare(entries, new Map([["s", 1001]]));
    expect(mine.filter((e) => e.transactionId === "s").map((e) => e.amount)).toEqual([667, 334]);
    expect(mine.find((e) => e.transactionId === "o")?.amount).toBe(100);
  });
  it("drops refunds already folded into my net share but keeps unrelated refunds", () => {
    const entries = buildSpendEntries(
      [
        tx("expense", "2026-12-01", [["food", 6000]], { id: "s" }),
        tx("refund", "2026-12-02", [["food", 600]], { id: "r", refundOfTransactionId: "s" }),
        tx("refund", "2026-12-02", [["food", 50]], { id: "free" }),
      ],
      cats,
    );
    const mine = applyMyShare(entries, new Map([["s", 2700]]));
    expect(mine.map((e) => [e.transactionId, e.amount])).toEqual([
      ["s", 2700],
      ["free", -50],
    ]);
  });
});
