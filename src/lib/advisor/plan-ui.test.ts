import { describe, expect, it } from "vitest";
import { samplePlan } from "../../../tests/fixtures/advisor-sample";
import {
  bucketSegments,
  pct,
  planChanges,
  ratioRows,
  retryAfterText,
  savingsBreakdown,
} from "./plan-ui";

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

describe("savingsBreakdown", () => {
  it("một tổng = nạp quỹ + tiết kiệm + chưa giao", () => {
    const p = samplePlan("balanced");
    const b = savingsBreakdown(p);
    expect(b.goals).toBe(17_000);
    expect(b.savings).toBe(p.savings);
    expect(b.unassigned).toBe(p.leftover);
    expect(b.total).toBe(p.achievedSavings + p.leftover);
  });
});

describe("retryAfterText", () => {
  it("làm tròn lên phút", () => {
    expect(retryAfterText(30_000)).toBe("Thử lại sau khoảng 1 phút.");
    expect(retryAfterText(300_001)).toBe("Thử lại sau khoảng 6 phút.");
  });
});

describe("ratioRows", () => {
  it("mục tiêu 50/30/20, đánh dấu dòng lệch", () => {
    const p = {
      ...samplePlan("balanced"),
      ratios: { needsPct: 52.3, wantsPct: 27.7, savingsPct: 20 },
    };
    const rows = ratioRows(p);
    expect(rows.map((r) => [r.target, r.actual, r.off])).toEqual([
      [50, 52.3, true],
      [30, 27.7, true],
      [20, 20, false],
    ]);
  });
  it("phương án cũ không có ratios thì không hiện", () => {
    expect(ratioRows(samplePlan("balanced"))).toEqual([]);
  });
  it("pct dùng dấu phẩy thập phân", () => {
    expect(pct(52.3)).toBe("52,3 %");
    expect(pct(20)).toBe("20 %");
  });
});
