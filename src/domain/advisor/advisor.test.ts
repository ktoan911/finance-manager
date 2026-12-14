import { describe, expect, it } from "vitest";
import type { LocalDate } from "../dates";
import { yen, type Yen } from "../money";
import {
  assessSpending,
  buildAllocationPlan,
  goalWhatIf,
  medianYen,
  numberTokens,
  roundLargestRemainder,
  rulesNarrative,
  trendOf,
  usesOnlyKnownNumbers,
  type AdvisorCategory,
  type HistoryPeriod,
  type PlanCategoryInput,
  type PlanInput,
} from ".";

const d = (s: string) => s as LocalDate;
const Y = (n: number) => yen(n);

const CATS: AdvisorCategory[] = [
  { id: "rent", name: "Tiền nhà", group: "fixed", archived: false },
  { id: "food", name: "Siêu thị", group: "essential", archived: false },
  { id: "eat", name: "Ăn ngoài", group: "flexible", archived: false },
  { id: "shop", name: "Mua sắm", group: null, archived: false },
];

function period(
  start: string,
  end: string,
  spend: Record<string, number>,
  limits: Record<string, number> | null = null,
  coverage: "full" | "partial" = "full",
): HistoryPeriod {
  return {
    start: d(start),
    endExclusive: d(end),
    coverage,
    spending: new Map(Object.entries(spend).map(([k, v]) => [k, Y(v)])),
    limits: limits ? new Map(Object.entries(limits).map(([k, v]) => [k, Y(v)])) : null,
    income: Y(300_000),
  };
}

const HISTORY: HistoryPeriod[] = [
  period("2026-06-25", "2026-07-25", { rent: 85_000, food: 40_000, eat: 20_000, shop: 10_000 }),
  period("2026-07-25", "2026-08-25", { rent: 85_000, food: 42_000, eat: 25_000, shop: 12_000 }),
  period("2026-08-25", "2026-09-25", { rent: 85_000, food: 41_000, eat: 30_000, shop: 9_000 }),
  period("2026-09-25", "2026-10-25", { rent: 85_000, food: 39_000, eat: 35_000, shop: 11_000 }),
  period("2026-10-25", "2026-11-25", { rent: 85_000, food: 43_000, eat: 40_000, shop: 10_000 }),
  period(
    "2026-11-25",
    "2026-12-25",
    { rent: 85_000, food: 40_000, eat: 60_000, shop: 30_000 },
    { rent: 85_000, food: 45_000, eat: 30_000, shop: 15_000 },
  ),
];

const assess = (history = HISTORY) =>
  assessSpending({
    currency: "JPY",
    categories: CATS,
    history,
    income: { amount: Y(300_000), source: "actual" },
  });

function planInput(over: Partial<PlanInput> = {}): PlanInput {
  const a = assess();
  const categories: PlanCategoryInput[] = a.categories.map((c) => ({
    id: c.categoryId,
    name: c.name,
    bucket: c.bucket,
    median: c.median,
    periods: c.periods,
    volatilityPct: c.volatilityPct,
    last: c.last,
    currentLimit: c.lastLimit,
    commitment: Y(0),
  }));
  return {
    variant: "balanced",
    currency: "JPY",
    income: Y(300_000),
    fullPeriods: a.fullPeriods,
    otherCommitments: Y(0),
    categories,
    goals: [
      {
        id: "g-trip",
        name: "Du lịch",
        targetAmount: Y(120_000),
        targetDate: d("2027-06-30"),
        held: Y(20_000),
        periodsLeft: 7,
      },
      {
        id: "g-pc",
        name: "Máy tính",
        targetAmount: Y(200_000),
        targetDate: null,
        held: Y(0),
        periodsLeft: null,
      },
    ],
    liquidUnreserved: Y(500_000),
    ...over,
  };
}

describe("stats", () => {
  it("median floors between the two middles", () => {
    expect(medianYen([Y(1), Y(4)])).toBe(2);
    expect(medianYen([Y(5), Y(1), Y(3)])).toBe(3);
    expect(medianYen([])).toBe(0);
  });
  it("trend needs ≥3 points and classifies slope", () => {
    expect(trendOf([1, 2])).toBe("unknown");
    expect(trendOf([100, 120, 140])).toBe("up");
    expect(trendOf([140, 120, 100])).toBe("down");
    expect(trendOf([100, 101, 100])).toBe("stable");
  });
  it("largest remainder keeps multiples of step and total within one step", () => {
    const values = [12_345, 6_789, 1_111, 999];
    const { rounded, residual } = roundLargestRemainder(values, ["a", "b", "c", "d"], 500);
    for (const r of rounded) expect(r % 500).toBe(0);
    const sum = rounded.reduce((a, b) => a + b, 0);
    expect(sum + residual).toBe(values.reduce((a, b) => a + b, 0));
    expect(residual).toBeGreaterThanOrEqual(0);
    expect(residual).toBeLessThan(500);
  });
});

describe("assessSpending", () => {
  it("computes median, delta, trend, flags for the reviewed period", () => {
    const a = assess();
    expect(a.dataStatus).toBe("ok");
    expect(a.usedPeriods).toHaveLength(6);
    const eat = a.categories.find((c) => c.categoryId === "eat")!;
    expect(eat.median).toBe(32_500);
    expect(eat.last).toBe(60_000);
    expect(eat.deltaVsMedian).toBe(27_500);
    expect(eat.trend).toBe("up");
    expect(eat.flags).toEqual(["over_limit_strong", "unusual_large", "rising"]);
    const rent = a.categories.find((c) => c.categoryId === "rent")!;
    expect(rent.flags).toEqual([]);
    expect(rent.volatilityPct).toBe(0);
    expect(a.totalSpent).toBe(215_000);
    expect(a.saved).toBe(85_000);
    expect(a.savingsRatePct).toBe(28.3);
    expect(a.flags[0]!.code).toBe("over_limit_strong");
  });

  it("reports insufficient data with fewer than 2 full periods (partial ones only as fallback)", () => {
    const few = [
      period("2026-10-25", "2026-11-25", { eat: 10_000 }, null, "partial"),
      period("2026-11-25", "2026-12-25", { eat: 20_000 }),
    ];
    const a = assess(few);
    expect(a.dataStatus).toBe("insufficient_data");
    expect(a.dataNote).toContain("Chưa đủ dữ liệu");
    expect(a.usedPeriods).toHaveLength(1);
    const onlyPartial = assess([
      period("2026-11-25", "2026-12-25", { eat: 5_000 }, null, "partial"),
    ]);
    expect(onlyPartial.dataStatus).toBe("insufficient_data");
    expect(onlyPartial.categories[0]!.median).toBe(5_000);
  });
});

describe("buildAllocationPlan", () => {
  const variants = ["balanced", "aggressive", "target"] as const;

  it("is deterministic and independent of input order", () => {
    const input = planInput();
    const p1 = buildAllocationPlan(input);
    const p2 = buildAllocationPlan({
      ...input,
      categories: [...input.categories].reverse(),
      goals: [...input.goals].reverse(),
    });
    expect(p2).toEqual(p1);
    expect(buildAllocationPlan(structuredClone(input))).toEqual(p1);
  });

  it("never allocates more than income and limits are multiples of the step", () => {
    for (const variant of variants) {
      for (const income of [50_000, 150_000, 200_000, 300_000, 1_000_000]) {
        const p = buildAllocationPlan(
          planInput({
            variant,
            income: Y(income),
            desiredSavings: Y(80_000),
            otherCommitments: Y(3_000),
          }),
        );
        const limits = p.categories.reduce((a, c) => a + c.proposed, 0);
        const goals = p.goals.reduce((a, g) => a + g.proposed, 0);
        expect(limits + goals + p.savings + p.otherCommitments).toBe(p.totalAllocated);
        expect(p.totalAllocated).toBeLessThanOrEqual(income);
        expect(p.leftover).toBeGreaterThanOrEqual(0);
        expect(p.totalAllocated + p.leftover).toBe(income);
        for (const c of p.categories) {
          if (c.bucket !== "fixed") expect(c.proposed % p.roundingStep).toBe(0);
          expect(c.proposed).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });

  it("balanced keeps fixed at baseline, essential ≥95% and cuts flexible first", () => {
    const p = buildAllocationPlan(planInput({ income: Y(200_000) }));
    const rent = p.categories.find((c) => c.categoryId === "rent")!;
    const food = p.categories.find((c) => c.categoryId === "food")!;
    expect(rent.proposed).toBe(85_000);
    expect(food.proposed * 100).toBeGreaterThanOrEqual(food.baseline * 95 - 500 * 100);
    expect(p.cuts.length).toBeGreaterThan(0);
    expect(p.cuts.every((c) => c.refId !== "cat:rent")).toBe(true);
    // Danh sách cắt xếp theo tác động.
    for (let i = 1; i < p.cuts.length; i++)
      expect(p.cuts[i - 1]!.amount).toBeGreaterThanOrEqual(p.cuts[i]!.amount);
  });

  it("aggressive always brings flexible categories to their floor; cuts exclude rounding noise", () => {
    const b = buildAllocationPlan(planInput({ income: Y(1_000_000) }));
    expect(b.cuts).toEqual([]);
    const g = buildAllocationPlan(planInput({ variant: "aggressive", income: Y(1_000_000) }));
    for (const c of g.categories.filter((x) => x.bucket === "flexible")) {
      expect(c.proposed).toBeLessThanOrEqual(c.floor + 500);
      expect(c.cut).toBeGreaterThan(0);
    }
    expect(g.leftover).toBeLessThan(500);
  });

  it("aggressive saves at least as much as balanced", () => {
    const b = buildAllocationPlan(planInput({ variant: "balanced" }));
    const g = buildAllocationPlan(planInput({ variant: "aggressive" }));
    expect(g.achievedSavings).toBeGreaterThanOrEqual(b.achievedSavings);
    expect(b.feasible).toBe(true);
  });

  it("target variant: infeasible → max feasible savings + ranked cuts", () => {
    const p = buildAllocationPlan(
      planInput({ variant: "target", income: Y(200_000), desiredSavings: Y(150_000) }),
    );
    expect(p.feasible).toBe(false);
    expect(p.maxFeasibleSavings).toBeLessThan(150_000);
    expect(p.achievedSavings).toBeLessThanOrEqual(p.maxFeasibleSavings);
    expect(p.notes.join(" ")).toContain("tối đa khả thi");
    for (const c of p.categories) expect(c.proposed).toBeGreaterThanOrEqual(c.floor - 500);
  });

  it("target variant with priority goals funds only those, in order", () => {
    const p = buildAllocationPlan(planInput({ variant: "target", priorityGoalIds: ["g-pc"] }));
    const pc = p.goals.find((g) => g.goalId === "g-pc")!;
    const trip = p.goals.find((g) => g.goalId === "g-trip")!;
    expect(pc.prioritized).toBe(true);
    expect(pc.neededPerPeriod).toBe(17_000); // ⌈200.000 / 12⌉ = 16.667 → bước 500
    expect(pc.proposed).toBe(17_000);
    expect(trip.proposed).toBe(0);
    expect(p.desiredSavings).toBe(17_000);
  });

  it("goal with deadline: needed = ⌈remaining / periods left⌉ (rounded up to step, capped)", () => {
    const p = buildAllocationPlan(planInput());
    const trip = p.goals.find((g) => g.goalId === "g-trip")!;
    expect(trip.remaining).toBe(100_000);
    expect(trip.neededPerPeriod).toBe(14_500); // 14.286 → 14.500
    expect(trip.onTrack).toBe(true);
    const capped = buildAllocationPlan(
      planInput({
        goals: [
          {
            id: "g",
            name: "Gần xong",
            targetAmount: Y(10_100),
            targetDate: d("2027-01-10"),
            held: Y(10_000),
            periodsLeft: 1,
          },
        ],
      }),
    );
    expect(capped.goals[0]!.neededPerPeriod).toBe(100);
  });

  it("income below fixed costs still keeps the total within income", () => {
    const p = buildAllocationPlan(planInput({ income: Y(60_000) }));
    expect(p.totalAllocated).toBeLessThanOrEqual(60_000);
    expect(p.feasible).toBe(false);
    expect(p.notes[0]).toContain("không đủ");
  });

  it("no income → not applicable, limits from history", () => {
    const p = buildAllocationPlan(planInput({ income: Y(0) }));
    expect(p.applicable).toBe(false);
    expect(p.categories.find((c) => c.categoryId === "rent")!.proposed).toBe(85_000);
  });

  it("no history → baseline from current limits", () => {
    const p = buildAllocationPlan(
      planInput({
        categories: [
          {
            id: "eat",
            name: "Ăn ngoài",
            bucket: "flexible",
            median: Y(0),
            periods: 0,
            volatilityPct: null,
            last: Y(0),
            currentLimit: Y(30_000),
            commitment: Y(0),
          },
        ],
      }),
    );
    expect(p.categories[0]!.baseline).toBe(30_000);
    expect(p.categories[0]!.proposed).toBe(30_000);
  });

  it("emergency fund target = 3 months of fixed + essential", () => {
    const p = buildAllocationPlan(planInput({ liquidUnreserved: Y(100_000) }));
    const essential = p.categories
      .filter((c) => c.bucket !== "flexible")
      .reduce((a, c) => a + c.baseline, 0);
    expect(p.emergency.targetAmount).toBe(essential * 3);
    expect(p.emergency.shortfall).toBe(essential * 3 - 100_000);
    expect(p.emergency.proposed).toBeGreaterThan(0);
    expect(p.savings).toBeGreaterThanOrEqual(p.emergency.proposed);
  });

  it("goal what-if", () => {
    expect(
      goalWhatIf({
        targetAmount: Y(1_000_000),
        periods: 12,
        alreadyHeld: Y(100_000),
        maxFeasibleSavings: Y(80_000),
      }),
    ).toEqual({ perPeriod: 75_000, feasible: true });
  });
});

describe("buildAllocationPlan: giới hạn ổn định (D25a)", () => {
  const cat = (
    id: string,
    bucket: PlanCategoryInput["bucket"],
    median: number,
    currentLimit: number | null,
    periods = 1,
  ): PlanCategoryInput => ({
    id,
    name: id,
    bucket,
    median: Y(median),
    periods,
    volatilityPct: 0,
    last: Y(median),
    currentLimit: currentLimit === null ? null : Y(currentLimit),
    commitment: Y(0),
  });
  const base = (over: Partial<PlanInput>): PlanInput => ({
    variant: "balanced",
    currency: "JPY",
    income: Y(300_000),
    fullPeriods: 1,
    otherCommitments: Y(0),
    categories: [
      cat("rent", "fixed", 85_000, 85_000),
      cat("train", "essential", 2_500, 8_000),
      cat("food", "essential", 40_000, 45_000),
      cat("eat", "flexible", 33_000, 30_000),
    ],
    goals: [],
    liquidUnreserved: Y(1_000_000),
    ...over,
  });
  const line = (p: ReturnType<typeof buildAllocationPlan>, id: string) =>
    p.categories.find((c) => c.categoryId === id)!;
  const sumOk = (p: ReturnType<typeof buildAllocationPlan>) => {
    const limits = p.categories.reduce((a, c) => a + c.proposed, 0);
    const goals = p.goals.reduce((a, g) => a + g.proposed, 0);
    expect(limits + goals + p.savings + p.otherCommitments).toBe(p.totalAllocated);
    expect(p.totalAllocated + p.leftover).toBe(p.income);
    expect(p.leftover).toBeGreaterThanOrEqual(0);
  };

  it("1 kỳ dữ liệu: không hạ cố định/thiết yếu dưới hạn mức hiện tại, ghi lý do; chỉ chỉnh linh hoạt", () => {
    for (const variant of ["balanced", "aggressive", "target"] as const) {
      for (const income of [300_000, 160_000]) {
        const p = buildAllocationPlan(
          base({ variant, income: Y(income), desiredSavings: Y(100_000) }),
        );
        expect(line(p, "train").proposed).toBe(8_000);
        expect(line(p, "food").proposed).toBe(45_000);
        expect(line(p, "rent").proposed).toBe(85_000);
        expect(line(p, "train").reason).toContain("Mới có 1 kỳ dữ liệu đầy đủ");
        expect(line(p, "food").reason).toContain("giữ hạn mức hiện tại");
        expect(line(p, "rent").reason).toBeNull();
        expect(p.cuts.every((c) => c.refId === "cat:eat")).toBe(true);
        sumOk(p);
      }
    }
    // Không đạt mục tiêu ⇒ ghi chú nói rõ đang giữ nhóm nào.
    const tight = buildAllocationPlan(
      base({ variant: "target", income: Y(160_000), desiredSavings: Y(100_000) }),
    );
    expect(tight.feasible).toBe(false);
    expect(tight.notes.join(" ")).toContain("giữ nguyên hạn mức food, train");
    expect(line(tight, "eat").proposed).toBe(16_500); // sàn 50 % của Theo mục tiêu
  });

  it("chưa có hạn mức hiện tại: vẫn theo trung vị", () => {
    const p = buildAllocationPlan(base({ categories: [cat("train", "essential", 2_500, null)] }));
    expect(line(p, "train").proposed).toBe(2_500);
    expect(line(p, "train").reason).toBeNull();
  });

  it("đủ dữ liệu: thiết yếu chỉ hạ tối đa 15 %/kỳ so với hạn mức hiện tại", () => {
    for (const variant of ["balanced", "aggressive"] as const) {
      const p = buildAllocationPlan(base({ variant, fullPeriods: 6 }));
      const train = line(p, "train");
      expect(train.proposed).toBe(7_000); // ⌈8.000 × 85 %⌉ theo bước ¥500
      expect(train.proposed).toBeGreaterThanOrEqual(8_000 * 0.85);
      expect(train.reason).toContain("tối đa 15 %");
      expect(line(p, "food").proposed).toBeGreaterThanOrEqual(45_000 * 0.85);
      sumOk(p);
    }
    // Phần không hạ được nằm ở phần dư/tiết kiệm, tổng vẫn khớp; thiếu thì ghi chú nói rõ.
    const tight = buildAllocationPlan(base({ fullPeriods: 6, income: Y(150_000) }));
    sumOk(tight);
    expect(line(tight, "train").proposed).toBe(7_000);
    expect(tight.feasible).toBe(false);
    expect(tight.notes.join(" ")).toContain("giới hạn ổn định");
  });

  it("đủ dữ liệu + người dùng tự nhập số tiết kiệm: được hạ thiết yếu quá 15 % tới sàn, ghi rõ", () => {
    const p = buildAllocationPlan(
      base({ variant: "target", fullPeriods: 6, income: Y(180_000), desiredSavings: Y(60_000) }),
    );
    const train = line(p, "train");
    expect(train.proposed).toBeLessThan(7_000);
    expect(train.proposed).toBeGreaterThanOrEqual(2_500);
    expect(train.reason).toContain("Hạ quá giới hạn ổn định");
    const cut = p.cuts.find((c) => c.refId === "cat:train")!;
    expect(cut.reason).toContain("Vượt giới hạn");
    sumOk(p);
    // Không tự nhập số (Cân bằng) thì không vượt giới hạn.
    const b = buildAllocationPlan(base({ fullPeriods: 6, income: Y(180_000) }));
    expect(line(b, "train").proposed).toBe(7_000);
  });
});

describe("buildAllocationPlan: danh mục có chi thật không về 0", () => {
  const cat = (
    id: string,
    bucket: PlanCategoryInput["bucket"],
    median: number,
    currentLimit: number | null,
  ): PlanCategoryInput => ({
    id,
    name: id,
    bucket,
    median: Y(median),
    periods: 3,
    volatilityPct: 0,
    last: Y(median),
    currentLimit: currentLimit === null ? null : Y(currentLimit),
    commitment: Y(0),
  });
  const input = (over: Partial<PlanInput> = {}): PlanInput => ({
    variant: "balanced",
    currency: "JPY",
    income: Y(300_000),
    fullPeriods: 3,
    otherCommitments: Y(0),
    categories: [
      cat("rent", "fixed", 85_000, 85_000),
      cat("fees", "flexible", 110, 1_000),
      cat("eat", "flexible", 33_000, 30_000),
      cat("unused", "flexible", 0, 300),
      cat("never", "flexible", 0, 1_000),
    ],
    goals: [],
    liquidUnreserved: Y(1_000_000),
    ...over,
  });
  const line = (p: ReturnType<typeof buildAllocationPlan>, id: string) =>
    p.categories.find((c) => c.categoryId === id)!;
  const sumOk = (p: ReturnType<typeof buildAllocationPlan>) => {
    const limits = p.categories.reduce((a, c) => a + c.proposed, 0);
    const goals = p.goals.reduce((a, g) => a + g.proposed, 0);
    expect(limits + goals + p.savings + p.otherCommitments).toBe(p.totalAllocated);
    expect(p.totalAllocated + p.leftover).toBe(p.income);
    expect(p.leftover).toBeGreaterThanOrEqual(0);
    expect(p.totalAllocated).toBeLessThanOrEqual(p.income);
  };

  it("trung vị > 0 ⇒ tối thiểu một bước (JPY ¥500, VND 50.000 ₫); không có chi ⇒ được ¥0", () => {
    for (const variant of ["balanced", "aggressive", "target"] as const) {
      const p = buildAllocationPlan(input({ variant, desiredSavings: Y(50_000) }));
      expect(line(p, "fees").proposed).toBe(500);
      expect(line(p, "fees").cut).toBe(0);
      // #27: hạn mức ¥300 chênh < 1 bước so với đề xuất ¥0 ⇒ giữ nguyên.
      expect(line(p, "unused").proposed).toBe(300);
      expect(line(p, "unused").unchanged).toBe(true);
      // Không có chi nào ⇒ được đề xuất ¥0 (chênh ≥ 1 bước nên không giữ nguyên).
      expect(line(p, "never").proposed).toBe(0);
      sumOk(p);
    }
    const vnd = buildAllocationPlan(
      input({
        currency: "VND",
        income: Y(30_000_000),
        categories: [
          cat("fees", "flexible", 11_000, 100_000),
          cat("eat", "flexible", 3_300_000, null),
        ],
      }),
    );
    expect(line(vnd, "fees").proposed).toBe(50_000);
    sumOk(vnd);
  });

  it("phần thêm lấy từ phần dư/tiết kiệm, tổng vẫn khớp", () => {
    const withFee = buildAllocationPlan(input({ variant: "aggressive" }));
    const noFee = buildAllocationPlan(
      input({
        variant: "aggressive",
        categories: input().categories.filter((c) => c.id !== "fees"),
      }),
    );
    expect(withFee.achievedSavings).toBe(noFee.achievedSavings - 500);
    sumOk(withFee);
  });

  it("thu nhập không còn chỗ cho thêm một bước ⇒ giữ 0, không vượt thu nhập", () => {
    const p = buildAllocationPlan(input({ income: Y(85_000) }));
    expect(p.totalAllocated).toBeLessThanOrEqual(85_000);
    sumOk(p);
  });
});

describe("D25b: #11 số đã chi, #27 thay đổi vụn, 50/30/20, khoản đặc biệt", () => {
  const cat = (
    id: string,
    bucket: PlanCategoryInput["bucket"],
    median: number,
    currentLimit: number | null,
    over: Partial<PlanCategoryInput> = {},
  ): PlanCategoryInput => ({
    id,
    name: id,
    bucket,
    median: Y(median),
    periods: 3,
    volatilityPct: 0,
    last: Y(median),
    currentLimit: currentLimit === null ? null : Y(currentLimit),
    commitment: Y(0),
    ...over,
  });
  const CATS = [
    cat("rent", "fixed", 85_000, 85_000),
    cat("food", "essential", 40_000, 40_000),
    cat("train", "essential", 8_000, 8_000),
    cat("eat", "flexible", 33_000, 30_000),
  ];
  const input = (over: Partial<PlanInput> = {}): PlanInput => ({
    variant: "rule_50_30_20",
    currency: "JPY",
    income: Y(300_000),
    fullPeriods: 3,
    otherCommitments: Y(0),
    categories: CATS,
    goals: [],
    liquidUnreserved: Y(1_000_000),
    ...over,
  });
  const line = (p: ReturnType<typeof buildAllocationPlan>, id: string) =>
    p.categories.find((c) => c.categoryId === id)!;
  const sumOk = (p: ReturnType<typeof buildAllocationPlan>) => {
    const limits = p.categories.reduce((a, c) => a + c.proposed, 0);
    const goals = p.goals.reduce((a, g) => a + g.proposed, 0);
    expect(
      limits + p.uncategorizedSpecial + goals + p.savings + p.otherCommitments + p.debtTotal,
    ).toBe(p.totalAllocated);
    expect(p.totalAllocated + p.leftover).toBe(p.income);
    expect(p.leftover).toBeGreaterThanOrEqual(0);
  };

  it("#11: kỳ đang chạy không đề xuất thấp hơn số đã chi", () => {
    for (const variant of ["rule_50_30_20", "balanced", "aggressive"] as const) {
      const p = buildAllocationPlan(
        input({
          variant,
          categories: [
            ...CATS.slice(0, 3),
            cat("eat", "flexible", 33_000, 30_000, { spentSoFar: Y(41_500) }),
          ],
        }),
      );
      expect(line(p, "eat").proposed).toBeGreaterThanOrEqual(41_500);
      expect(line(p, "eat").spentSoFar).toBe(41_500);
      expect(line(p, "eat").reason).toContain("đã chi");
      sumOk(p);
    }
  });

  it("#27: chênh dưới một bước so với hạn mức hiện tại ⇒ giữ nguyên (VND)", () => {
    const p = buildAllocationPlan(
      input({
        variant: "balanced",
        currency: "VND",
        income: Y(30_000_000),
        categories: [
          cat("eat", "flexible", 5_350_000, 5_355_000),
          cat("food", "essential", 4_000_000, 4_000_000),
        ],
      }),
    );
    expect(line(p, "eat").proposed).toBe(5_355_000);
    expect(line(p, "eat").unchanged).toBe(true);
    expect(line(p, "eat").deltaVsCurrent).toBe(0);
    expect(line(p, "food").unchanged).toBe(true);
    sumOk(p);
  });

  it("50/30/20: giữ 20 % trước, phần dư của nhu cầu + sở thích vào tiết kiệm", () => {
    const p = buildAllocationPlan(input());
    expect(p.desiredSavings).toBe(60_000);
    expect(line(p, "rent").proposed).toBe(85_000);
    expect(line(p, "eat").proposed).toBe(33_000);
    expect(p.leftover).toBe(0);
    expect(p.achievedSavings).toBe(300_000 - 85_000 - 40_000 - 8_000 - 33_000);
    expect(p.ratios!.needsPct).toBe(44.3);
    expect(p.ratios!.needsPct + p.ratios!.wantsPct + p.ratios!.savingsPct).toBeCloseTo(100, 0);
    expect(p.notes[0]).toContain("Nhu cầu 44,3 %");
    sumOk(p);
  });

  it("50/30/20: thiếu thì cắt sở thích, không bao giờ cắt nhu cầu", () => {
    const p = buildAllocationPlan(input({ income: Y(200_000) }));
    expect(line(p, "rent").proposed).toBe(85_000);
    expect(line(p, "food").proposed).toBe(40_000);
    expect(line(p, "train").proposed).toBe(8_000);
    expect(line(p, "eat").proposed).toBe(200_000 - 40_000 - 133_000);
    expect(p.achievedSavings).toBe(40_000);
    sumOk(p);
    const tight = buildAllocationPlan(input({ income: Y(150_000) }));
    expect(line(tight, "food").proposed).toBe(40_000);
    expect(line(tight, "eat").proposed).toBe(500); // tối thiểu một bước
    expect(tight.feasible).toBe(false);
    expect(tight.notes[0]).toContain("Nhu cầu vượt 50 %");
    sumOk(tight);
  });

  it("khoản đặc biệt: lấy trước từ sở thích, rồi tiết kiệm (cảnh báo), không từ nhu cầu", () => {
    const small = buildAllocationPlan(
      input({
        specialItems: [{ id: "s1", name: "Đám cưới", amount: Y(30_000), categoryId: null }],
      }),
    );
    expect(small.specialItems[0]).toMatchObject({
      amount: 30_000,
      fromWants: 30_000,
      fromSavings: 0,
    });
    expect(small.uncategorizedSpecial).toBe(30_000);
    expect(line(small, "eat").proposed).toBe(33_000);
    sumOk(small);

    const big = buildAllocationPlan(
      input({
        specialItems: [
          { id: "s1", name: "Sửa xe", amount: Y(100_000), categoryId: null },
          { id: "s2", name: "Ăn mừng", amount: Y(20_000), categoryId: "eat" },
        ],
      }),
    );
    for (const id of ["rent", "food", "train"]) {
      expect(line(big, id).proposed).toBe(line(buildAllocationPlan(input()), id).proposed);
    }
    expect(line(big, "eat").special).toBe(20_000);
    expect(line(big, "eat").proposed).toBe(20_000 + 500);
    const fromSavings = big.specialItems.reduce((a, x) => a + x.fromSavings, 0);
    expect(fromSavings).toBeGreaterThan(0);
    expect(big.notes.join(" ")).toContain("từ tiết kiệm");
    sumOk(big);
  });

  const debt = (amount: number, overdue = false) => ({
    id: `debt:l1:2026-12-10`,
    loanId: "l1",
    label: "Vay bạn A",
    counterpartyName: "Bạn A",
    date: "2026-12-10" as LocalDate,
    amount: Y(amount),
    overdue,
  });

  it("trả nợ: tính trước trong xô 20 %, phần còn lại cho tiết kiệm", () => {
    const p = buildAllocationPlan(input({ debtRepayments: [debt(30_000)] }));
    expect(p.debtTotal).toBe(30_000);
    expect(p.desiredSavings).toBe(30_000); // 60.000 − 30.000
    expect(line(p, "eat").proposed).toBe(33_000);
    expect(p.achievedSavings).toBe(300_000 - 133_000 - 33_000 - 30_000);
    expect(p.buckets.find((b) => b.bucket === "savings")!.amount).toBe(p.savings + 30_000);
    expect(p.ratios!.debtPct).toBe(10);
    expect(p.notes.join(" ")).toContain("tính trước trong xô 20 %");
    sumOk(p);
  });

  it("trả nợ vượt 20 %: lấy tiếp từ sở thích, không từ nhu cầu", () => {
    const p = buildAllocationPlan(input({ debtRepayments: [debt(150_000, true)] }));
    for (const id of ["rent", "food", "train"])
      expect(line(p, id).proposed).toBe(line(buildAllocationPlan(input()), id).proposed);
    expect(line(p, "eat").proposed).toBe(300_000 - 133_000 - 150_000);
    expect(p.achievedSavings).toBe(0);
    expect(p.debtRepayments[0]!.overdue).toBe(true);
    expect(p.notes.join(" ")).toContain("vượt xô 20 %");
    sumOk(p);
  });

  it("biến thể khác: trả nợ trừ khỏi thu nhập như khoản cam kết", () => {
    const p = buildAllocationPlan(input({ variant: "balanced", debtRepayments: [debt(20_000)] }));
    expect(p.totalAllocated).toBeLessThanOrEqual(300_000);
    expect(p.notes.join(" ")).toContain("trừ khỏi thu nhập");
    sumOk(p);
  });

  it("các biến thể cũ vẫn chạy, tổng khớp với khoản đặc biệt", () => {
    for (const variant of ["balanced", "aggressive", "target"] as const) {
      const p = buildAllocationPlan(
        input({
          variant,
          desiredSavings: Y(50_000),
          specialItems: [{ id: "s1", name: "Quà", amount: Y(10_000), categoryId: "eat" }],
        }),
      );
      expect(line(p, "eat").special).toBe(10_000);
      sumOk(p);
    }
  });
});

describe("narrative", () => {
  it("rules narrative only uses numbers from the computation", () => {
    const a = assess();
    const plans = [buildAllocationPlan(planInput())];
    const n = rulesNarrative(a, plans, "JPY");
    expect(n.highlights).toHaveLength(3);
    expect(n.recommendations.length).toBeGreaterThan(0);
    expect(n.recommendations.every((r) => r.refId !== null)).toBe(true);
    expect(n.title).toContain("25/11–24/12");
  });
  it("number guard", () => {
    expect(numberTokens("Chi ¥36.000, tăng 18,5 % trong 3 kỳ.")).toEqual(["36000", "185", "3"]);
    const allowed = new Set(["36000"]);
    expect(usesOnlyKnownNumbers("Ăn ngoài ¥36.000 trong 6 kỳ", allowed)).toBe(true);
    expect(usesOnlyKnownNumbers("Nên tiết kiệm ¥50.000", allowed)).toBe(false);
  });
  it("Yen brand is just a number", () => {
    const v: Yen = Y(1);
    expect(v).toBe(1);
  });
});
