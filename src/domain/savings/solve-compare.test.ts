import { describe, expect, it } from "vitest";
import { yen } from "../money";
import { compareStrategies, valuationOf } from "./compare";
import { simulateStrategy } from "./engine";
import { monthsToReach, requiredMonthlyDeposit, type SavingsBaseInput } from "./solve";
import { JAPAN_TAX_PROFILE } from "./tax";
import { STRATEGY_KEYS, type DepositProduct, type SavingsInput, type StrategyKey } from "./types";

const product = (over: Partial<DepositProduct> = {}): DepositProduct => ({
  termMonths: 3,
  ratePpm: 300,
  compounding: "none",
  onMaturity: "rollover_principal_and_interest",
  ordinaryRatePpm: 200,
  ...over,
});

const base = (over: Partial<SavingsBaseInput> = {}): SavingsBaseInput => ({
  startDate: "2027-01-31",
  initialDeposit: yen(100_000),
  product: product(),
  tax: JAPAN_TAX_PROFILE,
  ...over,
});

const finalOf = (s: StrategyKey, b: SavingsBaseInput, H: number, monthly: number) =>
  simulateStrategy(s, { ...b, horizonMonths: H, monthlyDeposit: yen(monthly) }).atEnd!.finalTotal;

describe("compareStrategies", () => {
  const input: SavingsInput = { ...base(), horizonMonths: 12, monthlyDeposit: yen(25_000) };

  it("xếp theo tổng cuối giảm dần, kèm chênh lệch bằng yên; Gửi một lần là mốc tham chiếu", () => {
    const c = compareStrategies(input);
    expect(c.ranked.map((r) => r.strategy)).toEqual([
      "separate_books",
      "single_book",
      "ordinary_only",
    ]);
    expect(c.totalPrincipal).toBe(400_000);
    const totals = c.ranked.map((r) => r.finalTotal);
    expect([...totals].sort((a, b) => b - a)).toEqual(totals);
    expect(c.ranked[0]!.diffFromBest).toBe(0);
    for (const r of c.ranked) {
      expect(r.diffFromBest).toBe(r.finalTotal - c.ranked[0]!.finalTotal);
      expect(r.diffFromOrdinary).toBe(r.finalTotal - c.results.ordinary_only.atEnd!.finalTotal);
    }
    expect(c.references.map((r) => [r.strategy, r.reason])).toEqual([
      ["lump_sum", "different_principal"],
    ]);
    expect(c.references[0]!.result.totalPrincipal).toBe(100_000);
    expect(c.best).toBe("separate_books");
  });

  it("không góp tháng: Gửi một lần cùng dòng tiền nên được xếp hạng; hòa theo thứ tự cố định", () => {
    const c = compareStrategies({ ...input, monthlyDeposit: yen(0), horizonMonths: 3 });
    expect(c.references).toEqual([]);
    // (a), (b) và (c) đều là một sổ 3 tháng giống nhau → hòa, giữ thứ tự STRATEGY_KEYS.
    expect(c.ranked.map((r) => r.strategy)).toEqual(STRATEGY_KEYS);
    expect(c.ranked[0]!.finalTotal).toBe(c.ranked[2]!.finalTotal);
  });

  it("thiếu lãi không kỳ hạn: loại hàng không tính được hoặc có tiền ở không kỳ hạn", () => {
    const c = compareStrategies({ ...input, product: product({ ordinaryRatePpm: null }) });
    expect(c.excluded.map((e) => [e.strategy, e.reason])).toEqual([
      ["separate_books", "not_computable"],
      ["ordinary_only", "ordinary_rate_missing"],
    ]);
    expect(c.ranked.map((r) => r.strategy)).toEqual(["single_book"]);
    const hold = compareStrategies(
      { ...input, product: product({ ordinaryRatePpm: null }) },
      { valuation: "hold_to_maturity" },
    );
    expect(hold.ranked.map((r) => r.strategy)).toContain("separate_books");
    expect(valuationOf(hold.results.separate_books, "hold_to_maturity")).not.toBeNull();
  });
});

describe("requiredMonthlyDeposit (D15a-H)", () => {
  it("ví dụ G13: mục tiêu 400.000, gốc 100.000, 0 %, 12 tháng → 25.000; 24.999 chỉ được 399.988", () => {
    const b = base({ product: product({ ratePpm: 0, ordinaryRatePpm: 0 }) });
    const r = requiredMonthlyDeposit(yen(400_000), 12, "separate_books", b);
    expect(r).toMatchObject({
      status: "found",
      monthlyDeposit: 25_000,
      finalTotal: 400_000,
      finalTotalBelow: 399_988,
    });
  });

  it("có lãi: f(P) ≥ T và f(P − 1) < T, khớp quét vét cạn", () => {
    const b = base({
      initialDeposit: yen(1000),
      product: product({ ratePpm: 50_000, termMonths: 1, ordinaryRatePpm: 20_000 }),
    });
    for (const s of ["separate_books", "single_book", "ordinary_only"] as const) {
      for (const target of [5000, 7777, 12_345]) {
        const r = requiredMonthlyDeposit(yen(target), 4, s, b);
        expect(r.status).toBe("found");
        const P = r.monthlyDeposit!;
        expect(finalOf(s, b, 4, P)).toBeGreaterThanOrEqual(target);
        expect(finalOf(s, b, 4, P - 1)).toBeLessThan(target);
        let brute = 0;
        while (finalOf(s, b, 4, brute) < target) brute++;
        expect(P).toBe(brute);
      }
    }
  });

  it("số lớn: tìm kiếm số nguyên ít lần mô phỏng, vẫn chứng minh nhỏ nhất", () => {
    const b = base();
    const r = requiredMonthlyDeposit(yen(500_000), 12, "separate_books", b);
    expect(r.status).toBe("found");
    expect(r.finalTotal!).toBeGreaterThanOrEqual(500_000);
    expect(r.finalTotalBelow!).toBeLessThan(500_000);
    expect(r.simulations).toBeLessThan(40);
  });

  it("đủ ngay nhờ tiền ban đầu; (c) không đổi được bằng góp tháng; vượt D3", () => {
    expect(requiredMonthlyDeposit(yen(100_000), 12, "single_book", base())).toMatchObject({
      status: "reached_without_monthly",
      monthlyDeposit: 0,
      finalTotalBelow: null,
    });
    expect(requiredMonthlyDeposit(yen(200_000), 12, "lump_sum", base()).status).toBe("unreachable");
    const big = requiredMonthlyDeposit(
      yen(1_000_000_000_000),
      12,
      "ordinary_only",
      base({ initialDeposit: yen(999_999_999_990), product: product({ ordinaryRatePpm: 0 }) }),
    );
    expect(big.status).toBe("out_of_range");
    expect(big.issues[0]!.code).toBe("out_of_range");
  });
});

describe("monthsToReach", () => {
  it("0 %: 100.000 + 25.000/tháng đạt 400.000 sau 12 tháng", () => {
    const b = base({ product: product({ ratePpm: 0, ordinaryRatePpm: 0 }) });
    expect(monthsToReach(yen(400_000), yen(25_000), "ordinary_only", b)).toMatchObject({
      status: "found",
      months: 12,
      reachDate: "2028-01-31",
    });
  });

  it("có lãi: tháng tìm được là tháng đầu tiên đạt", () => {
    const b = base({ product: product({ ratePpm: 50_000, ordinaryRatePpm: 20_000 }) });
    for (const s of STRATEGY_KEYS.filter((k) => k !== "lump_sum")) {
      const r = monthsToReach(yen(300_000), yen(20_000), s, b);
      expect(r.status).toBe("found");
      const H = r.months!;
      expect(finalOf(s, b, H, 20_000)).toBeGreaterThanOrEqual(300_000);
      for (let h = 1; h < H; h++) expect(finalOf(s, b, h, 20_000)).toBeLessThan(300_000);
    }
  });

  it("đủ ngay ngày đầu; chưa đạt trong giới hạn", () => {
    expect(monthsToReach(yen(50_000), yen(0), "single_book", base())).toMatchObject({
      status: "reached_at_start",
      months: 0,
    });
    const r = monthsToReach(yen(10_000_000), yen(1000), "single_book", base(), { maxMonths: 6 });
    expect(r).toMatchObject({ status: "not_reached", months: null, simulations: 6 });
  });
});
