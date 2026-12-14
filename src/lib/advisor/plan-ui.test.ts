import { describe, expect, it } from "vitest";
import { samplePlan } from "../../../tests/fixtures/advisor-sample";
import { bucketSegments, planChanges, retryAfterText } from "./plan-ui";

describe("planChanges", () => {
  it("chỉ liệt kê hạn mức đổi và quỹ được nạp", () => {
    const c = planChanges(samplePlan("balanced"));
    const names = c.limits.map((l) => l.name);
    expect(names).toContain("Siêu thị");
    expect(names).not.toContain("Tiền nhà");
    expect(c.unchanged + c.limits.length).toBe(7);
    expect(c.goals).toEqual([{ id: "goal:sample-travel", name: "Quỹ du lịch", amount: 17_000 }]);
  });
});

describe("bucketSegments", () => {
  it("tổng phần trăm đúng 100, đoạn 0 bị bỏ", () => {
    for (const v of ["balanced", "aggressive"] as const) {
      const segs = bucketSegments(samplePlan(v));
      expect(segs.reduce((s, x) => s + x.pct, 0)).toBe(100);
      expect(segs.every((s) => s.amount > 0)).toBe(true);
    }
  });
});

describe("retryAfterText", () => {
  it("làm tròn lên phút", () => {
    expect(retryAfterText(30_000)).toBe("Thử lại sau khoảng 1 phút.");
    expect(retryAfterText(300_001)).toBe("Thử lại sau khoảng 6 phút.");
  });
});
