import { describe, expect, it } from "vitest";
import { asLocalDate as d } from "@/domain/dates";
import { baselinePerDay, challengeProgress, type Challenge, type ChallengeSpend } from "./index";

const base: Challenge = {
  id: "c1",
  name: "7 ngày không ăn ngoài",
  kind: "categories",
  categoryIds: ["dining"],
  start: d("2026-12-10"),
  days: 7,
  baselinePerDay: 1_000,
  endedOn: null,
  createdAt: 0,
};
const sp = (
  date: string,
  categoryId: string,
  amount: number,
  group = "flexible",
): ChallengeSpend => ({
  date: d(date),
  categoryId,
  group,
  amount,
});

describe("D38: thử thách không chi tiêu", () => {
  it("đếm ngày giữ được, chuỗi, tiền tiết kiệm ước tính", () => {
    const p = challengeProgress(
      base,
      [sp("2026-12-12", "dining", 1_200), sp("2026-12-11", "groceries", 3_000)],
      d("2026-12-15"),
    );
    expect(p.state).toBe("active");
    expect(p.dayNumber).toBe(6);
    expect(p.days.map((x) => x.status)).toEqual([
      "kept",
      "kept",
      "broken",
      "kept",
      "kept",
      "today",
      "future",
    ]);
    expect(p).toMatchObject({
      keptDays: 5,
      brokenDays: 1,
      currentStreak: 3,
      bestStreak: 3,
      spentInScope: 1_200,
      savedEstimate: 3_800,
      lastDay: "2026-12-16",
    });
  });

  it("không chi gì: bỏ qua nhóm cố định; hoàn thành / thất bại / dừng sớm / chưa bắt đầu", () => {
    const c: Challenge = {
      ...base,
      kind: "no_spend",
      categoryIds: [],
      days: 3,
      start: d("2026-12-01"),
    };
    const rent = [sp("2026-12-02", "rent", 85_000, "fixed")];
    expect(challengeProgress(c, rent, d("2026-12-15")).state).toBe("completed");
    expect(challengeProgress(c, [...rent, sp("2026-12-03", "x", 100)], d("2026-12-15")).state).toBe(
      "failed",
    );
    expect(challengeProgress({ ...c, endedOn: d("2026-12-02") }, [], d("2026-12-15")).state).toBe(
      "ended",
    );
    expect(challengeProgress(c, [], d("2026-11-30"))).toMatchObject({
      state: "upcoming",
      dayNumber: 0,
      keptDays: 0,
    });
  });

  it("mức chi cơ sở = trung bình 30 ngày trước", () => {
    expect(
      baselinePerDay(
        base,
        [
          sp("2026-11-15", "dining", 30_000),
          sp("2026-11-01", "dining", 99_999),
          sp("2026-12-10", "dining", 5),
        ],
        d("2026-12-10"),
      ),
    ).toBe(1_000);
  });
});
