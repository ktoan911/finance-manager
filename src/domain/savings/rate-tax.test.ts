import { describe, expect, it } from "vitest";
import { yen } from "../money";
import { SavingsInputError } from "./errors";
import {
  formatRatePpm,
  interestForPeriod,
  interestForYenDays,
  parseRatePercentInput,
} from "./rate";
import {
  assertTaxProfile,
  customTaxProfile,
  JAPAN_TAX_PROFILE,
  TAX_EXEMPT_PROFILE,
  taxInterest,
  totalTaxRatePpm,
} from "./tax";

describe("interestForPeriod (ngày thực tế / 365, làm tròn xuống)", () => {
  it("năm thường: ¥1.000.000 × 0,300 % × 365/365 = ¥3.000", () => {
    expect(interestForPeriod(yen(1_000_000), 300, "2027-01-01", "2028-01-01")).toBe(3000);
  });

  it("năm nhuận vẫn chia 365: 366 ngày → 3.008,2… → ¥3.008", () => {
    expect(interestForPeriod(yen(1_000_000), 300, "2028-01-01", "2029-01-01")).toBe(3008);
  });

  it("125.000 × 0,3 % × 89 ngày (31/01 → 30/04) = 91,43 → ¥91", () => {
    expect(interestForPeriod(yen(125_000), 300, "2027-01-31", "2027-04-30")).toBe(91);
  });

  it("0 ngày → 0; ¥100 × 0,1 % × 1 năm = 0,1 → ¥0", () => {
    expect(interestForPeriod(yen(1_000_000), 300, "2027-01-01", "2027-01-01")).toBe(0);
    expect(interestForPeriod(yen(100), 100, "2027-01-01", "2028-01-01")).toBe(0);
  });

  it("không mất chính xác ở số lớn (BigInt)", () => {
    // 1e12 × 100 % × 365/365 = 1e12 (đúng biên D3).
    expect(interestForPeriod(yen(1_000_000_000_000), 100_000, "2027-01-01", "2028-01-01")).toBe(
      1_000_000_000_000,
    );
    // 999.999.999.999 × 0,001 % × 1 ngày / 365 = 27.397,26… → 27.397
    expect(interestForYenDays(BigInt(999_999_999_999), 1)).toBe(27_397);
  });

  it("từ chối đầu vào sai", () => {
    expect(() => interestForPeriod(yen(1000), 300, "2027-02-01", "2027-01-01")).toThrow(
      SavingsInputError,
    );
    expect(() => interestForPeriod(yen(-1), 300, "2027-01-01", "2027-02-01")).toThrow(
      SavingsInputError,
    );
    expect(() => interestForPeriod(yen(1000), 1.5, "2027-01-01", "2027-02-01")).toThrow(
      SavingsInputError,
    );
    expect(() => interestForPeriod(yen(1000), 100_001, "2027-01-01", "2027-02-01")).toThrow(
      SavingsInputError,
    );
  });
});

describe("hiển thị và nhập lãi suất", () => {
  it("formatRatePpm", () => {
    expect(formatRatePpm(300)).toBe("0,300 %");
    expect(formatRatePpm(20_315)).toBe("20,315 %");
    expect(formatRatePpm(2)).toBe("0,002 %");
  });

  it("parseRatePercentInput", () => {
    expect(parseRatePercentInput("0,3")).toEqual({ ok: true, value: 300 });
    expect(parseRatePercentInput("0.300%")).toEqual({ ok: true, value: 300 });
    expect(parseRatePercentInput("０．３％")).toEqual({ ok: true, value: 300 });
    expect(parseRatePercentInput("2")).toEqual({ ok: true, value: 2000 });
    expect(parseRatePercentInput("0.0005")).toEqual({ ok: false, error: "too_precise" });
    expect(parseRatePercentInput("0.0010")).toEqual({ ok: true, value: 1 });
    expect(parseRatePercentInput("")).toEqual({ ok: false, error: "empty" });
    expect(parseRatePercentInput("-1")).toEqual({ ok: false, error: "invalid" });
    expect(parseRatePercentInput("101")).toEqual({ ok: false, error: "out_of_range" });
  });
});

describe("thuế trên từng lần trả lãi", () => {
  it("hồ sơ Nhật: lãi ¥3.000 → quốc gia floor(459,45) = 459, địa phương 150, ròng 2.391", () => {
    const t = taxInterest(yen(3000), JAPAN_TAX_PROFILE);
    expect(t.components).toEqual([
      { key: "national", amount: 459 },
      { key: "local", amount: 150 },
    ]);
    expect(t.tax).toBe(609);
    expect(t.net).toBe(2391);
  });

  it("D15a-A: lãi ¥19 → thuế 2 + 0 (không lấy 20,315 % gộp rồi cắt thành 3)", () => {
    const t = taxInterest(yen(19), JAPAN_TAX_PROFILE);
    expect(t.components.map((c) => c.amount)).toEqual([2, 0]);
    expect(t.tax).toBe(2);
    expect(Math.floor((19 * 20_315) / 100_000)).toBe(3);
  });

  it("D15a-H: ¥19 → ¥20 cả hai phần thuế cùng nhảy, lãi ròng vẫn không giảm", () => {
    const a = taxInterest(yen(19), JAPAN_TAX_PROFILE);
    const b = taxInterest(yen(20), JAPAN_TAX_PROFILE);
    expect(b.components.map((c) => c.amount)).toEqual([3, 1]);
    expect(b.net).toBe(16);
    expect(a.net).toBe(17);
    // Lãi ròng giảm 1 nhưng gốc + lãi ròng của khoản (gốc tăng ≥ 1) không giảm: xem engine.test.
    expect(b.net - a.net).toBeGreaterThanOrEqual(-1);
  });

  it("miễn thuế và tùy chỉnh", () => {
    expect(taxInterest(yen(3000), TAX_EXEMPT_PROFILE)).toMatchObject({ tax: 0, net: 3000 });
    const p = customTaxProfile(20_000);
    expect(totalTaxRatePpm(p)).toBe(20_000);
    expect(taxInterest(yen(3001), p)).toMatchObject({ tax: 600, net: 2401 });
    expect(totalTaxRatePpm(JAPAN_TAX_PROFILE)).toBe(20_315);
  });

  it("từ chối hồ sơ sai", () => {
    expect(() =>
      assertTaxProfile({
        kind: "custom",
        components: [
          { key: "a", label: "a", ratePpm: 60_000 },
          { key: "b", label: "b", ratePpm: 50_000 },
        ],
      }),
    ).toThrow(SavingsInputError);
    expect(() =>
      assertTaxProfile({
        kind: "custom",
        components: [
          { key: "a", label: "a", ratePpm: 1 },
          { key: "a", label: "a", ratePpm: 1 },
        ],
      }),
    ).toThrow(SavingsInputError);
  });
});
