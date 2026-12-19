import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  budgetRemaining,
  budgetRemainingAsOf,
  poolAfterLimitChange,
  savingsBookProjections,
  savingsBookValue,
  savingsPoolAvailable,
  type SavingsBookInput,
} from "./index";

const d = (s: string) => s as LocalDate;

describe("D44: Tiết kiệm tự do = tổng số dư tài khoản − ngân sách còn lại − quỹ", () => {
  it("ngân sách còn lại: chi lố góp số âm, phần ứng kỳ sau không tính", () => {
    expect(
      budgetRemaining([
        { adjustedLimit: 30_000, spent: 10_000 },
        { adjustedLimit: 20_000, spent: 25_000 },
        { adjustedLimit: 0, spent: 0 },
      ]),
    ).toBe(20_000 - 5_000);
    // Hạn mức 10.000 + ứng kỳ sau 4.000, đã chi 12.000: như chưa ứng (còn −2.000).
    expect(budgetRemaining([{ adjustedLimit: 14_000, spent: 12_000, advanceIn: 4_000 }])).toBe(
      -2_000,
    );
  });

  it("tài khoản = tự do + ngân sách còn lại + quỹ mục tiêu", () => {
    const parts = { accountsTotal: 500_000, budgetRemaining: 120_000, goalsHeld: 80_000 };
    const free = savingsPoolAvailable(parts);
    expect(free).toBe(300_000);
    expect(free + parts.budgetRemaining + parts.goalsHeld).toBe(parts.accountsTotal);
  });

  it("chi trong hạn mức không đổi Tiết kiệm tự do; chi lố cũng không (cứ để âm)", () => {
    const before = savingsPoolAvailable({
      accountsTotal: 500_000,
      budgetRemaining: budgetRemaining([{ adjustedLimit: 30_000, spent: 0 }]),
      goalsHeld: 0,
    });
    const after = savingsPoolAvailable({
      accountsTotal: 500_000 - 36_000,
      budgetRemaining: budgetRemaining([{ adjustedLimit: 30_000, spent: 36_000 }]),
      goalsHeld: 0,
    });
    expect(after).toBe(before);
  });

  it("đổi hạn mức kỳ hiện tại ⇄ Tiết kiệm tự do; ứng kỳ sau thì không đổi", () => {
    expect(poolAfterLimitChange({ available: 100_000, delta: 5_000 })).toBe(95_000);
    expect(poolAfterLimitChange({ available: 100_000, delta: -5_000 })).toBe(105_000);
    expect(poolAfterLimitChange({ available: 100_000, delta: 6_000, source: "savings" })).toBe(
      94_000,
    );
    expect(poolAfterLimitChange({ available: 100_000, delta: 6_000, source: "next_period" })).toBe(
      100_000,
    );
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

describe("D46: chi ghi trước cho ngày sau không làm Tiết kiệm tự do tăng", () => {
  it("số còn lại tính theo đã chi đến hôm nay", () => {
    const lines = [{ categoryId: "home", adjustedLimit: 100_000, advanceIn: 0 }];
    // Hôm nay đã chi 10.000; khoản 80.000 ghi cho ngày 27 chưa tới hạn (số dư chưa giảm).
    const before = savingsPoolAvailable({
      accountsTotal: 200_000 - 10_000,
      budgetRemaining: budgetRemainingAsOf(lines, new Map([["home", 10_000]])),
      goalsHeld: 0,
    });
    expect(before).toBe(100_000);
    // Tới ngày 27: số dư giảm 80.000, đã chi đến hôm nay tăng 80.000 ⇒ không đổi.
    const onDate = savingsPoolAvailable({
      accountsTotal: 200_000 - 90_000,
      budgetRemaining: budgetRemainingAsOf(lines, new Map([["home", 90_000]])),
      goalsHeld: 0,
    });
    expect(onDate).toBe(100_000);
  });

  it("danh mục chưa chi coi như 0, trừ phần ứng kỳ sau", () => {
    expect(
      budgetRemainingAsOf(
        [
          { categoryId: "a", adjustedLimit: 30_000, advanceIn: 5_000 },
          { categoryId: "b", adjustedLimit: 10_000 },
        ],
        new Map([["b", 12_000]]),
      ),
    ).toBe(25_000 - 2_000);
  });
});
