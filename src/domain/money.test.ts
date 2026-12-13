import { describe, expect, it } from "vitest";
import {
  MAX_ABS_YEN,
  YenRangeError,
  addYen,
  allocateByWeights,
  formatYen,
  isYen,
  parseYenInput,
  splitEvenly,
  subYen,
  sumYen,
  yen,
} from "./money";

describe("isYen / yen (D3 range)", () => {
  it("accepts safe integers within ±1e12", () => {
    expect(isYen(0)).toBe(true);
    expect(isYen(36_000)).toBe(true);
    expect(isYen(-4_000)).toBe(true);
    expect(isYen(MAX_ABS_YEN)).toBe(true);
    expect(isYen(-MAX_ABS_YEN)).toBe(true);
  });

  it("rejects floats, NaN, Infinity, out-of-range and non-numbers", () => {
    for (const bad of [0.5, 1.1, NaN, Infinity, -Infinity, MAX_ABS_YEN + 1, -MAX_ABS_YEN - 1]) {
      expect(isYen(bad)).toBe(false);
      expect(() => yen(bad)).toThrow(YenRangeError);
    }
    expect(isYen("100")).toBe(false);
    expect(isYen(null)).toBe(false);
  });

  it("normalizes -0 to 0", () => {
    expect(Object.is(yen(-0), 0)).toBe(true);
  });

  it("arithmetic re-checks the range", () => {
    expect(addYen(yen(30_000), yen(6_000))).toBe(36_000);
    expect(subYen(yen(30_000), yen(36_000))).toBe(-6_000);
    expect(sumYen([yen(1), yen(2), yen(3)])).toBe(6);
    expect(() => addYen(yen(MAX_ABS_YEN), yen(1))).toThrow(YenRangeError);
    expect(() => sumYen([yen(MAX_ABS_YEN), yen(1), yen(-1)])).toThrow(YenRangeError);
  });
});

describe("formatYen", () => {
  it("formats with dot thousands separator", () => {
    expect(formatYen(36_000)).toBe("¥36.000");
    expect(formatYen(26_000)).toBe("¥26.000");
    expect(formatYen(0)).toBe("¥0");
    expect(formatYen(999)).toBe("¥999");
    expect(formatYen(1_000)).toBe("¥1.000");
    expect(formatYen(1_234_567)).toBe("¥1.234.567");
    expect(formatYen(MAX_ABS_YEN)).toBe("¥1.000.000.000.000");
  });

  it("uses U+2212 minus for negatives", () => {
    expect(formatYen(-4_000)).toBe("−¥4.000");
    expect(formatYen(-4_000)).not.toContain("-");
  });

  it("supports sign and symbol options", () => {
    expect(formatYen(4_000, { sign: "always" })).toBe("+¥4.000");
    expect(formatYen(-4_000, { sign: "always" })).toBe("−¥4.000");
    expect(formatYen(0, { sign: "always" })).toBe("¥0");
    expect(formatYen(-4_000, { sign: "never" })).toBe("¥4.000");
    expect(formatYen(36_000, { symbol: false })).toBe("36.000");
  });

  it("throws on invalid amounts", () => {
    expect(() => formatYen(1.5)).toThrow(YenRangeError);
  });
});

describe("parseYenInput", () => {
  const ok = (input: string) => {
    const r = parseYenInput(input);
    if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(input)}, got ${r.error}`);
    return r.value;
  };

  it.each([
    ["36000", 36_000],
    ["36.000", 36_000],
    ["36,000", 36_000],
    ["¥36.000", 36_000],
    ["¥36,000", 36_000],
    ["￥36,000", 36_000],
    ["36.000円", 36_000],
    [" 36 000 ", 36_000],
    ["３６０００", 36_000],
    ["３６，０００", 36_000],
    ["３６．０００", 36_000],
    ["￥３６．０００", 36_000],
    ["1.234.567", 1_234_567],
    ["0", 0],
    ["007", 7],
  ])("parses %j as %d", (input, expected) => {
    expect(ok(input)).toBe(expected);
  });

  it("rejects empty input", () => {
    expect(parseYenInput("")).toEqual({ ok: false, error: "empty" });
    expect(parseYenInput("   ")).toEqual({ ok: false, error: "empty" });
  });

  it.each(["abc", "36.5", "36,00", "3.6000", "1.000,000", "1,000.000", "¥", "12a", "--5", "1e5"])(
    "rejects malformed %j",
    (input) => {
      expect(parseYenInput(input)).toEqual({ ok: false, error: "invalid" });
    },
  );

  it("rejects negatives unless allowed", () => {
    expect(parseYenInput("-4000")).toEqual({ ok: false, error: "negative" });
    expect(parseYenInput("−¥4.000", { allowNegative: true })).toEqual({
      ok: true,
      value: -4_000,
    });
    expect(parseYenInput("¥-4.000", { allowNegative: true })).toEqual({ ok: true, value: -4_000 });
    expect(parseYenInput("－４０００", { allowNegative: true })).toEqual({
      ok: true,
      value: -4_000,
    });
    expect(parseYenInput("+4000")).toEqual({ ok: true, value: 4_000 });
  });

  it("rejects out-of-range amounts", () => {
    expect(parseYenInput("1000000000001")).toEqual({ ok: false, error: "out_of_range" });
    expect(parseYenInput("99999999999999999999")).toEqual({ ok: false, error: "out_of_range" });
    expect(parseYenInput("1000000000000")).toEqual({ ok: true, value: MAX_ABS_YEN });
  });
});

describe("integer division (remainder to the last element)", () => {
  it("splitEvenly puts the remainder last and preserves the total", () => {
    expect(splitEvenly(yen(10_000), 3)).toEqual([3_333, 3_333, 3_334]);
    expect(splitEvenly(yen(100), 1)).toEqual([100]);
    expect(splitEvenly(yen(2), 5)).toEqual([0, 0, 0, 0, 2]);
    expect(splitEvenly(yen(0), 3)).toEqual([0, 0, 0]);
    expect(splitEvenly(yen(-10_000), 3)).toEqual([-3_333, -3_333, -3_334]);
  });

  it("allocateByWeights floors each share and puts the remainder last", () => {
    expect(allocateByWeights(yen(100_001), [50, 30, 20])).toEqual([50_000, 30_000, 20_001]);
    expect(allocateByWeights(yen(1_000), [1, 1, 1])).toEqual([333, 333, 334]);
    expect(allocateByWeights(yen(1_000), [0, 1])).toEqual([0, 1_000]);
    const big = allocateByWeights(yen(MAX_ABS_YEN), [1, 2, 3, 4, 5, 6, 7]);
    expect(big.reduce((a, b) => a + b, 0)).toBe(MAX_ABS_YEN);
  });

  it("rejects invalid parts and weights", () => {
    expect(() => splitEvenly(yen(100), 0)).toThrow(RangeError);
    expect(() => splitEvenly(yen(100), 1.5)).toThrow(RangeError);
    expect(() => allocateByWeights(yen(100), [])).toThrow(RangeError);
    expect(() => allocateByWeights(yen(100), [0, 0])).toThrow(RangeError);
    expect(() => allocateByWeights(yen(100), [-1, 2])).toThrow(RangeError);
    expect(() => allocateByWeights(yen(100), [0.5, 2])).toThrow(RangeError);
  });
});
