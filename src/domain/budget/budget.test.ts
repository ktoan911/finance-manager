import { describe, expect, it } from "vitest";
import { yen } from "../money";
import {
  computeBudgetPeriod,
  diffSnapshot,
  lineFor,
  planClose,
  rolloversFromSnapshot,
  sourceWarnings,
  type BudgetCategory,
  type BudgetMovement,
} from "./index";
import { adjustmentSides, advanceSides, reversalOf, transferSides } from "./movements";

const A = { id: "A", start: "2026-11-25", endExclusive: "2026-12-25" } as const;
const B = { id: "B", start: "2026-12-25", endExclusive: "2027-01-25" } as const;

const cat = (
  id: string,
  sortOrder: number,
  extra: Partial<BudgetCategory> = {},
): BudgetCategory => ({
  id,
  name: id,
  archived: false,
  sortOrder,
  rolloverPolicy: "carry",
  rolloverGoalId: null,
  ...extra,
});
const categories = [cat("dining", 1), cat("shopping", 2)];

let seq = 0;
const mv = (
  m: Partial<BudgetMovement> & Pick<BudgetMovement, "kind" | "amount">,
): BudgetMovement => ({
  id: `m${++seq}`,
  fromPeriodId: null,
  fromCategoryId: null,
  toPeriodId: null,
  toCategoryId: null,
  toGoalId: null,
  reason: "",
  reversesMovementId: null,
  createdAt: seq,
  ...m,
});

const transfer = mv({
  kind: "transfer",
  ...transferSides({
    periodId: "A",
    fromCategoryId: "shopping",
    toCategoryId: "dining",
    amount: 2_000,
  }),
});
const advance = mv({
  kind: "advance",
  ...advanceSides(
    {
      toPeriodId: "A",
      toCategoryId: "dining",
      fromPeriodId: "B",
      fromCategoryId: "dining",
      amount: 4_000,
    },
    { from: B, to: A },
  ),
});

describe("computeBudgetPeriod — ca bắt buộc D6", () => {
  const allocA = [
    { categoryId: "dining", amount: yen(30_000) },
    { categoryId: "shopping", amount: yen(10_000) },
  ];
  const allocB = [{ categoryId: "dining", amount: yen(30_000) }];

  it("kỳ A: hạn mức sau điều chỉnh 36.000, đã chi 36.000, còn 0", () => {
    const a = computeBudgetPeriod(A, {
      categories,
      allocations: allocA,
      movements: [transfer, advance],
      spending: new Map([["dining", yen(36_000)]]),
    });
    expect(lineFor(a, "dining")).toMatchObject({
      base: 30_000,
      transferIn: 2_000,
      advanceIn: 4_000,
      adjustedLimit: 36_000,
      spent: 36_000,
      remaining: 0,
    });
    expect(lineFor(a, "shopping")).toMatchObject({
      base: 10_000,
      transferOut: 2_000,
      adjustedLimit: 8_000,
    });
  });

  it("kỳ B: hạn mức gốc 30.000, phải bù 4.000, còn 26.000", () => {
    const b = computeBudgetPeriod(B, {
      categories,
      allocations: allocB,
      movements: [advance],
      spending: new Map(),
    });
    expect(lineFor(b, "dining")).toMatchObject({
      base: 30_000,
      advanceOut: 4_000,
      adjustedLimit: 26_000,
      remaining: 26_000,
    });
  });

  it("đảo advance trả về trạng thái trước", () => {
    const rev = mv({ kind: "reversal", reversesMovementId: advance.id, ...reversalOf(advance) });
    const b = computeBudgetPeriod(B, {
      categories,
      allocations: allocB,
      movements: [advance, rev],
      spending: new Map(),
    });
    expect(lineFor(b, "dining")).toMatchObject({ advanceOut: 0, remaining: 30_000 });
    expect(() => reversalOf(rev)).toThrow();
  });

  it("adjustment một phía: + tăng, − giảm", () => {
    const up = mv({
      kind: "adjustment",
      ...adjustmentSides({ periodId: "A", categoryId: "dining", amount: 1_500 }),
    });
    const down = mv({
      kind: "adjustment",
      ...adjustmentSides({ periodId: "A", categoryId: "dining", amount: -500 }),
    });
    const a = computeBudgetPeriod(A, {
      categories,
      allocations: allocA,
      movements: [up, down],
      spending: new Map(),
    });
    expect(lineFor(a, "dining")).toMatchObject({ adjustments: 1_000, adjustedLimit: 31_000 });
  });

  it("cảnh báo khi kỳ nguồn âm", () => {
    const big = mv({
      kind: "advance",
      ...advanceSides(
        {
          toPeriodId: "A",
          toCategoryId: "dining",
          fromPeriodId: "B",
          fromCategoryId: "dining",
          amount: 40_000,
        },
        { from: B, to: A },
      ),
    });
    const b = computeBudgetPeriod(B, {
      categories,
      allocations: allocB,
      movements: [big],
      spending: new Map(),
    });
    expect(sourceWarnings("advance", big, b)).toEqual([
      { code: "SOURCE_PERIOD_NEGATIVE", periodId: "B", categoryId: "dining", remaining: -10_000 },
    ]);
  });

  it("ứng phải từ kỳ sau; chuyển phải khác danh mục", () => {
    expect(() =>
      advanceSides(
        {
          toPeriodId: "B",
          toCategoryId: "dining",
          fromPeriodId: "A",
          fromCategoryId: "dining",
          amount: 1,
        },
        { from: A, to: B },
      ),
    ).toThrow();
    expect(() =>
      transferSides({ periodId: "A", fromCategoryId: "x", toCategoryId: "x", amount: 1 }),
    ).toThrow();
    expect(() =>
      transferSides({ periodId: "A", fromCategoryId: "x", toCategoryId: "y", amount: 0 }),
    ).toThrow();
  });

  it("kỳ rỗng: mọi dòng bằng 0", () => {
    const e = computeBudgetPeriod(B, {
      categories,
      allocations: [],
      movements: [],
      spending: new Map(),
    });
    expect(e.lines).toHaveLength(2);
    expect(e.totals.remaining).toBe(0);
    expect(e.unassigned.remaining).toBe(0);
  });

  it("ẩn danh mục đã lưu trữ khi không có số liệu", () => {
    const e = computeBudgetPeriod(B, {
      categories: [...categories, cat("old", 3, { archived: true })],
      allocations: [],
      movements: [],
      spending: new Map(),
    });
    expect(e.lines.map((l) => l.categoryId)).toEqual(["dining", "shopping"]);
  });
});

describe("planClose", () => {
  it("chuyển dư theo chính sách, không chuyển phần đã dùng để bù, không chuyển số âm", () => {
    const cats = [
      cat("dining", 1),
      cat("shopping", 2, { rolloverPolicy: "return_unassigned" }),
      cat("travel", 3, { rolloverPolicy: "to_goal", rolloverGoalId: "g1" }),
      cat("grocery", 4),
    ];
    const a = computeBudgetPeriod(A, {
      categories: cats,
      allocations: [
        { categoryId: "dining", amount: yen(30_000) },
        { categoryId: "shopping", amount: yen(10_000) },
        { categoryId: "travel", amount: yen(5_000) },
        { categoryId: "grocery", amount: yen(20_000) },
      ],
      movements: [transfer],
      spending: new Map([
        ["dining", yen(30_000)],
        ["shopping", yen(5_000)],
        ["grocery", yen(25_000)],
      ]),
    });
    const plan = planClose(a, cats, "B");
    expect(
      plan.rollovers.map((r) => [
        r.fromCategoryId,
        r.toPeriodId,
        r.toCategoryId,
        r.toGoalId,
        r.amount,
      ]),
    ).toEqual([
      ["dining", "B", "dining", null, 2_000],
      ["shopping", "B", null, null, 3_000], // 10.000 − 5.000 chi − 2.000 đã chuyển đi bù
      ["travel", null, null, "g1", 5_000],
    ]);
    expect(plan.overspent.map((l) => l.categoryId)).toEqual(["grocery"]);
    const shopping = plan.snapshot.find((l) => l.categoryId === "shopping")!;
    expect(shopping).toMatchObject({ rolloverOut: 3_000, remaining: 0 });

    const again = rolloversFromSnapshot("A", "B", plan.snapshot, cats);
    expect(again.map((r) => r.idempotencyKey)).toEqual(plan.rollovers.map((r) => r.idempotencyKey));
    expect(diffSnapshot(plan.snapshot, a).length).toBeGreaterThan(0);
  });
});
