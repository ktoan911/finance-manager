import { describe, expect, it } from "vitest";
import { parseRate } from "./rate";

describe("parseRate (D18)", () => {
  it("số nguyên và thập phân dấu phẩy, tối giản", () => {
    expect(parseRate("180")).toEqual({ num: 180, den: 1 });
    expect(parseRate("0,005")).toEqual({ num: 1, den: 200 });
    expect(parseRate("1,5")).toEqual({ num: 3, den: 2 });
    expect(parseRate("1.000")).toEqual({ num: 1000, den: 1 });
  });
  it("từ chối sai và quá phạm vi", () => {
    expect(parseRate("0")).toBe("invalid");
    expect(parseRate("-1")).toBe("invalid");
    expect(parseRate("abc")).toBe("invalid");
    expect(parseRate("0,0000000001")).toBe("out_of_range");
  });
});
