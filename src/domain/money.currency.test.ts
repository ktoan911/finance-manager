import { describe, expect, it } from "vitest";
import {
  CURRENCY_DEFAULTS,
  convertGroupHalfEven,
  convertHalfEven,
  defaultSavingsTaxProfile,
  formatMoney,
  formatYen,
  GroupConversionError,
  isCurrency,
  NBSP,
  parseMoneyInput,
  parseYenInput,
  YenRangeError,
} from "./money";

describe("formatMoney (D18)", () => {
  it("JPY: symbol before the number, same as formatYen", () => {
    expect(formatMoney(36000, "JPY")).toBe("¥36.000");
    expect(formatMoney(-4000, "JPY")).toBe("−¥4.000");
    expect(formatMoney(4000, "JPY", { sign: "always" })).toBe("+¥4.000");
    expect(formatYen(36000)).toBe(formatMoney(36000, "JPY"));
  });

  it("VND: ₫ after the number with a non-breaking space", () => {
    expect(formatMoney(36000, "VND")).toBe(`36.000${NBSP}₫`);
    expect(formatMoney(36000, "VND")).toBe("36.000 ₫");
    expect(formatMoney(-4000, "VND")).toBe("−4.000 ₫");
    expect(formatMoney(4000, "VND", { sign: "always" })).toBe("+4.000 ₫");
    expect(formatMoney(-4000, "VND", { sign: "never" })).toBe("4.000 ₫");
    expect(formatMoney(0, "VND", { sign: "always" })).toBe("0 ₫");
    expect(formatMoney(1234567, "VND", { symbol: false })).toBe("1.234.567");
  });

  it("rejects non-integers like formatYen", () => {
    expect(() => formatMoney(1.5, "VND")).toThrow(YenRangeError);
  });
});

describe("parseMoneyInput (D18)", () => {
  const ok = (v: number) => ({ ok: true, value: v });
  it.each([
    ["36.000", 36000],
    ["36000", 36000],
    ["36.000 ₫", 36000],
    ["36.000₫", 36000],
    ["36.000đ", 36000],
    ["36.000 Đ", 36000],
    ["36,000 VND", 36000],
    ["36.000 vnđ", 36000],
    ["３６．０００ ₫", 36000],
    ["₫36.000", 36000],
  ])("VND accepts %s", (input, value) => {
    expect(parseMoneyInput(input, "VND")).toEqual(ok(value));
  });

  it("VND negatives and errors", () => {
    expect(parseMoneyInput("−4.000 ₫", "VND", { allowNegative: true })).toEqual(ok(-4000));
    expect(parseMoneyInput("-4.000đ", "VND")).toEqual({ ok: false, error: "negative" });
    expect(parseMoneyInput("¥36.000", "VND")).toEqual({ ok: false, error: "invalid" });
    expect(parseMoneyInput("₫", "VND")).toEqual({ ok: false, error: "invalid" });
    expect(parseMoneyInput("36.5 ₫", "VND")).toEqual({ ok: false, error: "invalid" });
  });

  it("JPY keeps the old behaviour and rejects ₫", () => {
    expect(parseMoneyInput("¥36.000", "JPY")).toEqual(ok(36000));
    expect(parseMoneyInput("36.000円", "JPY")).toEqual(ok(36000));
    expect(parseMoneyInput("36.000 ₫", "JPY")).toEqual({ ok: false, error: "invalid" });
    expect(parseYenInput("¥36.000")).toEqual(parseMoneyInput("¥36.000", "JPY"));
  });
});

describe("convertHalfEven", () => {
  it("rounds half to even", () => {
    expect(convertHalfEven(5, 1, 2)).toBe(2); // 2.5 → 2
    expect(convertHalfEven(7, 1, 2)).toBe(4); // 3.5 → 4
    expect(convertHalfEven(-5, 1, 2)).toBe(-2);
    expect(convertHalfEven(-7, 1, 2)).toBe(-4);
    expect(convertHalfEven(10, 1, 3)).toBe(3); // 3.33 → 3
    expect(convertHalfEven(20, 1, 3)).toBe(7); // 6.67 → 7
    expect(convertHalfEven(0, 170, 1)).toBe(0);
  });

  it("is exact with large values (BigInt) and checks the D3 limit", () => {
    expect(convertHalfEven(999_999_999, 1000, 1)).toBe(999_999_999_000);
    expect(() => convertHalfEven(1_000_000_000, 1001, 1)).toThrow(YenRangeError);
    expect(() => convertHalfEven(10, 0, 1)).toThrow(RangeError);
    expect(() => convertHalfEven(10, 1, 1.5)).toThrow(RangeError);
  });

  it("round trip by an integer rate is exact", () => {
    for (const x of [1, 333, 36_000, 123_456_789]) {
      expect(convertHalfEven(convertHalfEven(x, 170, 1), 1, 170)).toBe(x);
    }
  });
});

describe("convertGroupHalfEven", () => {
  it("keeps the converted total, remainder on the last item", () => {
    const parts = [333, 333, 334];
    const out = convertGroupHalfEven(parts, 1, 3);
    expect(out.reduce((a, b) => a + b, 0)).toBe(convertHalfEven(1000, 1, 3));
    expect(out).toEqual([111, 111, 111]);
    const odd = convertGroupHalfEven([1, 1, 1], 1, 2); // each 0.5, total 1.5 → 2 (largest remainder)
    expect(odd).toEqual([1, 1, 0]);
  });

  it("accepts an explicit target", () => {
    expect(convertGroupHalfEven([500, 500], 1, 3, 334)).toEqual([167, 167]);
    expect(convertGroupHalfEven([], 1, 3)).toEqual([]);
  });

  it("R6-1: never pushes an item below 0 (largest remainder)", () => {
    expect(convertGroupHalfEven([2_000_000, 1_500_000, 85_000, 0], 1, 170)).toEqual([
      11765, 8823, 500, 0,
    ]);
    expect(convertGroupHalfEven([0, 0, 1], 1, 3)).toEqual([0, 0, 0]);
    expect(convertGroupHalfEven([-5, -5], 1, 2)).toEqual([-3, -2]);
  });

  it("explicit target below the floors subtracts from the smallest remainders, never below 0", () => {
    expect(convertGroupHalfEven([300, 300, 0], 1, 3, 199)).toEqual([99, 100, 0]);
    expect(() => convertGroupHalfEven([3, 0], 1, 1, -1)).toThrow(GroupConversionError);
    expect(() => convertGroupHalfEven([3, -1], 1, 1)).toThrow(GroupConversionError);
  });

  it("property: Σ output = target for many random groups", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    for (let i = 0; i < 300; i++) {
      const parts = Array.from({ length: 1 + rand(6) }, () =>
        rand(4) === 0 ? 0 : 1 + rand(100_000),
      );
      const [num, den] = [1 + rand(300), 1 + rand(300)];
      const out = convertGroupHalfEven(parts, num, den);
      const total = parts.reduce((a, b) => a + b, 0);
      expect(out.reduce((a, b) => a + b, 0)).toBe(convertHalfEven(total, num, den));
      expect(out.every((x) => x >= 0)).toBe(true);
      // Mỗi phần tử lệch tối đa 1 so với giá trị chính xác.
      for (const [k, x] of out.entries()) {
        expect(Math.abs(x - (parts[k]! * num) / den)).toBeLessThan(1);
      }
    }
  });
});

describe("currency defaults (D18)", () => {
  it("savings tax profile and examples per currency", () => {
    expect(defaultSavingsTaxProfile("JPY")).toBe("japan");
    expect(defaultSavingsTaxProfile("VND")).toBe("exempt");
    expect(CURRENCY_DEFAULTS.VND.savingsTaxLabel).toMatch(/Không chịu thuế/);
    expect(formatMoney(CURRENCY_DEFAULTS.VND.exampleAmount, "VND")).toBe("50.000 ₫");
    expect(isCurrency("VND")).toBe(true);
    expect(isCurrency("USD")).toBe(false);
  });
});
