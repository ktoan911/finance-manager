import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  committedSpending,
  currentPeriodContribution,
  savingsBookProjections,
  savingsBookValue,
  savingsPoolAvailable,
  type SavingsBookInput,
} from "./index";

const d = (s: string) => s as LocalDate;

describe("D33: phần dư kỳ hiện tại", () => {
  it("số đã dành để tiêu = Σ max(hạn mức, đã chi) + chi ngoài hạn mức", () => {
    expect(
      committedSpending(
        [
          { adjustedLimit: 30_000, spent: 10_000 },
          { adjustedLimit: 20_000, spent: 25_000 },
          { adjustedLimit: 0, spent: 0 },
        ],
        40_000,
      ),
    ).toBe(30_000 + 25_000 + 5_000);
    // Hoàn tiền làm chi ngoài dòng âm thì không trừ ngược.
    expect(committedSpending([{ adjustedLimit: 10_000, spent: 3_000 }], 2_000)).toBe(10_000);
  });

  it("đặt ngân sách xong: tiền thừa = thu nhập − số dành để tiêu", () => {
    expect(currentPeriodContribution(200_000, 150_000, 20_000)).toBe(50_000);
  });

  it("chưa ghi lương: không trừ trước hạn mức, chỉ trừ phần chi thật", () => {
    expect(currentPeriodContribution(0, 150_000, 5_000)).toBe(-5_000);
    expect(currentPeriodContribution(0, 150_000, 0)).toBe(0);
  });

  it("chi vượt hạn mức vẫn trừ đúng", () => {
    expect(currentPeriodContribution(200_000, 180_000, 180_000)).toBe(20_000);
  });
});

describe("D33: Tổng tiết kiệm", () => {
  it("cộng kỳ trước + kỳ này + điều chỉnh, trừ sổ đang gửi, cộng lãi sổ đã rút, trừ tiền cho vay", () => {
    expect(
      savingsPoolAvailable({
        fromPastPeriods: 120_000,
        currentPeriod: 50_000,
        adjustments: 30_000,
        openBooksPrincipal: 100_000,
        closedBooksGain: 2_391,
        lentOut: 20_000,
      }),
    ).toBe(120_000 + 50_000 + 30_000 - 100_000 + 2_391 - 20_000);
  });
});

describe("D33: giá trị sổ gửi", () => {
  const book = (over: Partial<SavingsBookInput> = {}): SavingsBookInput => ({
    principal: 1_000_000,
    ratePpm: 300,
    compounding: "annual",
    taxProfile: "exempt",
    openDate: d("2027-01-01"),
    ...over,
  });

  it("chưa tới ngày nào thì bằng gốc", () => {
    expect(savingsBookValue(book(), d("2027-01-01"))).toEqual({ value: 1_000_000, interest: 0 });
    expect(savingsBookValue(book({ ratePpm: 0 }), d("2030-01-01")).value).toBe(1_000_000);
  });

  it("một năm 0,3 %, không thuế: lãi 3.000 (365 ngày)", () => {
    expect(savingsBookValue(book(), d("2028-01-01"))).toEqual({
      value: 1_003_000,
      interest: 3_000,
    });
  });

  it("thuế Nhật 20,315 % tính từng phần, làm tròn xuống: 3.000 → ròng 2.391", () => {
    expect(savingsBookValue(book({ taxProfile: "japan" }), d("2028-01-01")).value).toBe(1_002_391);
  });

  it("lãi nhập gốc: năm thứ hai tính lãi trên cả lãi năm đầu", () => {
    const twoYears = savingsBookValue(book(), d("2029-01-01")).value;
    // Năm 2028 nhuận (366 ngày): lãi năm 2 trên 1.003.000 ≈ 3.017.
    expect(twoYears).toBeGreaterThan(1_006_000);
    const simple = savingsBookValue(book({ compounding: "none" }), d("2029-01-01")).value;
    expect(twoYears).toBeGreaterThan(simple);
  });

  it("xem trước theo mốc tháng tính từ hôm nay, tăng dần", () => {
    const rows = savingsBookProjections(book(), d("2027-01-01"));
    expect(rows.map((r) => r.months)).toEqual([3, 6, 12, 24, 36, 60]);
    expect(rows[2]!.date).toBe("2028-01-01");
    expect(rows[2]!.value).toBe(1_003_000);
    for (let i = 1; i < rows.length; i++)
      expect(rows[i]!.value).toBeGreaterThanOrEqual(rows[i - 1]!.value);
  });
});
