import { describe, expect, it } from "vitest";
import { samplePlan, sampleReview } from "./sample-review";

describe("dữ liệu mẫu tư vấn tự nhất quán", () => {
  it.each(["balanced", "aggressive"] as const)("%s: xô cộng đúng, tổng ≤ thu nhập", (v) => {
    const p = samplePlan(v);
    const buckets = p.buckets.reduce((s, b) => s + b.amount, 0);
    expect(buckets + p.otherCommitments).toBe(p.totalAllocated);
    expect(p.totalAllocated + p.leftover).toBe(p.income.amount);
    expect(p.leftover).toBeGreaterThanOrEqual(0);
    expect(p.achievedSavings).toBe(p.savings + p.goals.reduce((s, g) => s + g.proposed, 0));
    for (const l of p.categories) expect(l.proposed).toBeGreaterThanOrEqual(l.floor);
  });
  it("theo mục tiêu: không khả thi thì báo tối đa", () => {
    const p = samplePlan("target", 500_000);
    expect(p.feasible).toBe(false);
    expect(p.notes[0]).toMatch(/tối đa/);
    expect(samplePlan("target", 60_000).feasible).toBe(true);
  });
  it("đánh giá: tiết kiệm = thu − chi", () => {
    const r = sampleReview();
    expect(r.assessment.saved).toBe(r.assessment.income.amount - r.assessment.totalSpent);
    expect(r.assessment.totalSpent).toBe(206_920);
  });
});
