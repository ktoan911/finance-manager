import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  minimumRate,
  requiredMonthly,
  roundUpTo,
  savingsPlanBooks,
  savingsPlanFinal,
  type SavingsPlanBase,
} from "./plan";

const base = (over: Partial<SavingsPlanBase> = {}): SavingsPlanBase => ({
  today: "2027-01-01" as LocalDate,
  months: 12,
  start: 0,
  compounding: "monthly",
  taxProfile: "exempt",
  ...over,
});

describe("D35: kế hoạch gửi tiết kiệm", () => {
  it("lãi 0 %: 120.000 sau 12 tháng cần gửi 10.000 mỗi tháng, 12 sổ", () => {
    expect(requiredMonthly(base(), 120_000, 0)).toBe(10_000);
    expect(savingsPlanFinal(base(), 10_000, 0)).toBe(120_000);
    expect(savingsPlanBooks(0, 10_000, 12)).toBe(12);
    expect(savingsPlanBooks(50_000, 10_000, 12)).toBe(13);
  });

  it("số ban đầu đã đủ thì không cần gửi thêm", () => {
    expect(requiredMonthly(base({ start: 200_000 }), 100_000, 0)).toBe(0);
    expect(minimumRate(base({ start: 200_000 }), 100_000, 0)).toBe(0);
  });

  it("có lãi thì cần gửi ít hơn, và đúng là số nhỏ nhất đạt mục tiêu", () => {
    const b = base({ months: 24 });
    const need = requiredMonthly(b, 1_000_000, 2_000);
    expect(need).toBeLessThan(requiredMonthly(b, 1_000_000, 0));
    expect(savingsPlanFinal(b, need, 2_000)).toBeGreaterThanOrEqual(1_000_000);
    expect(savingsPlanFinal(b, need - 1, 2_000)).toBeLessThan(1_000_000);
  });

  it("lãi tối thiểu: nhỏ nhất đạt mục tiêu; không đạt nổi thì null", () => {
    const b = base();
    const r = minimumRate(b, 121_000, 10_000)!;
    expect(r).toBeGreaterThan(0);
    expect(savingsPlanFinal(b, 10_000, r)).toBeGreaterThanOrEqual(121_000);
    expect(savingsPlanFinal(b, 10_000, r - 1)).toBeLessThan(121_000);
    expect(minimumRate(b, 1_000_000_000, 1)).toBeNull();
  });

  it("làm tròn lên bội 1.000", () => {
    expect(roundUpTo(41_201, 1_000)).toBe(42_000);
    expect(roundUpTo(42_000, 1_000)).toBe(42_000);
  });
});
