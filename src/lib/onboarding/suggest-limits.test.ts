import { describe, expect, it } from "vitest";
import { suggestLimits } from "./suggest-limits";

const rows = [
  { key: 1, spendingGroup: "fixed" as const, weight: 85_000 },
  { key: 2, spendingGroup: "essential" as const, weight: 40_000 },
  { key: 3, spendingGroup: "flexible" as const, weight: 30_000 },
  { key: 4, spendingGroup: "one_off" as const, weight: null },
];

describe("suggestLimits (50/30/20)", () => {
  it("nhu cầu ≤ 50 %, sở thích ≤ 30 %, chia theo tỉ lệ mẫu, làm tròn xuống theo bước", () => {
    const m = suggestLimits(rows, 280_000, 500);
    const needs = m.get(1)! + m.get(2)!;
    const wants = m.get(3)! + m.get(4)!;
    expect(needs).toBeLessThanOrEqual(140_000);
    expect(wants).toBeLessThanOrEqual(84_000);
    expect(m.get(1)).toBe(95_000);
    expect(m.get(2)).toBe(44_500);
    for (const v of m.values()) expect(v % 500).toBe(0);
  });
  it("không có lương thì không gợi ý", () => {
    expect(suggestLimits(rows, 0, 500).size).toBe(0);
  });
});
