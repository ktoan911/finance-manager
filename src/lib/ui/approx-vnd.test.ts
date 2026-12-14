import { describe, expect, it } from "vitest";
import {
  approxVndAmount,
  formatApproxVnd,
  parseApproxVndPref,
  rateToText,
  suggestRateFromHistory,
} from "./approx-vnd";

describe("approx-vnd (D30)", () => {
  it("quy đổi và làm tròn theo độ lớn", () => {
    expect(approxVndAmount(30_000, { num: 170, den: 1 })).toBe(5_100_000);
    expect(approxVndAmount(34_762, { num: 170, den: 1 })).toBe(5_910_000);
    expect(approxVndAmount(120, { num: 341, den: 2 })).toBe(20_000);
    expect(approxVndAmount(1, { num: 170, den: 1 })).toBe(200);
    expect(approxVndAmount(-4_000, { num: 170, den: 1 })).toBe(-680_000);
    expect(approxVndAmount(0, { num: 170, den: 1 })).toBe(0);
  });

  it("định dạng ₫ có ký hiệu ≈", () => {
    expect(formatApproxVnd(30_000, { num: 170, den: 1 })).toBe("≈ 5.100.000 ₫");
    expect(formatApproxVnd(-4_000, { num: 170, den: 1 })).toBe("≈ −680.000 ₫");
  });

  it("đọc cài đặt đã lưu, bỏ qua dữ liệu hỏng", () => {
    expect(parseApproxVndPref(null)).toBeNull();
    expect(parseApproxVndPref("{")).toBeNull();
    expect(parseApproxVndPref('{"enabled":true,"num":0,"den":1}')).toBeNull();
    expect(parseApproxVndPref('{"enabled":true,"num":170,"den":1}')).toEqual({
      enabled: true,
      num: 170,
      den: 1,
    });
  });

  it("gợi ý tỷ giá từ lịch sử đổi đơn vị", () => {
    expect(suggestRateFromHistory([])).toBeNull();
    expect(
      suggestRateFromHistory([
        { from: "JPY", to: "VND", mode: "relabel", rateNum: null, rateDen: null },
        { from: "VND", to: "JPY", mode: "convert", rateNum: 1, rateDen: 170 },
      ]),
    ).toEqual({ num: 170, den: 1 });
    expect(
      suggestRateFromHistory([
        { from: "JPY", to: "VND", mode: "convert", rateNum: 341, rateDen: 2 },
      ]),
    ).toEqual({ num: 341, den: 2 });
  });

  it("hiện tỷ giá cho ô nhập", () => {
    expect(rateToText({ num: 170, den: 1 })).toBe("170");
    expect(rateToText({ num: 341, den: 2 })).toBe("170,5");
  });
});
