import { describe, expect, it } from "vitest";
import {
  assertJarHasEnough,
  jarKey,
  jarLegKey,
  jarReason,
  jarUndoKey,
  movementDestinationJar,
  movementSourceJar,
  parseJarKey,
  planJarLegs,
  type JarRef,
} from "./jars";

const U: JarRef = { kind: "unassigned" };
const C1: JarRef = { kind: "category", categoryId: "c1" };
const C2: JarRef = { kind: "category", categoryId: "c2" };
const G1: JarRef = { kind: "goal", goalId: "g1" };
const G2: JarRef = { kind: "goal", goalId: "g2" };

describe("planJarLegs", () => {
  it.each([
    [C1, C2, [{ kind: "transfer", fromCategoryId: "c1", toCategoryId: "c2" }]],
    [U, C1, [{ kind: "transfer", fromCategoryId: null, toCategoryId: "c1" }]],
    [C1, U, [{ kind: "transfer", fromCategoryId: "c1", toCategoryId: null }]],
    [U, G1, [{ kind: "goal_hold", goalId: "g1", fromCategoryId: null }]],
    [C1, G1, [{ kind: "goal_hold", goalId: "g1", fromCategoryId: "c1" }]],
    [G1, U, [{ kind: "goal_release", goalId: "g1" }]],
    [
      G1,
      C1,
      [
        { kind: "goal_release", goalId: "g1" },
        { kind: "transfer", fromCategoryId: null, toCategoryId: "c1" },
      ],
    ],
    [
      G1,
      G2,
      [
        { kind: "goal_release", goalId: "g1" },
        { kind: "goal_hold", goalId: "g2", fromCategoryId: null },
      ],
    ],
  ] as const)("%o → %o", (from, to, legs) => {
    expect(planJarLegs(from, to)).toEqual(legs);
  });
  it("cùng hũ bị từ chối", () => {
    expect(() => planJarLegs(C1, C1)).toThrow(/khác nhau/);
    expect(() => planJarLegs(U, U)).toThrow();
  });
});

describe("khóa, nhãn, suy hũ từ movement", () => {
  it("jarKey/parseJarKey khứ hồi", () => {
    for (const r of [U, C1, G1]) expect(parseJarKey(jarKey(r))).toEqual(r);
    expect(parseJarKey("x:1")).toBeNull();
    expect(parseJarKey("goal:")).toBeNull();
  });
  it("khóa chân và khóa hoàn tác khác nhau", () => {
    expect(jarLegKey("k", 0)).toBe("jar:k:1");
    expect(jarUndoKey("k", 1)).toBe("jar:k:undo:2");
  });
  it("lý do có tiền tố và ghi chú tùy chọn", () => {
    expect(jarReason("Ăn ngoài", "Du lịch")).toBe("Chuyển hũ: Ăn ngoài → Du lịch");
    expect(jarReason("A", "B", "  bù tháng  ")).toBe("Chuyển hũ: A → B · bù tháng");
  });
  it("nguồn/đích của movement", () => {
    expect(movementSourceJar({ fromGoalId: "g1", fromCategoryId: null })).toEqual(G1);
    expect(movementSourceJar({ fromCategoryId: "c1" })).toEqual(C1);
    expect(movementSourceJar({ fromCategoryId: null })).toEqual(U);
    expect(movementDestinationJar({ toGoalId: "g1", toCategoryId: null })).toEqual(G1);
    expect(movementDestinationJar({ toGoalId: null, toCategoryId: null })).toEqual(U);
  });
});

describe("assertJarHasEnough", () => {
  const fmt = (n: number) => `¥${n}`;
  it("cho phép đúng bằng số còn lại", () => {
    expect(() => assertJarHasEnough(500, 500, "Ăn ngoài", fmt)).not.toThrow();
  });
  it("quá số còn lại → VALIDATION kèm số còn lại", () => {
    try {
      assertJarHasEnough(500, 501, "Ăn ngoài", fmt);
      expect.unreachable();
    } catch (e) {
      expect(e).toMatchObject({
        code: "VALIDATION",
        message: "Ăn ngoài chỉ còn ¥500, không chuyển được ¥501.",
        fieldErrors: { amount: ["Tối đa ¥500"] },
      });
    }
  });
  it("hũ âm hoặc 0 → thông điệp 'đã hết tiền', tối đa 0", () => {
    expect(() => assertJarHasEnough(-200, 1, "Chưa phân bổ", fmt)).toThrow(/đã hết tiền/);
  });
});
