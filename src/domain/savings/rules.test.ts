import { describe, expect, it } from "vitest";
import { addDays } from "../dates";
import { yen } from "../money";
import { compareStrategies } from "./compare";
import { simulateStrategy } from "./engine";
import {
  comparisonThreshold,
  estimateEarlyWithdrawal,
  evaluateSavingsRules,
  ruleG01,
  ruleG02,
  ruleG03,
  ruleG04,
  ruleG05,
  ruleG06,
  ruleG07,
  ruleG08,
  ruleG09,
  ruleG10,
  ruleG12,
  ruleG13,
  ruleG14,
  type RuleRow,
} from "./rules";
import { requiredMonthlyDeposit } from "./solve";
import { JAPAN_TAX_PROFILE } from "./tax";
import type { DepositProduct, SavingsBook, SavingsInput, StrategyResult } from "./types";

const product = (over: Partial<DepositProduct> = {}): DepositProduct => ({
  termMonths: 12,
  ratePpm: 300,
  compounding: "none",
  onMaturity: "rollover_principal_and_interest",
  ordinaryRatePpm: 100,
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
const row = (key: string, finalTotal: number, withdrawable: number | null = 0): RuleRow => ({
  key,
  label: key,
  finalTotal: yen(finalTotal),
  withdrawable: withdrawable === null ? null : yen(withdrawable),
});
/** Kết quả giả chỉ có ngày xem và danh sách sổ, cho G04/G07. */
const fakeResult = (endDate: string, maturities: string[]) =>
  ({
    endDate,
    lockedPrincipal: yen(0),
    books: maturities.map(
      (m, i) => ({ id: `b${i + 1}`, maturityDate: m, principal: yen(100_000) }) as SavingsBook,
    ),
  }) as unknown as StrategyResult;

describe("ngưỡng so sánh", () => {
  it("max(¥200, ceil(P × 0,001))", () => {
    expect(comparisonThreshold(yen(400_000))).toBe(400);
    expect(comparisonThreshold(yen(100_000))).toBe(200);
    expect(comparisonThreshold(yen(400_001))).toBe(401);
  });
});

describe("G01 · G02 · G03", () => {
  it("G01: gốc 400.000, chênh 420 ≥ 400 → hiện; chênh đúng 400 vẫn hiện; 399 thì không", () => {
    const s = ruleG01([row("A", 400_420), row("B", 400_000)], yen(400_000));
    expect(s?.message).toBe("A có tổng sau thuế cao nhất trong lần tính này, hơn B ¥420.");
    expect(ruleG01([row("A", 400_400), row("B", 400_000)], yen(400_000))).not.toBeNull();
    expect(ruleG01([row("A", 400_399), row("B", 400_000)], yen(400_000))).toBeNull();
    expect(ruleG01([row("A", 400_420)], yen(400_000))).toBeNull();
  });

  it("G01: phương án đầu không đủ thanh khoản cho nhu cầu → không hiện", () => {
    const need = { amount: yen(120_000), date: "2027-06-01" as const };
    expect(
      ruleG01([row("A", 400_420, 0), row("B", 400_000, 400_000)], yen(400_000), need),
    ).toBeNull();
  });

  it("G02: tổng 401.200 và 401.050 (chênh < 400) → nêu hàng rút được nhiều hơn", () => {
    const s = ruleG02(
      [row("Mở từng sổ", 401_200, 120_000), row("Không kỳ hạn", 401_050, 300_000)],
      yen(400_000),
      "2027-06-01",
    );
    expect(s?.message).toBe(
      "Chênh ¥150. Không kỳ hạn cho rút được ¥300.000 vào 01/06/2027 mà không giảm lãi.",
    );
    expect(s?.data.chosen).toBe("Không kỳ hạn");
  });

  it("G02: mọi L(d) bằng nhau → trạng thái hòa; nhóm < 2 hàng → không hiện", () => {
    expect(
      ruleG02([row("A", 401_200, 5), row("B", 401_200, 5)], yen(400_000), "2027-06-01")?.message,
    ).toBe("Các phương án đang ngang nhau về tổng cuối và số rút được.");
    expect(ruleG02([row("A", 402_000), row("B", 401_000)], yen(400_000), "2027-06-01")).toBeNull();
  });

  it("G03: cần 120.000, rút được 80.000 → thiếu 40.000; thiếu dữ liệu; ngoài tầm nhìn", () => {
    const need = { amount: yen(120_000), date: "2027-06-01" as const };
    const range = { start: "2027-01-01" as const, end: "2028-01-01" as const };
    const sel = row("Mở từng sổ", 1, 80_000);
    const s = ruleG03(sel, [sel, row("Không kỳ hạn", 1, 200_000)], need, range);
    expect(s?.message).toBe("Ngày 01/06/2027, Mở từng sổ thiếu ¥40.000 so với số bạn cần rút.");
    expect(s?.data).toMatchObject({
      shortfall: 40_000,
      alternative: "Không kỳ hạn",
      allShort: false,
    });
    expect(ruleG03(row("X", 1, null), [], need, range)?.message).toBe(
      "Chưa đủ dữ liệu để tính số rút được vào 01/06/2027.",
    );
    expect(ruleG03(sel, [sel], { ...need, date: "2029-01-01" }, range)).toBeNull();
    expect(ruleG03(row("X", 1, 120_000), [], need, range)).toBeNull();
  });
});

describe("G04 · G07 · G08", () => {
  it("G04: ngày xem 25/12/2027, một khoản đáo hạn 25/01/2028 và một đúng ngày xem → đếm 1", () => {
    const s = ruleG04(fakeResult("2027-12-25", ["2028-01-25", "2027-12-25"]));
    expect(s?.message).toBe(
      "1 khoản đáo hạn sau 25/12/2027. Xem phần phải chờ hoặc ước tính nếu rút trước hạn.",
    );
    expect(ruleG04(fakeResult("2027-12-25", ["2027-12-25"]))).toBeNull();
  });

  it("G07: hai mốc cách 120 ngày → hiện; 89 ngày → không", () => {
    const s = ruleG07(fakeResult("2028-12-31", ["2027-03-01", addDays("2027-03-01", 120)]));
    expect(s?.message).toBe(
      "Có 120 ngày giữa hai lần đáo hạn. Xem phương án chia kỳ hạn để tiền về nhiều đợt.",
    );
    expect(ruleG07(fakeResult("2028-12-31", ["2027-03-01", addDays("2027-03-01", 89)]))).toBeNull();
    expect(ruleG07(fakeResult("2028-12-31", ["2027-03-01"]))).toBeNull();
  });

  it("G08: hôm nay 13/12, đáo hạn 25/12 → còn 12 ngày, nhắc 18/12; 15 ngày → không", () => {
    const s = ruleG08([{ label: "Sổ A", maturityDate: "2026-12-25" }], "2026-12-13");
    expect(s?.message).toBe("Sổ A dự kiến đáo hạn ngày 25/12/2026. Xem cách xử lý khi đáo hạn.");
    expect(s?.data).toMatchObject({
      daysLeft: 12,
      reminderDate: "2026-12-18",
      reminderPassed: false,
    });
    expect(ruleG08([{ label: "Sổ A", maturityDate: "2026-12-28" }], "2026-12-13")).toBeNull();
    expect(ruleG08([{ label: "Sổ A", maturityDate: "2026-12-12" }], "2026-12-13")).toBeNull();
    expect(
      ruleG08([{ label: "Sổ A", maturityDate: "2026-12-16" }], "2026-12-13")?.data,
    ).toMatchObject({
      reminderDate: null,
      reminderPassed: true,
    });
  });
});

describe("G05 · rút trước hạn", () => {
  const args = {
    principal: yen(1_000_000),
    ratePpm: 300,
    openDate: "2027-01-01" as const,
    maturityDate: "2028-01-01" as const,
    withdrawDate: addDays("2027-01-01", 180),
    tax: JAPAN_TAX_PROFILE,
  };

  it("365 ngày @0,300 % ròng 2.391; rút sau 180 ngày @0,100 % ròng 394 → chênh 1.997", () => {
    // 180 ngày: 1.000.000 × 0,1 % × 180/365 = 493,15 → 493; thuế 75 + 24 = 99; ròng 394.
    const e = estimateEarlyWithdrawal({
      ...args,
      product: product({ earlyWithdrawalRatePpm: 100, ordinaryRatePpm: 1 }),
    });
    expect(e).toMatchObject({ heldNet: 2391, earlyNet: 394, diff: 1997, rateSource: "early" });
    const s = ruleG05(e, args.withdrawDate);
    expect(s?.message).toBe(
      "Nếu rút vào 30/06/2027, lãi ròng ước tính thấp hơn ¥1.997 so với chờ đáo hạn.",
    );
    expect(s?.note).toBeUndefined();
  });

  it("chỉ có lãi không kỳ hạn → có nhãn; thiếu cả hai → chưa tính được", () => {
    const fb = estimateEarlyWithdrawal({ ...args, product: product({ ordinaryRatePpm: 100 }) });
    expect(fb.rateSource).toBe("ordinary_fallback");
    expect(ruleG05(fb, args.withdrawDate)?.note).toBe(
      "Chưa có điều kiện rút trước hạn. Kết quả này tạm dùng lãi không kỳ hạn do bạn nhập.",
    );
    const none = estimateEarlyWithdrawal({ ...args, product: product({ ordinaryRatePpm: null }) });
    expect(none.earlyNet).toBeNull();
    expect(ruleG05(none, args.withdrawDate)?.message).toBe(
      "Chưa tính được số rút sớm vì thiếu điều kiện rút và lãi không kỳ hạn.",
    );
  });
});

describe("G06 · giữ tiền ở không kỳ hạn", () => {
  it("cần 120.000, đang rút được 80.000 → thử giữ thêm 40.000", () => {
    const i = input({
      initialDeposit: yen(300_000),
      ordinaryReserve: yen(80_000),
      product: product({ ordinaryRatePpm: 0 }),
    });
    const need = { amount: yen(120_000), date: "2027-06-01" as const };
    const s = ruleG06(i, "lump_sum", need);
    expect(s?.message).toBe(
      "Thử giữ ¥40.000 ở không kỳ hạn để có đủ ¥120.000 vào 01/06/2027. Xem chênh lệch lãi.",
    );
    expect(s?.data).toMatchObject({
      shift: 40_000,
      reserveTotal: 120_000,
      withdrawableAfter: 120_000,
    });
    expect((s?.data.interestCost as number) > 0).toBe(true);
  });

  it("đã đủ, hoặc giữ toàn bộ vẫn không đủ → không gợi ý", () => {
    const i = input({ initialDeposit: yen(300_000), product: product({ ordinaryRatePpm: 0 }) });
    expect(ruleG06(i, "lump_sum", { amount: yen(400_000), date: "2027-06-01" })).toBeNull();
    expect(
      ruleG06({ ...i, ordinaryReserve: yen(200_000) }, "lump_sum", {
        amount: yen(150_000),
        date: "2027-06-01",
      }),
    ).toBeNull();
    expect(ruleG06(i, "ordinary_only", { amount: yen(1), date: "2027-06-01" })).toBeNull();
  });
});

describe("G09 · G10 · G12 · G13 · G14", () => {
  it("G09: 401.000 và 401.600 trên gốc 400.000 → dao động", () => {
    expect(ruleG09(yen(401_600), yen(401_000), yen(400_000))?.message).toBe(
      "Trong các giả định đã nhập, tổng cuối dao động từ ¥401.000 đến ¥401.600.",
    );
    expect(ruleG09(yen(401_000), yen(401_399), yen(400_000))).toBeNull();
  });

  it("G10: 100.000 → 101.000 sau 365 ngày, lạm phát 2 % → sức mua 99.020, giảm 980", () => {
    const s = ruleG10(
      [{ date: "2027-01-01", amount: yen(100_000) }],
      yen(101_000),
      "2027-01-01",
      "2028-01-01",
      2000,
    );
    expect(s?.message).toBe(
      "Theo lạm phát giả định 2,000%, sức mua cuối kỳ giảm ¥980 so với sức mua của các khoản góp.",
    );
    expect(s?.data).toMatchObject({ finalReal: 99_020, depositsReal: 100_000, loss: 980 });
    expect(
      ruleG10(
        [{ date: "2027-01-01", amount: yen(100_000) }],
        yen(103_000),
        "2027-01-01",
        "2028-01-01",
        2000,
      ),
    ).toBeNull();
  });

  it("G12: lãi 0 % / lãi trước thuế làm tròn bằng ¥0", () => {
    const zero = simulateStrategy(
      "lump_sum",
      input({ product: product({ ratePpm: 0, ordinaryRatePpm: 0 }) }),
    );
    expect(ruleG12(zero)?.message).toBe("Lãi suất 0%. Tổng cuối bằng tổng tiền góp.");
    const tiny = simulateStrategy(
      "lump_sum",
      input({ initialDeposit: yen(100), product: product({ ratePpm: 100 }) }),
    );
    expect(ruleG12(tiny)?.message).toBe("Lãi trước thuế chưa đủ ¥1 ở các lần tính lãi.");
    expect(ruleG12(simulateStrategy("lump_sum", input()))).toBeNull();
  });

  it("G13: 12 × 24.999 chỉ được 399.988 < 400.000; mức tối thiểu 25.000", () => {
    const i = input({
      initialDeposit: yen(100_000),
      product: product({ ratePpm: 0, ordinaryRatePpm: 0 }),
    });
    const required = requiredMonthlyDeposit(yen(400_000), 12, "ordinary_only", i);
    const s = ruleG13({
      target: yen(400_000),
      horizonMonths: 12,
      finalTotal: yen(399_988),
      required,
    });
    expect(s?.message).toBe("Chưa đạt ¥400.000 trong 12 tháng với mức góp này.");
    expect(s?.data).toMatchObject({ shortfall: 12, requiredMonthly: 25_000 });
    expect(
      ruleG13({ target: yen(400_000), horizonMonths: 12, finalTotal: yen(400_000), required }),
    ).toBeNull();
    const oor = { ...required, status: "out_of_range" as const };
    expect(
      ruleG13({ target: yen(400_000), horizonMonths: 12, finalTotal: yen(0), required: oor })
        ?.message,
    ).toBe("Mức cần góp vượt giới hạn tính. Thử điều chỉnh mục tiêu hoặc kéo dài thời gian.");
  });

  it("G14: lãi 3.000 → thuế 609 (459 + 150), ròng 2.391", () => {
    const r = simulateStrategy("lump_sum", input());
    const s = ruleG14(r.atEnd!, r.taxByComponent);
    expect(s?.message).toBe("Thuế ước tính ¥609. Bạn nhận ¥2.391 tiền lãi sau thuế.");
    expect((s?.data.components as { amount: number }[]).map((c) => c.amount)).toEqual([459, 150]);
    const zero = simulateStrategy(
      "lump_sum",
      input({ product: product({ ratePpm: 0, ordinaryRatePpm: 0 }) }),
    );
    expect(ruleG14(zero.atEnd!, zero.taxByComponent)).toBeNull();
  });
});

describe("evaluateSavingsRules", () => {
  it("thứ tự: cảnh báo → một gợi ý so sánh → thông tin; xác định", () => {
    const i = input({
      startDate: "2026-12-25",
      initialDeposit: yen(100_000),
      monthlyDeposit: yen(25_000),
      product: product({ termMonths: 3 }),
    });
    const comparison = compareStrategies(i);
    const ctx = {
      input: i,
      comparison,
      selected: "separate_books" as const,
      need: { amount: yen(200_000), date: "2027-06-25" as const },
      today: "2026-12-13" as const,
      earlyWithdrawalDate: "2027-02-01" as const,
      scenarios: { low: yen(400_000), high: yen(402_000) },
      inflationPpm: 2000,
      goal: { target: yen(1_000_000) },
    };
    const out = evaluateSavingsRules(ctx);
    const codes = out.map((s) => s.code);
    expect(codes[0]).toBe("G03");
    const firstInfo = out.findIndex((s) => s.severity === "info");
    expect(out.slice(0, firstInfo).every((s) => s.severity !== "info")).toBe(true);
    expect(out.slice(firstInfo).every((s) => s.severity === "info")).toBe(true);
    expect(codes.filter((c) => c === "G01" || c === "G02").length).toBeLessThanOrEqual(1);
    expect(codes).toEqual(
      expect.arrayContaining(["G03", "G04", "G05", "G13", "G09", "G10", "G14"]),
    );
    expect(evaluateSavingsRules(ctx)).toEqual(out);
  });
});
