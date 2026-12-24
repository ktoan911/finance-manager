import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  RETURN_CHECKLIST,
  checklistDueDate,
  fiscalYearOf,
  kokuminPremium,
  lumpMultiplier,
  lumpSumEstimate,
  monthsUntil,
} from "./index";

const d = (s: string) => s as LocalDate;

describe("D56: tiền hưu trí hoàn lại (脱退一時金)", () => {
  it("hệ số theo bậc 6 tháng, tối đa 60", () => {
    expect([0, 5, 6, 11, 12, 35, 36, 59, 60, 90].map(lumpMultiplier)).toEqual([
      0, 0, 6, 6, 12, 30, 36, 54, 60, 60,
    ]);
  });

  it("国民年金 theo phí của năm tài chính có tháng đóng cuối (2026: 17.920 ¥)", () => {
    expect(fiscalYearOf(d("2027-03-31"))).toBe(2026);
    expect(fiscalYearOf(d("2026-04-01"))).toBe(2026);
    const e = lumpSumEstimate({
      kind: "kokumin",
      months: 36,
      monthlyKoseiDeduction: null,
      lastPaidDate: d("2026-12-31"),
    })!;
    expect(e).toMatchObject({
      multiplier: 36,
      gross: 322_560,
      tax: 0,
      net: 322_560,
      exactBasis: true,
    });
    expect(kokuminPremium(2030)).toEqual({ premium: 17_920, exact: false });
  });

  it("厚生年金 ≈ tiền bị trừ mỗi tháng × hệ số, giữ thuế 20,42 %", () => {
    const e = lumpSumEstimate({
      kind: "kosei",
      months: 40,
      monthlyKoseiDeduction: 25_620,
      lastPaidDate: d("2027-06-30"),
    })!;
    expect(e).toMatchObject({ multiplier: 36, gross: 922_320, tax: 188_337, net: 733_983 });
    expect(
      lumpSumEstimate({
        kind: "kosei",
        months: 40,
        monthlyKoseiDeduction: null,
        lastPaidDate: d("2027-06-30"),
      }),
    ).toBeNull();
    expect(
      lumpSumEstimate({
        kind: "none",
        months: 40,
        monthlyKoseiDeduction: 1,
        lastPaidDate: d("2027-06-30"),
      }),
    ).toBeNull();
  });
});

describe("D56: lịch việc trước khi về", () => {
  it("ngày nên làm = ngày về − số ngày; số tháng còn lại không âm", () => {
    const item = RETURN_CHECKLIST.find((c) => c.id === "tenshutsu")!;
    expect(checklistDueDate(d("2027-08-20"), item)).toBe("2027-08-13");
    expect(monthsUntil(d("2026-12-24"), d("2027-12-24"))).toBe(12);
    expect(monthsUntil(d("2026-12-24"), d("2027-12-23"))).toBe(11);
    expect(monthsUntil(d("2026-12-24"), d("2026-12-01"))).toBe(0);
  });
});
