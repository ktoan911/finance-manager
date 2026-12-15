import { describe, expect, it } from "vitest";
import type { PaydayPlanVM } from "@/contracts/payday";
import { asLocalDate as d } from "@/domain/dates";
import { yen } from "@/domain/money";
import { poolAfterLimitChange } from "@/domain/savings-pool";
import { parsePaydayExplanation, paydaySummary, rulesExplanation } from "./index";

const plan: PaydayPlanVM = {
  target: { start: d("2026-12-15"), endExclusive: d("2027-01-15"), isNext: false },
  income: yen(277_000),
  desiredSavings: yen(50_000),
  categories: [
    {
      categoryId: "c1",
      name: "Ăn ngoài",
      bucket: "flexible",
      last: yen(36_000),
      median: yen(30_000),
      proposed: yen(25_500),
      special: yen(0),
      adjustment: "tighten",
      reason: null,
    },
  ],
  goals: [{ goalId: "g1", name: "Du lịch", proposed: yen(10_000), neededPerPeriod: yen(10_000) }],
  uncategorizedSpecial: yen(30_000),
  debtTotal: yen(0),
  limitsTotal: yen(55_500),
  goalsTotal: yen(10_000),
  toFreeSavings: yen(211_500),
  feasible: true,
  notes: [],
};

describe("D39: Nhận lương — phần thuần", () => {
  it("tóm tắt chứa số đã tính, giải thích theo luật nhắc danh mục siết/vượt", () => {
    const s = paydaySummary(plan, "JPY");
    expect(s).toContain("¥277.000");
    expect(s).toContain("Ăn ngoài | linh hoạt | ¥36.000 | ¥30.000 | ¥25.500 | muốn siết");
    expect(s).toContain("Khoản lớn không gắn danh mục: ¥30.000.");
    const r = rulesExplanation(plan, "JPY");
    expect(r.source).toBe("rules");
    expect(r.summary).toContain("¥211.500 vào Tiết kiệm tự do");
    expect(r.tips.join(" ")).toContain("Đã siết Ăn ngoài");
  });

  it("đọc JSON của AI, bỏ câu có số bịa, thiếu thì null", () => {
    const s = paydaySummary(plan, "JPY");
    const rules = rulesExplanation(plan, "JPY");
    const out = parsePaydayExplanation(
      JSON.stringify({
        summary: "Lương ¥277.000, để ¥211.500 vào Tiết kiệm tự do.",
        tips: ["Ăn ngoài giữ dưới ¥25.500.", "Mua thêm ¥99.999 đồ."],
      }),
      s,
      rules,
    );
    expect(out).toEqual({
      summary: "Lương ¥277.000, để ¥211.500 vào Tiết kiệm tự do.",
      tips: ["Ăn ngoài giữ dưới ¥25.500."],
      source: "ai",
    });
    expect(parsePaydayExplanation("không", s, rules)).toBeNull();
  });

  it("đổi hạn mức kỳ hiện tại ⇄ Tiết kiệm tự do", () => {
    const base = {
      available: 100_000,
      income: 277_000,
      committed: 181_000,
      spent: 20_000,
      emergencyReserved: 0,
      contribution: 96_000,
    };
    // Tăng 5.000: lấy từ tiết kiệm tự do.
    expect(
      poolAfterLimitChange({
        ...base,
        line: { adjustedLimit: 30_000, spent: 10_000 },
        delta: 5_000,
      }),
    ).toBe(95_000);
    // Giảm 5.000: trả về.
    expect(
      poolAfterLimitChange({
        ...base,
        line: { adjustedLimit: 30_000, spent: 10_000 },
        delta: -5_000,
      }),
    ).toBe(105_000);
    // Đã chi 28.000: giảm hạn mức xuống 25.000 chỉ trả về phần trên số đã chi.
    expect(
      poolAfterLimitChange({
        ...base,
        line: { adjustedLimit: 30_000, spent: 28_000 },
        delta: -5_000,
      }),
    ).toBe(102_000);
  });
});
