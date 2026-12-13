import { describe, expect, it } from "vitest";
import { addDays } from "../dates";
import { yen, type Yen } from "../money";
import { compareStrategies } from "./compare";
import { bookInterest, depositSchedule, simulateStrategy, withdrawableOn } from "./engine";
import { SavingsInputError } from "./errors";
import { interestForPeriod } from "./rate";
import { JAPAN_TAX_PROFILE, TAX_EXEMPT_PROFILE, taxInterest } from "./tax";
import {
  STRATEGY_KEYS,
  type DepositProduct,
  type SavingsInput,
  type StrategyResult,
} from "./types";

const product = (over: Partial<DepositProduct> = {}): DepositProduct => ({
  termMonths: 12,
  ratePpm: 300,
  compounding: "none",
  onMaturity: "rollover_principal_and_interest",
  ordinaryRatePpm: 0,
  ...over,
});

const input = (over: Partial<SavingsInput> = {}): SavingsInput => ({
  startDate: "2027-01-01",
  horizonMonths: 12,
  initialDeposit: yen(1_000_000),
  monthlyDeposit: yen(0),
  product: product(),
  tax: JAPAN_TAX_PROFILE,
  ...over,
});

const finalAt = (r: StrategyResult) => r.atEnd!.finalTotal;

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

describe("lịch góp (D15a-B)", () => {
  it("neo theo ngày gốc: 31/01 → 28/02 → 31/03; năm nhuận 29/02", () => {
    const s = depositSchedule({
      startDate: "2027-01-31",
      horizonMonths: 3,
      initialDeposit: yen(100_000),
      monthlyDeposit: yen(25_000),
    });
    expect(s).toEqual([
      { date: "2027-01-31", amount: 125_000 },
      { date: "2027-02-28", amount: 25_000 },
      { date: "2027-03-31", amount: 25_000 },
    ]);
    expect(
      depositSchedule({
        startDate: "2028-01-31",
        horizonMonths: 2,
        initialDeposit: yen(0),
        monthlyDeposit: yen(1),
      }).map((d) => d.date),
    ).toEqual(["2028-01-31", "2028-02-29"]);
  });

  it("tách ngày góp lần đầu, giữ mốc 31 và tính khoản đúng ngày kết thúc", () => {
    const scenario = input({
      startDate: "2027-01-13",
      firstContributionDate: "2027-02-10",
      contributionDay: 31,
      endDate: "2027-03-31",
      horizonMonths: 3,
      initialDeposit: yen(100_000),
      monthlyDeposit: yen(25_000),
    });
    const r = simulateStrategy("ordinary_only", scenario);
    expect(r.deposits).toEqual([
      { date: "2027-01-13", amount: 100_000 },
      { date: "2027-02-10", amount: 25_000 },
      { date: "2027-03-31", amount: 25_000 },
    ]);
    expect(r.months.at(-1)).toMatchObject({ date: "2027-03-31", cumulativePrincipal: 150_000 });
    expect(withdrawableOn(r, scenario.endDate!)).toBe(150_000);
    expect(
      depositSchedule({
        ...scenario,
        firstContributionDate: "2027-01-13",
        endDate: "2027-03-31",
      }),
    ).toEqual([
      { date: "2027-01-13", amount: 125_000 },
      { date: "2027-02-28", amount: 25_000 },
      { date: "2027-03-31", amount: 25_000 },
    ]);
  });
});

describe("(c) gửi một lần, kỳ hạn = tầm nhìn, khớp tính tay", () => {
  it("lãi đơn 12 tháng: 1.000.000 × 0,3 % → lãi 3.000, thuế 459 + 150, tổng 1.002.391", () => {
    const r = simulateStrategy("lump_sum", input());
    expect(r.books).toHaveLength(1);
    expect(r.books[0]).toMatchObject({
      openDate: "2027-01-01",
      maturityDate: "2028-01-01",
      status: "matured",
      grossInterest: 3000,
      tax: 609,
      netInterest: 2391,
      payout: 1_002_391,
    });
    expect(r.atEnd).toMatchObject({
      grossInterest: 3000,
      tax: 609,
      netInterest: 2391,
      finalTotal: 1_002_391,
    });
    expect(r.holdToMaturity.finalTotal).toBe(1_002_391);
    expect(r.taxByComponent.map((c) => c.amount)).toEqual([459, 150]);
    // Lợi suất XIRR một năm 365 ngày = 0,2391 % → 239.
    expect(r.atEnd!.yieldPpm).toBe(239);
    expect(r.lastMaturityDate).toBe(r.endDate);
  });

  it("kép nửa năm 36 tháng, thuế một lần ở đáo hạn (D15a-D)", () => {
    // Từng nhịp (gốc nhập lãi trước thuế, làm tròn xuống mỗi nhịp), 0,4 %:
    //   01/01/27→01/07/27 181 ngày: 1.000.000 → 1.983      ⇒ 1.001.983
    //   →01/01/28 184 ngày: 1.001.983 → 2.020,43 → 2.020   ⇒ 1.004.003
    //   →01/07/28 182 ngày: 1.004.003 → 2.002,50 → 2.002   ⇒ 1.006.005
    //   →01/01/29 184 ngày: 1.006.005 → 2.028,55 → 2.028   ⇒ 1.008.033
    //   →01/07/29 181 ngày: 1.008.033 → 1.999,50 → 1.999   ⇒ 1.010.032
    //   →01/01/30 184 ngày: 1.010.032 → 2.036,67 → 2.036
    //   Lãi 12.068; thuế floor(1.848,21) + floor(603,4) = 1.848 + 603 = 2.451; ròng 9.617.
    const r = simulateStrategy(
      "lump_sum",
      input({
        horizonMonths: 36,
        product: product({ termMonths: 36, ratePpm: 400, compounding: "semiannual" }),
      }),
    );
    expect(r.payments).toHaveLength(1);
    expect(r.atEnd).toMatchObject({
      grossInterest: 12_068,
      tax: 2451,
      netInterest: 9617,
      finalTotal: 1_009_617,
    });
  });

  it("lãi giữa kỳ mỗi 12 tháng: lãi ròng năm đầu về không kỳ hạn", () => {
    // Năm 1 (365 ngày) 0,35 %: 3.500, thuế 536 + 175 = 711, ròng 2.789 → không kỳ hạn (lãi 0 %).
    // Năm 2 (366 ngày): 3.509,58 → 3.509, thuế 537 + 175 = 712, ròng 2.797.
    const r = simulateStrategy(
      "lump_sum",
      input({
        horizonMonths: 24,
        product: product({
          termMonths: 24,
          ratePpm: 350,
          interimPayoutMonths: 12,
          onMaturity: "to_ordinary",
        }),
      }),
    );
    expect(r.payments.map((p) => [p.date, p.gross, p.tax, p.net])).toEqual([
      ["2028-01-01", 3500, 711, 2789],
      ["2029-01-01", 3509, 712, 2797],
    ]);
    expect(r.ordinaryFinalBalance).toBe(2789);
    expect(r.books[0]!.payout).toBe(1_002_797);
    expect(finalAt(r)).toBe(1_005_586);
  });

  it("đơn vị gốc tính lãi ¥100 (D15a-A): 12.345 tính như 12.300", () => {
    const p = product({ ratePpm: 10_000, interestBaseUnit: 100 });
    const r = simulateStrategy(
      "lump_sum",
      input({ initialDeposit: yen(12_345), product: p, tax: TAX_EXEMPT_PROFILE }),
    );
    expect(r.atEnd!.grossInterest).toBe(1230);
    expect(interestForPeriod(yen(12_345), 10_000, "2027-01-01", "2028-01-01")).toBe(1234);
  });
});

describe("(b) gửi góp vào một sổ · chung ngày kết thúc", () => {
  it("mỗi lần góp hưởng lãi từ ngày vào tới ngày xem, thuế trên lần trả cuối", () => {
    // 3 lần × 10.000 ngày 01/01, 01/02, 01/03, ngày xem 01/04: 90 + 59 + 31 = 180 ngày.
    // Tích số 1.800.000 × 1 % / 365 = 49,31 → 49; thuế 7 + 2 = 9; ròng 40.
    const r = simulateStrategy(
      "single_book",
      input({
        horizonMonths: 3,
        initialDeposit: yen(0),
        monthlyDeposit: yen(10_000),
        product: product({ ratePpm: 1000 }),
      }),
    );
    expect(r.books).toHaveLength(1);
    expect(r.books[0]).toMatchObject({
      principal: 30_000,
      maturityDate: "2027-04-01",
      status: "matured",
      payout: 30_040,
    });
    expect(r.atEnd).toMatchObject({
      grossInterest: 49,
      tax: 9,
      netInterest: 40,
      finalTotal: 30_040,
    });
    expect(withdrawableOn(r, "2027-04-01")).toBe(30_040);
    expect(withdrawableOn(r, "2027-03-31")).toBe(0);
  });

  it("per_contribution: mỗi lần góp là một khoản có kỳ riêng (tính như mở từng sổ)", () => {
    const base = input({
      horizonMonths: 3,
      monthlyDeposit: yen(10_000),
      product: product({ termMonths: 1 }),
    });
    const a = simulateStrategy("separate_books", base);
    const b = simulateStrategy("single_book", { ...base, singleBookMode: "per_contribution" });
    expect(b.atEnd).toEqual(a.atEnd);
    expect(b.books).toEqual(a.books);
  });
});

describe("(a) mở từng sổ: tái tục, khoản còn khóa, hai cách định giá", () => {
  const base = input({
    startDate: "2027-01-31",
    initialDeposit: yen(100_000),
    monthlyDeposit: yen(25_000),
    product: product({ termMonths: 3, ordinaryRatePpm: 200 }),
  });

  it("sổ đầu: 125.000 × 0,3 % × 89 ngày = 91, thuế 13 + 4, tái tục 125.074", () => {
    const r = simulateStrategy("separate_books", base);
    const b1 = r.books[0]!;
    expect(b1).toMatchObject({
      openDate: "2027-01-31",
      maturityDate: "2027-04-30",
      grossInterest: 91,
      tax: 17,
      payout: 125_074,
      rolledOver: 125_074,
    });
    const roll = r.books.find((b) => b.rolledFromId === b1.id)!;
    expect(roll).toMatchObject({ origin: "rollover", openDate: "2027-04-30", principal: 125_074 });
    expect(r.assumptions).toContain("Giả định lãi suất giữ nguyên qua các kỳ tái tục.");
  });

  it("khoản đáo hạn sau ngày xem: còn khóa, rút sớm dùng lãi không kỳ hạn (có nhãn)", () => {
    const r = simulateStrategy("separate_books", base);
    const locked = r.books.filter((b) => b.status === "locked");
    expect(locked.length).toBeGreaterThan(0);
    for (const b of locked) {
      expect(b.maturityDate > r.endDate).toBe(true);
      expect(b.earlyBreak!.rateSource).toBe("ordinary_fallback");
      const gross = interestForPeriod(b.principal, 200, b.openDate, r.endDate);
      expect(b.earlyBreak!.gross).toBe(gross);
      expect(b.earlyBreak!.payout).toBe(b.principal + taxInterest(gross, JAPAN_TAX_PROFILE).net);
    }
    expect(r.lockedPrincipal).toBe(locked.reduce((s, b) => s + b.principal, 0));
    expect(r.issues.map((i) => i.code)).toContain("term_exceeds_horizon");
    expect(r.assumptions).toContain("Rút trước hạn tạm dùng lãi không kỳ hạn do bạn nhập.");
    expect(r.holdToMaturity.finalTotal).toBeGreaterThan(r.atEnd!.finalTotal);
    expect(r.lastMaturityDate > r.endDate).toBe(true);
  });

  it("không có lãi rút sớm lẫn không kỳ hạn → định giá tại ngày xem chưa tính được", () => {
    const r = simulateStrategy("separate_books", {
      ...base,
      product: product({ termMonths: 3, ordinaryRatePpm: null }),
    });
    expect(r.atEnd).toBeNull();
    expect(r.issues.map((i) => i.code)).toContain("early_rate_missing");
    expect(r.holdToMaturity.finalTotal).toBeGreaterThan(r.totalPrincipal);
  });

  it("lãi rút sớm riêng được ưu tiên hơn lãi không kỳ hạn", () => {
    const r = simulateStrategy("separate_books", {
      ...base,
      product: product({ termMonths: 3, ordinaryRatePpm: 200, earlyWithdrawalRatePpm: 1 }),
    });
    const lb = r.books.find((b) => b.status === "locked")!;
    expect(lb.earlyBreak).toMatchObject({ ratePpm: 1, rateSource: "early" });
  });

  it("autoFitTerm: chọn kỳ trong bảng không vượt ngày xem, lãi cao nhất", () => {
    const p = product({
      termMonths: 12,
      ratePpm: 300,
      termRates: [
        { termMonths: 1, ratePpm: 50 },
        { termMonths: 6, ratePpm: 200 },
      ],
    });
    const r = simulateStrategy(
      "separate_books",
      input({ monthlyDeposit: yen(10_000), product: p, autoFitTerm: true }),
    );
    expect(r.books.every((b) => b.status === "matured")).toBe(true);
    expect(r.books.find((b) => b.openDate === "2027-01-01")!.termMonths).toBe(12);
    expect(r.books.find((b) => b.openDate === "2027-03-01")!.termMonths).toBe(6);
    expect(r.books.find((b) => b.openDate === "2027-12-01")!.termMonths).toBe(1);
    // Không bật: dùng kỳ người dùng chọn, khoản sau tháng 0 còn khóa.
    const off = simulateStrategy(
      "separate_books",
      input({ monthlyDeposit: yen(10_000), product: p }),
    );
    expect(off.books.filter((b) => b.status === "locked")).toHaveLength(11);
  });

  it("autoFitTerm: trả lãi giữa kỳ về không kỳ hạn và dùng nhịp tính kép của sổ tái tục", () => {
    const r = simulateStrategy(
      "lump_sum",
      input({
        horizonMonths: 9,
        autoFitTerm: true,
        tax: TAX_EXEMPT_PROFILE,
        product: product({
          termMonths: 24,
          termRates: [
            {
              termMonths: 6,
              ratePpm: 10_000,
              compounding: "none",
              interimPayoutMonths: 3,
              onMaturity: "rollover_principal",
            },
            {
              termMonths: 3,
              ratePpm: 8_000,
              compounding: "monthly",
              interimPayoutMonths: null,
              onMaturity: "to_ordinary",
            },
          ],
        }),
      }),
    );
    expect(r.books).toMatchObject([
      { termMonths: 6, rolledOver: 1_000_000, toOrdinary: 24_931 },
      { termMonths: 3, principal: 1_000_000, grossInterest: 20_298 },
    ]);
    expect(r.payments).toMatchObject([
      { date: "2027-04-01", gross: 24_657 },
      { date: "2027-07-01", gross: 24_931 },
      { date: "2027-10-01", gross: 20_298 },
    ]);
    expect(r.ordinaryFinalBalance).toBe(49_588);
  });

  it("chỉ tái tục gốc: lãi ròng về không kỳ hạn và vẫn tính vào tổng cuối", () => {
    const r = simulateStrategy(
      "lump_sum",
      input({ horizonMonths: 24, product: product({ onMaturity: "rollover_principal" }) }),
    );
    expect(r.books).toHaveLength(2);
    expect(r.books[0]).toMatchObject({ toOrdinary: 2391, rolledOver: 1_000_000 });
    expect(r.books[1]).toMatchObject({ principal: 1_000_000, openDate: "2028-01-01" });
    expect(r.ordinaryFinalBalance).toBe(2391);
    // Năm 2 (366 ngày): 3.008, thuế 460 + 150 → ròng 2.398.
    expect(finalAt(r)).toBe(1_000_000 + 2391 + 2398);
    expect(withdrawableOn(r, "2028-01-01")).toBe(1_002_391);
  });

  it("chuyển về không kỳ hạn: lãi không kỳ hạn trả mỗi 6 tháng, ghi có rồi tính tiếp", () => {
    const r = simulateStrategy(
      "lump_sum",
      input({
        horizonMonths: 24,
        tax: TAX_EXEMPT_PROFILE,
        product: product({ onMaturity: "to_ordinary", ordinaryRatePpm: 1000 }),
      }),
    );
    // 1.003.000 vào 01/01/28; 01/07/28 (182 ngày): 1.003.000 × 1 % × 182/365 = 5.001,2 → 5.001
    // 01/01/29 (184 ngày): 1.008.001 × 1 % × 184/365 = 5.081,4 → 5.081
    expect(r.payments.filter((p) => p.source === "ordinary").map((p) => p.gross)).toEqual([
      5001, 5081,
    ]);
    expect(finalAt(r)).toBe(1_003_000 + 5001 + 5081);
    expect(r.ordinaryFinalBalance).toBe(finalAt(r));
  });
});

describe("(d) không kỳ hạn và lịch tháng", () => {
  it("lịch tháng nhất quán: cộng dồn, số dư cuối = tổng cuối khi không có khoản khóa", () => {
    for (const s of STRATEGY_KEYS) {
      const r = simulateStrategy(
        s,
        input({
          monthlyDeposit: yen(30_000),
          product: product({ termMonths: 1, ordinaryRatePpm: 100 }),
        }),
      );
      expect(r.months).toHaveLength(13);
      const last = r.months.at(-1)!;
      expect(last.cumulativePrincipal).toBe(r.totalPrincipal);
      expect(last.balance).toBe(finalAt(r));
      expect(r.months.reduce((t, m) => t + m.netInterest, 0)).toBe(r.atEnd!.netInterest);
      expect(last.withdrawableOnDate).toBe(finalAt(r));
      for (const m of r.months) expect(m.withdrawableOnDate).toBeLessThanOrEqual(m.balance);
    }
  });

  it("không kỳ hạn: toàn bộ rút được mọi ngày", () => {
    const r = simulateStrategy(
      "ordinary_only",
      input({ monthlyDeposit: yen(10_000), product: product({ ordinaryRatePpm: 100 }) }),
    );
    for (const m of r.months) expect(m.withdrawableOnDate).toBe(m.balance);
  });

  it("giữ tiền ở không kỳ hạn (ordinaryReserve) làm tăng L(d)", () => {
    const r = simulateStrategy("lump_sum", input({ ordinaryReserve: yen(80_000) }));
    expect(withdrawableOn(r, "2027-06-01")).toBe(80_000);
    expect(r.books[0]!.principal).toBe(920_000);
  });
});

describe("bất biến", () => {
  const cases: SavingsInput[] = [
    input({
      monthlyDeposit: yen(25_000),
      product: product({ termMonths: 3, ordinaryRatePpm: 200 }),
    }),
    input({
      startDate: "2028-01-31",
      horizonMonths: 30,
      monthlyDeposit: yen(40_000),
      product: product({
        termMonths: 6,
        compounding: "monthly",
        onMaturity: "rollover_principal",
        ordinaryRatePpm: 100,
      }),
    }),
    input({
      horizonMonths: 24,
      monthlyDeposit: yen(10_000),
      product: product({
        termMonths: 24,
        interimPayoutMonths: 6,
        onMaturity: "to_ordinary",
        ordinaryRatePpm: 50,
      }),
    }),
  ];

  it("lãi suất 0 → tổng cuối = tổng gốc (mọi chiến lược, hai cách định giá)", () => {
    for (const c of cases) {
      const zero = {
        ...c,
        product: { ...c.product, ratePpm: 0, ordinaryRatePpm: 0, earlyWithdrawalRatePpm: 0 },
      };
      for (const s of STRATEGY_KEYS) {
        const r = simulateStrategy(s, zero);
        expect(r.atEnd!.finalTotal).toBe(r.totalPrincipal);
        expect(r.holdToMaturity.finalTotal).toBe(r.totalPrincipal);
        expect(r.allRatesZero).toBe(true);
        expect(r.atEnd!.yieldPpm).toBe(0);
      }
    }
  });

  it("thuế 0 → lãi ròng = lãi trước thuế", () => {
    for (const c of cases) {
      for (const s of STRATEGY_KEYS) {
        const r = simulateStrategy(s, { ...c, tax: TAX_EXEMPT_PROFILE });
        expect(r.atEnd!.netInterest).toBe(r.atEnd!.grossInterest);
        expect(r.holdToMaturity.tax).toBe(0);
      }
    }
  });

  it("tổng cuối không giảm khi lãi suất tăng", () => {
    for (const c of cases) {
      for (const s of STRATEGY_KEYS) {
        let prevEnd = -1;
        let prevHold = -1;
        for (const rate of [0, 1, 10, 100, 250, 300, 1000, 5000, 20_000]) {
          const r = simulateStrategy(s, {
            ...c,
            product: {
              ...c.product,
              ratePpm: rate,
              ordinaryRatePpm: Math.min(rate, c.product.ordinaryRatePpm ?? 0),
            },
          });
          expect(r.atEnd!.finalTotal).toBeGreaterThanOrEqual(prevEnd);
          expect(r.holdToMaturity.finalTotal).toBeGreaterThanOrEqual(prevHold);
          prevEnd = r.atEnd!.finalTotal;
          prevHold = r.holdToMaturity.finalTotal;
        }
      }
    }
  });

  it("bảo toàn: tổng cuối = gốc + lãi ròng; lãi ròng = trước thuế − thuế", () => {
    for (const c of cases) {
      for (const s of STRATEGY_KEYS) {
        const r = simulateStrategy(s, c);
        for (const v of [r.atEnd!, r.holdToMaturity]) {
          expect(v.finalTotal).toBe(r.totalPrincipal + v.netInterest);
          expect(v.netInterest).toBe(v.grossInterest - v.tax);
        }
        expect(r.taxByComponent.reduce((t, x) => t + x.amount, 0)).toBe(r.holdToMaturity.tax);
      }
    }
  });

  it("số nhận của một khoản không giảm khi gốc tăng 1 yên (cơ sở cho tính ngược nhỏ nhất)", () => {
    // Quét vùng có lãi gộp 19 → 20 (hai phần thuế cùng nhảy).
    let prev = -1;
    for (let p = 0; p <= 30_000; p++) {
      const b = bookInterest(
        yen(p),
        2000,
        "2027-01-01",
        "2027-07-01",
        { compounding: "none" },
        JAPAN_TAX_PROFILE,
      );
      const payout = p + b.net;
      expect(payout).toBeGreaterThanOrEqual(prev);
      prev = payout;
    }
  });

  it("kết quả xác định và không sửa đầu vào (đóng băng sâu)", () => {
    for (const c of cases) {
      const frozen = deepFreeze(structuredClone(c));
      const snapshot = JSON.stringify(frozen);
      for (const s of STRATEGY_KEYS) {
        expect(simulateStrategy(s, frozen)).toEqual(simulateStrategy(s, frozen));
      }
      expect(compareStrategies(frozen)).toEqual(compareStrategies(frozen));
      expect(JSON.stringify(frozen)).toBe(snapshot);
    }
  });
});

describe("kiểm tra đầu vào", () => {
  it("ném SavingsInputError với cấu hình vô nghĩa", () => {
    const bad: Partial<SavingsInput>[] = [
      { horizonMonths: 0 },
      { horizonMonths: 601 },
      { startDate: "2027-02-30" as never },
      { initialDeposit: -1 as Yen },
      { monthlyDeposit: 1.5 as Yen },
      { product: product({ termMonths: 0 }) },
      { product: product({ ratePpm: -1 }) },
      { product: product({ compounding: "semiannual", interimPayoutMonths: 6 }) },
      { product: product({ termRates: [{ termMonths: 12, ratePpm: 1 }] }) },
      { ordinaryReserve: yen(2_000_000) },
      { initialDeposit: yen(1_000_000_000_000), monthlyDeposit: yen(1) },
    ];
    for (const b of bad)
      expect(() => simulateStrategy("lump_sum", input(b))).toThrow(SavingsInputError);
  });

  it("biên ngày: góp đúng ngày xem không có (tháng 0..H−1)", () => {
    const r = simulateStrategy(
      "ordinary_only",
      input({ initialDeposit: yen(0), monthlyDeposit: yen(1000), horizonMonths: 2 }),
    );
    expect(r.deposits.map((d) => d.date)).toEqual(["2027-01-01", "2027-02-01"]);
    expect(r.endDate).toBe("2027-03-01");
    expect(addDays(r.endDate, 0)).toBe("2027-03-01");
  });
});
