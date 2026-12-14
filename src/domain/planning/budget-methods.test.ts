import { describe, expect, it } from "vitest";
import { makeRange, type DateRange } from "../dates";
import { yen } from "../money";
import { applyPlanToState, combineBudgetPreviews } from "./budget-combine";
import {
  budgetPeriodsUntil,
  computeUnassigned,
  DEFAULT_RATIOS,
  previewEnvelope,
  previewFiftyThirtyTwenty,
  previewPayYourselfFirst,
  previewSinkingFunds,
  previewZeroBased,
  resolveIncomeBase,
  targetKey,
  validateRatios,
  type MethodPreview,
  type PlanningBudgetState,
} from "./budget-methods";
import { PlanningInputError } from "./issues";
import { KAKEIBO_QUESTIONS, kakeiboSummary, previewKakeibo, validateKakeiboNote } from "./kakeibo";

const period = makeRange("2026-11-25", "2026-12-25");

/** Thu nhập 250.000; danh mục 60k+30k+25k+10k = 125k; quỹ đã giữ trong kỳ 10k → chưa phân bổ 115k. */
function baseState(overrides: Partial<PlanningBudgetState> = {}): PlanningBudgetState {
  return {
    period,
    periodStatus: "open",
    income: { amount: yen(250000), source: "actual" },
    categories: [
      { categoryId: "rent", base: yen(60000), spent: yen(60000), remaining: yen(0) },
      { categoryId: "eat", base: yen(30000), spent: yen(36000), remaining: yen(0) },
      { categoryId: "grocery", base: yen(25000), spent: yen(12000), remaining: yen(13000) },
      { categoryId: "train", base: yen(10000), spent: yen(4000), remaining: yen(6000) },
    ],
    goals: [
      {
        goalId: "travel",
        heldThisPeriod: yen(10000),
        totalHeld: yen(20000),
        target: yen(60000),
        dueDate: "2027-03-24",
      },
      { goalId: "emergency", heldThisPeriod: yen(0), totalHeld: yen(15000), target: yen(30000) },
    ],
    ...overrides,
  };
}

describe("resolveIncomeBase (D13.2)", () => {
  it("uses actual when matched, planned otherwise, and labels the source", () => {
    expect(resolveIncomeBase([])).toEqual({ amount: 0, source: "none" });
    expect(
      resolveIncomeBase([{ id: "a", plannedAmount: yen(250000), actualAmount: null }]),
    ).toEqual({ amount: 250000, source: "planned" });
    expect(
      resolveIncomeBase([{ id: "a", plannedAmount: yen(250000), actualAmount: yen(248500) }]),
    ).toEqual({ amount: 248500, source: "actual" });
    expect(
      resolveIncomeBase([
        { id: "a", plannedAmount: yen(250000), actualAmount: yen(248500) },
        { id: "b", plannedAmount: yen(30000), actualAmount: null },
      ]),
    ).toEqual({ amount: 278500, source: "mixed" });
  });
});

describe("zero-based", () => {
  it("unassigned = income + other − Σ base − Σ held this period", () => {
    expect(computeUnassigned(baseState())).toMatchObject({
      amount: 115000,
      allocatedToCategories: 125000,
      heldForGoals: 10000,
      otherUnassigned: 0,
    });
    expect(computeUnassigned(baseState({ otherUnassigned: yen(5000) })).amount).toBe(120000);
  });

  it("proposes putting the remainder into a chosen target", () => {
    const p = previewZeroBased(baseState(), {
      remainderTo: { kind: "category", categoryId: "grocery" },
    });
    expect(p.proposals).toEqual([
      {
        method: "zero_based",
        target: { kind: "category", categoryId: "grocery" },
        amount: 140000,
        source: "unassigned",
      },
    ]);
    const plan = combineBudgetPreviews(baseState(), [p]);
    expect(plan.unassignedAfter).toBe(0);
  });

  it("negative unassigned reports a shortfall and proposes nothing", () => {
    const p = previewZeroBased(baseState({ income: { amount: yen(100000), source: "actual" } }), {
      remainderTo: { kind: "goal", goalId: "travel" },
    });
    expect(p.details.unassigned.amount).toBe(-35000);
    expect(p.proposals).toEqual([]);
    expect(p.issues[0]).toMatchObject({ code: "over_allocated" });
    expect(p.issues[0]!.message).toContain("¥35.000");
  });

  it("formats the shortfall in the book currency (VND, #3)", () => {
    const p = previewZeroBased(
      { ...baseState({ income: { amount: yen(100000), source: "actual" } }), currency: "VND" },
      {},
    );
    expect(p.issues[0]!.message).toContain("35.000\u00a0₫");
    expect(p.issues[0]!.message).not.toContain("¥");
  });

  it("flags missing income", () => {
    const p = previewZeroBased(baseState({ income: { amount: yen(0), source: "none" } }));
    expect(p.issues.map((i) => i.code)).toContain("missing_income");
  });
});

describe("envelope", () => {
  it("keeps or sets base limits, with diff and remaining after", () => {
    const p = previewEnvelope(baseState(), {
      envelopes: [
        { categoryId: "eat", limit: yen(35000) },
        { categoryId: "rent", limit: null },
        { categoryId: "new", limit: yen(5000) },
      ],
    });
    expect(p.details.rows).toEqual([
      {
        categoryId: "eat",
        before: 30000,
        after: 35000,
        diff: 5000,
        spent: 36000,
        remainingAfter: 5000,
      },
      { categoryId: "rent", before: 60000, after: 60000, diff: 0, spent: 60000, remainingAfter: 0 },
      { categoryId: "new", before: 0, after: 5000, diff: 5000, spent: 0, remainingAfter: null },
    ]);
    expect(p.proposals.map((x) => [targetKey(x.target), x.amount, x.source])).toEqual([
      ["category:eat", 35000, "unassigned"],
      ["category:rent", 60000, "current"],
      ["category:new", 5000, "unassigned"],
    ]);
  });

  it("one base limit per category: duplicates reported and ignored", () => {
    const p = previewEnvelope(baseState(), {
      envelopes: [
        { categoryId: "eat", limit: yen(35000) },
        { categoryId: "eat", limit: yen(1) },
      ],
    });
    expect(p.proposals).toHaveLength(1);
    expect(p.issues.map((i) => i.code)).toEqual(["duplicate_category"]);
  });

  it("rejects negative limits", () => {
    expect(() =>
      previewEnvelope(baseState(), { envelopes: [{ categoryId: "eat", limit: yen(-1) }] }),
    ).toThrow(PlanningInputError);
  });
});

describe("pay yourself first", () => {
  it("allocates in priority order until the income pool runs out", () => {
    const state = baseState({ income: { amount: yen(30000), source: "actual" } });
    const p = previewPayYourselfFirst(state, {
      funds: [
        { goalId: "emergency", amount: yen(20000) },
        { goalId: "travel", amount: yen(15000) },
      ],
    });
    // Pool = income 30.000 (both goals listed, nothing excluded).
    expect(p.details.pool).toBe(30000);
    expect(p.details.rows).toEqual([
      {
        goalId: "emergency",
        requested: 20000,
        alreadyHeld: 0,
        allocated: 20000,
        delta: 20000,
        shortfall: 0,
      },
      {
        goalId: "travel",
        requested: 15000,
        alreadyHeld: 10000,
        allocated: 10000,
        delta: 0,
        shortfall: 5000,
      },
    ]);
    expect(p.details.poolRemaining).toBe(0);
    expect(p.issues.map((i) => [i.code, i.path])).toEqual([["insufficient_source", "goal:travel"]]);
  });

  it("never proposes releasing money already held", () => {
    const p = previewPayYourselfFirst(baseState(), {
      funds: [{ goalId: "travel", amount: yen(5000) }],
    });
    expect(p.details.rows[0]).toMatchObject({ allocated: 10000, delta: 0, shortfall: 0 });
  });

  it("unassigned basis uses unassigned + already held of listed goals", () => {
    const p = previewPayYourselfFirst(baseState(), {
      basis: "unassigned",
      funds: [
        { goalId: "travel", amount: yen(100000) },
        { goalId: "emergency", amount: yen(50000) },
      ],
    });
    expect(p.details.pool).toBe(125000); // 115.000 + 10.000
    expect(p.details.rows.map((r) => [r.allocated, r.shortfall])).toEqual([
      [100000, 0],
      [25000, 25000],
    ]);
    const plan = combineBudgetPreviews(baseState(), [p]);
    expect(plan.unassignedAfter).toBe(0);
    expect(plan.canApply).toBe(true);
  });

  it("duplicates are reported and ignored", () => {
    const p = previewPayYourselfFirst(baseState(), {
      funds: [
        { goalId: "travel", amount: yen(1000) },
        { goalId: "travel", amount: yen(2000) },
      ],
    });
    expect(p.proposals).toHaveLength(1);
    expect(p.issues.map((i) => i.code)).toContain("duplicate_goal");
  });
});

describe("sinking funds", () => {
  const periods3: DateRange[] = [
    makeRange("2026-11-25", "2026-12-25"),
    makeRange("2026-12-25", "2027-01-25"),
    makeRange("2027-01-25", "2027-02-25"),
  ];

  it("¥10.001 over 3 periods → 3.333, 3.333, 3.335 (remainder in the last period)", () => {
    const state = baseState({
      goals: [
        {
          goalId: "g",
          heldThisPeriod: yen(0),
          totalHeld: yen(0),
          target: yen(10001),
          dueDate: "2027-02-01",
        },
      ],
    });
    const p = previewSinkingFunds(state, { funds: [{ goalId: "g", periods: periods3 }] });
    const f = p.details.funds[0]!;
    expect(f.status).toBe("ok");
    expect(f.schedule.map((s) => s.amount)).toEqual([3333, 3333, 3335]);
    expect(f.schedule.reduce((s, x) => s + x.amount, 0)).toBe(10001);
    expect(p.proposals[0]).toMatchObject({ target: { kind: "goal", goalId: "g" }, amount: 3333 });
  });

  it("need is computed from the start of the period; already held this period is kept", () => {
    // travel: target 60.000, total 20.000 of which 10.000 this period → need 50.000 over 4 periods.
    const periods = budgetPeriodsUntil(period, "2027-03-24", "payPeriod", { payDay: 25 });
    expect(periods.map((p) => p.start)).toEqual([
      "2026-11-25",
      "2026-12-25",
      "2027-01-25",
      "2027-02-25",
    ]);
    const p = previewSinkingFunds(baseState(), { funds: [{ goalId: "travel", periods }] });
    expect(p.details.funds[0]!.remainingNeed).toBe(50000);
    expect(p.details.funds[0]!.schedule.map((s) => s.amount)).toEqual([12500, 12500, 12500, 12500]);
    expect(p.proposals[0]!.amount).toBe(12500);
  });

  it("statuses: reached, needs_due_date, overdue, needs_target", () => {
    const state = baseState({
      goals: [
        {
          goalId: "done",
          heldThisPeriod: yen(0),
          totalHeld: yen(500),
          target: yen(500),
          dueDate: "2027-01-01",
        },
        { goalId: "nodue", heldThisPeriod: yen(0), totalHeld: yen(0), target: yen(500) },
        {
          goalId: "late",
          heldThisPeriod: yen(100),
          totalHeld: yen(100),
          target: yen(500),
          dueDate: "2026-10-01",
        },
        { goalId: "notarget", heldThisPeriod: yen(0), totalHeld: yen(0) },
      ],
    });
    const p = previewSinkingFunds(state, {
      funds: [
        { goalId: "done", periods: periods3 },
        { goalId: "nodue", periods: periods3 },
        {
          goalId: "late",
          periods: budgetPeriodsUntil(period, "2026-10-01", "payPeriod", { payDay: 25 }),
        },
        { goalId: "notarget", periods: periods3 },
      ],
    });
    expect(p.details.funds.map((f) => f.status)).toEqual([
      "reached",
      "needs_due_date",
      "overdue",
      "needs_target",
    ]);
    expect(p.details.funds[2]!.shortfall).toBe(400);
    expect(p.proposals).toEqual([]);
    expect(p.issues.map((i) => i.code)).toEqual(["needs_due_date", "goal_overdue"]);
  });

  it("budgetPeriodsUntil handles calendar months and due dates inside the current period", () => {
    const month = makeRange("2026-12-01", "2027-01-01");
    expect(budgetPeriodsUntil(month, "2026-12-31", "month", { payDay: 25 })).toEqual([month]);
    expect(budgetPeriodsUntil(month, "2027-02-28", "month", { payDay: 25 })).toHaveLength(3);
  });

  it("W2-5: budgetPeriodsUntil follows a supplied next-period resolver (stored + transition)", () => {
    const stored = [
      makeRange("2026-11-25", "2026-12-25"),
      makeRange("2026-12-25", "2027-01-25"),
      makeRange("2027-01-25", "2027-02-10"),
    ];
    const next = (p: DateRange) =>
      stored.find((x) => x.start === p.endExclusive) ??
      makeRange(
        p.endExclusive,
        `2027-${String(Number(p.endExclusive.slice(5, 7)) + 1).padStart(2, "0")}-10` as never,
      );
    const list = budgetPeriodsUntil(stored[0]!, "2027-03-24", next);
    expect(list.map((r) => r.start)).toEqual([
      "2026-11-25",
      "2026-12-25",
      "2027-01-25",
      "2027-02-10",
      "2027-03-10",
    ]);
    expect(() =>
      budgetPeriodsUntil(stored[0]!, "2027-03-24", () => makeRange("2030-01-01", "2030-02-01")),
    ).toThrow(PlanningInputError);
  });

  it("unknown goal is a programming error", () => {
    expect(() =>
      previewSinkingFunds(baseState(), { funds: [{ goalId: "nope", periods: periods3 }] }),
    ).toThrow(PlanningInputError);
  });
});

describe("50/30/20", () => {
  it("validates ratios: integers, sum 100", () => {
    expect(validateRatios(DEFAULT_RATIOS)).toEqual([]);
    expect(validateRatios({ needs: 50, wants: 30, savings: 10 })[0]).toMatchObject({
      code: "ratio_sum",
      message: "Tổng tỷ lệ phải bằng 100%. Hiện là 90%.",
    });
    expect(validateRatios({ needs: 50.5, wants: 29.5, savings: 20 })[0]!.code).toBe(
      "ratio_invalid",
    );
    expect(validateRatios({ needs: -10, wants: 90, savings: 20 })[0]!.code).toBe("ratio_invalid");
  });

  it("splits income with integer math, remainder to the last group", () => {
    const state = baseState({ income: { amount: yen(100001), source: "actual" } });
    const p = previewFiftyThirtyTwenty(state, { ratios: DEFAULT_RATIOS, assignments: [] });
    expect(p.details.groups.map((g) => [g.group, g.label, g.amount])).toEqual([
      ["needs", "Nhu cầu thiết yếu", 50000],
      ["wants", "Sở thích", 30000],
      ["savings", "Tiết kiệm / trả nợ", 20001],
    ]);
    expect(p.details.provisional).toBe(false);
    expect(p.proposals).toEqual([]);
  });

  it("custom ratios, group gaps and provisional label for planned income", () => {
    const state = baseState({ income: { amount: yen(250000), source: "planned" } });
    const p = previewFiftyThirtyTwenty(state, {
      ratios: { needs: 60, wants: 20, savings: 20 },
      assignments: [
        { target: { kind: "category", categoryId: "rent" }, group: "needs" },
        { target: { kind: "category", categoryId: "grocery" }, group: "needs" },
        { target: { kind: "category", categoryId: "eat" }, group: "wants" },
        { target: { kind: "goal", goalId: "travel" }, group: "savings" },
      ],
    });
    expect(p.details.provisional).toBe(true);
    expect(p.details.groups.map((g) => [g.amount, g.currentAllocated, g.gap])).toEqual([
      [150000, 85000, 65000],
      [50000, 30000, 20000],
      [50000, 10000, 40000],
    ]);
  });

  it("distributes proportionally or evenly within a group", () => {
    const assignments = [
      { target: { kind: "category" as const, categoryId: "rent" }, group: "needs" as const },
      { target: { kind: "category" as const, categoryId: "grocery" }, group: "needs" as const },
      { target: { kind: "goal" as const, goalId: "emergency" }, group: "savings" as const },
    ];
    const prop = previewFiftyThirtyTwenty(baseState(), {
      ratios: DEFAULT_RATIOS,
      assignments,
      distribute: "proportional",
    });
    // needs 125.000 split 60:25 → 88.235 / 36.765; emergency currently 0 → even → 50.000.
    expect(prop.proposals.map((x) => [targetKey(x.target), x.amount])).toEqual([
      ["category:rent", 88235],
      ["category:grocery", 36765],
      ["goal:emergency", 50000],
    ]);
    const even = previewFiftyThirtyTwenty(baseState(), {
      ratios: DEFAULT_RATIOS,
      assignments,
      distribute: "even",
    });
    expect(even.proposals.slice(0, 2).map((x) => x.amount)).toEqual([62500, 62500]);
  });

  it("invalid ratios produce no proposals; duplicate assignment reported", () => {
    const bad = previewFiftyThirtyTwenty(baseState(), {
      ratios: { needs: 50, wants: 50, savings: 50 },
      assignments: [],
    });
    expect(bad.proposals).toEqual([]);
    expect(bad.details.ratioSum).toBe(150);
    const dup = previewFiftyThirtyTwenty(baseState(), {
      ratios: DEFAULT_RATIOS,
      assignments: [
        { target: { kind: "category", categoryId: "rent" }, group: "needs" },
        { target: { kind: "category", categoryId: "rent" }, group: "wants" },
      ],
    });
    expect(dup.issues.map((i) => i.code)).toEqual(["duplicate_assignment"]);
  });
});

describe("kakeibo", () => {
  it("has four reflection questions in order", () => {
    expect(KAKEIBO_QUESTIONS.map((q) => q.prompt)).toEqual([
      "Tôi có bao nhiêu tiền trong kỳ?",
      "Tôi muốn để dành bao nhiêu?",
      "Tôi đã dùng tiền vào đâu?",
      "Tôi muốn thay đổi điều gì ở kỳ sau?",
    ]);
    expect(Object.isFrozen(KAKEIBO_QUESTIONS)).toBe(true);
  });

  it("validates and normalizes notes", () => {
    const ok = validateKakeiboNote({
      periodId: " p1 ",
      answers: { available: "  ¥250.000 ", save: "", spent_on: "Ăn ngoài" },
      closingNote: "  ",
      status: "final",
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        periodId: "p1",
        answers: { available: "¥250.000", spent_on: "Ăn ngoài" },
        closingNote: "",
        status: "final",
      },
    });
    expect(
      validateKakeiboNote({ periodId: "p1", answers: {}, closingNote: "", status: "draft" }).ok,
    ).toBe(true);
  });

  it("rejects empty final notes, unknown questions, overlong text, bad status", () => {
    const codes = (n: Parameters<typeof validateKakeiboNote>[0]) => {
      const r = validateKakeiboNote(n);
      return r.ok ? [] : r.issues.map((i) => i.code);
    };
    expect(codes({ periodId: "p", answers: {}, closingNote: "", status: "final" })).toEqual([
      "empty_final",
    ]);
    expect(
      codes({
        periodId: "",
        answers: { nope: "x" } as never,
        closingNote: "x".repeat(5001),
        status: "done" as never,
      }),
    ).toEqual(["missing_period", "invalid_status", "unknown_question", "note_too_long"]);
    expect(
      codes({
        periodId: "p",
        answers: { save: "x".repeat(2001) },
        closingNote: "",
        status: "draft",
      }),
    ).toEqual(["answer_too_long"]);
  });

  it("summary and preview create no allocation", () => {
    expect(kakeiboSummary({ income: yen(250000), spent: yen(180000), saved: yen(30000) })).toEqual({
      income: 250000,
      spent: 180000,
      saved: 30000,
      leftover: 40000,
    });
    const p = previewKakeibo(baseState(), { spent: yen(112000) });
    expect(p.proposals).toEqual([]);
    expect(p.details.summary).toEqual({
      income: 250000,
      spent: 112000,
      saved: 10000,
      leftover: 128000,
    });
    expect(combineBudgetPreviews(baseState(), [p]).changedCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Gộp nhiều phương pháp
// ---------------------------------------------------------------------------

function conservation(state: PlanningBudgetState, unassigned: number) {
  const cats = state.categories.reduce((s, c) => s + c.base, 0);
  const held = state.goals.reduce((s, g) => s + g.heldThisPeriod, 0);
  return cats + held + unassigned;
}

describe("combineBudgetPreviews", () => {
  it("one row per target: PYF + sinking fund + 50/30/20 on the same goal hold it once", () => {
    const state = baseState();
    const pyf = previewPayYourselfFirst(state, {
      funds: [{ goalId: "travel", amount: yen(12500) }],
    });
    const sinking = previewSinkingFunds(state, {
      funds: [
        {
          goalId: "travel",
          periods: budgetPeriodsUntil(period, "2027-03-24", "payPeriod", { payDay: 25 }),
        },
      ],
    });
    const plan = combineBudgetPreviews(state, [pyf, sinking]);
    const travel = plan.rows.filter((r) => r.key === "goal:travel");
    expect(travel).toHaveLength(1);
    expect(travel[0]).toMatchObject({
      status: "agreed",
      before: 10000,
      after: 12500,
      delta: 2500,
      kind: "goal_hold",
    });
    expect(travel[0]!.contributors.map((c) => c.method)).toEqual([
      "pay_yourself_first",
      "sinking_fund",
    ]);
    // 2.500 leaves unassigned once, not twice.
    expect(plan.unassignedAfter).toBe(115000 - 2500);
    expect(plan.operations).toEqual([{ kind: "goal_hold", goalId: "travel", amount: 2500 }]);
  });

  it("different values for the same target are a conflict until resolved", () => {
    const state = baseState();
    const pyf = previewPayYourselfFirst(state, {
      funds: [{ goalId: "travel", amount: yen(20000) }],
    });
    const fifty = previewFiftyThirtyTwenty(state, {
      ratios: DEFAULT_RATIOS,
      assignments: [{ target: { kind: "goal", goalId: "travel" }, group: "savings" }],
      distribute: "even",
    });
    const conflicted = combineBudgetPreviews(state, [pyf, fifty]);
    expect(conflicted.rows[0]).toMatchObject({ status: "conflict", after: 10000, delta: 0 });
    expect(conflicted.canApply).toBe(false);
    expect(conflicted.operations).toEqual([]);
    expect(conflicted.issues.map((i) => i.code)).toContain("conflict");

    const byMethod = combineBudgetPreviews(state, [pyf, fifty], {
      "goal:travel": { method: "pay_yourself_first" },
    });
    expect(byMethod.rows[0]).toMatchObject({ status: "resolved", after: 20000, delta: 10000 });
    expect(byMethod.canApply).toBe(true);
    expect(byMethod.unassignedAfter).toBe(105000);

    const byAmount = combineBudgetPreviews(state, [pyf, fifty], {
      "goal:travel": { amount: yen(15000) },
    });
    expect(byAmount.rows[0]!.after).toBe(15000);

    const invalid = combineBudgetPreviews(state, [pyf, fifty], {
      "goal:travel": { method: "envelope" },
    });
    expect(invalid.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["invalid_resolution", "conflict"]),
    );
  });

  it("two methods agreeing on a category limit share one value", () => {
    const state = baseState();
    const env = previewEnvelope(state, { envelopes: [{ categoryId: "eat", limit: yen(36000) }] });
    const env2: MethodPreview = {
      ...previewEnvelope(state, { envelopes: [{ categoryId: "eat", limit: yen(36000) }] }),
      method: "zero_based",
    };
    env2.proposals = env2.proposals.map((p) => ({ ...p, method: "zero_based" }));
    const plan = combineBudgetPreviews(state, [env, env2]);
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]).toMatchObject({ status: "agreed", delta: 6000 });
    expect(plan.operations).toEqual([
      { kind: "set_base_limit", categoryId: "eat", from: 30000, to: 36000 },
    ]);
  });

  it("blocks over-source plans with the missing amount", () => {
    const plan = combineBudgetPreviews(baseState(), [
      previewEnvelope(baseState(), { envelopes: [{ categoryId: "eat", limit: yen(200000) }] }),
    ]);
    expect(plan.unassignedAfter).toBe(-55000);
    expect(plan.canApply).toBe(false);
    expect(plan.issues.find((i) => i.code === "over_source")?.message).toBe(
      "Nguồn thiếu ¥55.000. Giảm số phân bổ hoặc xem lại nguồn thu.",
    );
  });

  it("negative unassigned does not block a plan that only lowers allocations", () => {
    const poor = baseState({ income: { amount: yen(0), source: "none" } });
    const lower = combineBudgetPreviews(poor, [
      previewEnvelope(poor, { envelopes: [{ categoryId: "eat", limit: yen(20000) }] }),
    ]);
    expect(lower.unassignedAfter).toBe(-125000);
    expect(lower.issues.map((i) => i.code)).not.toContain("over_source");
    expect(lower.canApply).toBe(true);
    const raise = combineBudgetPreviews(poor, [
      previewEnvelope(poor, { envelopes: [{ categoryId: "eat", limit: yen(30001) }] }),
    ]);
    expect(raise.canApply).toBe(false);
  });

  it("closed periods cannot change base limits but may hold goals; not-created periods flag creation", () => {
    const closed = baseState({ periodStatus: "closed" });
    const env = previewEnvelope(closed, { envelopes: [{ categoryId: "eat", limit: yen(31000) }] });
    expect(combineBudgetPreviews(closed, [env]).issues.map((i) => i.code)).toContain(
      "period_closed",
    );
    const keep = previewEnvelope(closed, { envelopes: [{ categoryId: "eat", limit: null }] });
    expect(combineBudgetPreviews(closed, [keep]).canApply).toBe(true);
    const pyf = previewPayYourselfFirst(closed, {
      funds: [{ goalId: "emergency", amount: yen(1000) }],
    });
    expect(combineBudgetPreviews(closed, [pyf]).canApply).toBe(true);

    const fresh = baseState({ periodStatus: "not_created" });
    expect(combineBudgetPreviews(fresh, []).requiresPeriodCreation).toBe(true);
  });

  it("method issues are forwarded but do not block", () => {
    const state = baseState({ income: { amount: yen(5000), source: "actual" } });
    const pyf = previewPayYourselfFirst(state, {
      funds: [{ goalId: "emergency", amount: yen(10000) }],
    });
    const plan = combineBudgetPreviews(state, [pyf]);
    expect(plan.issues.map((i) => i.code)).toContain("method_issue");
  });

  it("invariant: conservation holds and every yen leaves unassigned once (all methods combined)", () => {
    const state = baseState();
    const total = conservation(state, computeUnassigned(state).amount);
    expect(total).toBe(250000);
    const previews = [
      previewPayYourselfFirst(state, {
        basis: "unassigned",
        funds: [
          { goalId: "emergency", amount: yen(15000) },
          { goalId: "travel", amount: yen(12500) },
        ],
      }),
      previewSinkingFunds(state, {
        funds: [
          {
            goalId: "travel",
            periods: budgetPeriodsUntil(period, "2027-03-24", "payPeriod", { payDay: 25 }),
          },
        ],
      }),
      previewEnvelope(state, {
        envelopes: [
          { categoryId: "eat", limit: yen(36000) },
          { categoryId: "grocery", limit: null },
        ],
      }),
      previewFiftyThirtyTwenty(state, {
        ratios: DEFAULT_RATIOS,
        assignments: [{ target: { kind: "category", categoryId: "train" }, group: "wants" }],
      }),
      previewKakeibo(state, { spent: yen(112000) }),
    ];
    const zero = previewZeroBased(applyPlanToState(state, combineBudgetPreviews(state, previews)), {
      remainderTo: { kind: "category", categoryId: "grocery" },
    });
    const plan = combineBudgetPreviews(state, [...previews, zero], {
      "category:grocery": { method: "zero_based" },
    });
    expect(plan.canApply).toBe(true);
    // Each target exactly once.
    const keys = plan.rows.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Unassigned decreases exactly by Σ delta.
    const sumDelta = plan.rows.reduce((s, r) => s + r.delta, 0);
    expect(plan.unassignedBefore - plan.unassignedAfter).toBe(sumDelta);
    // Conservation after applying.
    const after = applyPlanToState(state, plan);
    expect(conservation(after, plan.unassignedAfter)).toBe(total);
    expect(computeUnassigned(after).amount).toBe(plan.unassignedAfter);
    expect(plan.unassignedAfter).toBe(0);
    // Goal held this period counted once: Σ goal_hold after = state held + Σ goal deltas.
    const goalRows = plan.rows.filter((r) => r.kind === "goal_hold");
    expect(after.goals.reduce((s, g) => s + g.heldThisPeriod, 0)).toBe(
      10000 + goalRows.reduce((s, r) => s + r.delta, 0),
    );
  });

  it("invariant holds for many random proposal mixes", () => {
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const state = baseState();
    const total = conservation(state, computeUnassigned(state).amount);
    for (let iter = 0; iter < 200; iter++) {
      const previews: MethodPreview[] = [
        previewPayYourselfFirst(state, {
          basis: rand(2) ? "income" : "unassigned",
          funds: [
            { goalId: "travel", amount: yen(rand(50) * 1000) },
            { goalId: "emergency", amount: yen(rand(50) * 1000) },
          ],
        }),
        previewEnvelope(state, {
          envelopes: [{ categoryId: "eat", limit: rand(2) ? yen(rand(80) * 1000) : null }],
        }),
        previewFiftyThirtyTwenty(state, {
          ratios: DEFAULT_RATIOS,
          assignments: [
            { target: { kind: "goal", goalId: "travel" }, group: "savings" },
            { target: { kind: "category", categoryId: "eat" }, group: "wants" },
          ],
          distribute: rand(2) ? "even" : "none",
        }),
      ];
      const resolutions = { "goal:travel": { method: "pay_yourself_first" as const } };
      const plan = combineBudgetPreviews(state, previews, resolutions);
      const keys = plan.rows.map((r) => r.key);
      expect(new Set(keys).size).toBe(keys.length);
      const after = applyPlanToState(state, plan);
      expect(conservation(after, plan.unassignedAfter)).toBe(total);
      expect(plan.unassignedBefore - plan.unassignedAfter).toBe(
        plan.rows.reduce((s, r) => s + r.delta, 0),
      );
      if (plan.canApply) {
        expect(plan.unassignedAfter >= 0 || plan.unassignedAfter >= plan.unassignedBefore).toBe(
          true,
        );
        expect(plan.rows.every((r) => r.status !== "conflict")).toBe(true);
      }
    }
  });

  it("does not mutate state or previews", () => {
    const state = baseState();
    const previews = [
      previewPayYourselfFirst(state, { funds: [{ goalId: "travel", amount: yen(20000) }] }),
    ];
    const snapState = structuredClone(state);
    const snapPrev = structuredClone(previews);
    const plan = combineBudgetPreviews(state, previews);
    applyPlanToState(state, plan);
    expect(state).toEqual(snapState);
    expect(previews).toEqual(snapPrev);
  });
});
