import { describe, expect, it } from "vitest";
import {
  effectiveFromForChange,
  findPeriodContaining,
  planPeriodsToCover,
  type PaySchedule,
  type PeriodShape,
} from "./periods";

const s25: PaySchedule = { payDay: 25, budgetMode: "pay_period", effectiveFrom: "2026-01-01" };

describe("planPeriodsToCover", () => {
  it("tạo kỳ đầu tiên chứa ngày", () => {
    expect(planPeriodsToCover([], [s25], "2026-12-13")).toEqual([
      { start: "2026-11-25", endExclusive: "2026-12-25", mode: "pay_period", isTransition: false },
    ]);
  });

  it("sinh tiến và lùi liên tục", () => {
    const existing = [{ start: "2026-11-25", endExclusive: "2026-12-25" }] as const;
    expect(planPeriodsToCover(existing, [s25], "2027-02-01").map((p) => p.start)).toEqual([
      "2026-12-25",
      "2027-01-25",
    ]);
    expect(
      planPeriodsToCover(existing, [s25], "2026-10-01").map((p) => [p.start, p.endExclusive]),
    ).toEqual([
      ["2026-10-25", "2026-11-25"],
      ["2026-09-25", "2026-10-25"],
    ]);
    expect(planPeriodsToCover(existing, [s25], "2026-12-01")).toEqual([]);
  });

  it("đổi ngày lương: kỳ cũ giữ mốc, kỳ chuyển tiếp rồi theo lịch mới", () => {
    const existing: PeriodShape[] = [
      { start: "2026-11-25", endExclusive: "2026-12-25", mode: "pay_period", isTransition: false },
    ];
    const effectiveFrom = effectiveFromForChange(
      existing,
      { payDay: 10, budgetMode: "pay_period" },
      "2026-12-13",
    );
    expect(effectiveFrom).toBe("2026-12-25");
    const schedules = [s25, { payDay: 10, budgetMode: "pay_period" as const, effectiveFrom }];
    const created = planPeriodsToCover(existing, schedules, "2027-02-15");
    expect(created).toEqual([
      { start: "2026-12-25", endExclusive: "2027-01-10", mode: "pay_period", isTransition: true },
      { start: "2027-01-10", endExclusive: "2027-02-10", mode: "pay_period", isTransition: false },
      { start: "2027-02-10", endExclusive: "2027-03-10", mode: "pay_period", isTransition: false },
    ]);
    const all = [...existing, ...created];
    expect(findPeriodContaining(all, "2026-12-01")).toMatchObject({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
    });
  });

  it("đổi sang tháng dương lịch", () => {
    const existing = [{ start: "2026-11-25", endExclusive: "2026-12-25" }] as const;
    const schedules: PaySchedule[] = [
      s25,
      { payDay: 25, budgetMode: "calendar_month", effectiveFrom: "2026-12-25" },
    ];
    expect(planPeriodsToCover(existing, schedules, "2027-01-05")).toEqual([
      {
        start: "2026-12-25",
        endExclusive: "2027-01-01",
        mode: "calendar_month",
        isTransition: true,
      },
      {
        start: "2027-01-01",
        endExclusive: "2027-02-01",
        mode: "calendar_month",
        isTransition: false,
      },
    ]);
  });

  it("ngày lương 31 qua tháng 2 năm nhuận và không nhuận", () => {
    const s31: PaySchedule = { payDay: 31, budgetMode: "pay_period", effectiveFrom: "2027-01-01" };
    expect(planPeriodsToCover([], [s31], "2028-02-15")[0]).toMatchObject({
      start: "2028-01-31",
      endExclusive: "2028-02-29",
    });
    const existing = [{ start: "2028-01-31", endExclusive: "2028-02-29" }] as const;
    expect(planPeriodsToCover(existing, [s31], "2028-03-30")).toEqual([
      { start: "2028-02-29", endExclusive: "2028-03-31", mode: "pay_period", isTransition: false },
    ]);
    expect(planPeriodsToCover([], [s31], "2027-02-28")[0]).toMatchObject({
      start: "2027-02-28",
      endExclusive: "2027-03-31",
    });
  });
});
