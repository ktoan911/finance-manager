import { describe, expect, it } from "vitest";
import { yen } from "../money";
import { applyPlanToState, computeUnassigned } from "../planning";
import { computeBudgetPeriod, type BudgetMovement } from "./compute";
import { goalNetForPeriod } from "./goals";
import { runBudgetTemplate, templateState, type TemplateMethodConfig } from "./template";

const period = { id: "A", start: "2026-11-25", endExclusive: "2026-12-25" } as const;
const range = { start: period.start, endExclusive: period.endExclusive };
const cat = (id: string, sortOrder: number) => ({
  id,
  name: id,
  archived: false,
  sortOrder,
  rolloverPolicy: "carry" as const,
  rolloverGoalId: null,
});
const mv = (
  m: Partial<BudgetMovement> & Pick<BudgetMovement, "id" | "kind" | "amount">,
): BudgetMovement => ({
  fromPeriodId: null,
  fromCategoryId: null,
  toPeriodId: null,
  toCategoryId: null,
  toGoalId: null,
  fromGoalId: null,
  reason: "",
  reversesMovementId: null,
  createdAt: 0,
  ...m,
});

function setup(movements: BudgetMovement[]) {
  const computation = computeBudgetPeriod(period, {
    categories: [cat("rent", 0), cat("dining", 1)],
    allocations: [
      { categoryId: "rent", amount: yen(60_000) },
      { categoryId: "dining", amount: yen(30_000) },
    ],
    movements,
    spending: new Map([["dining", yen(10_000)]]),
  });
  const net = goalNetForPeriod("A", movements);
  return templateState({
    period: range,
    periodStatus: "open",
    income: { amount: yen(250_000), source: "actual" },
    computation,
    goals: [
      {
        goalId: "travel",
        targetAmount: yen(60_000),
        targetDate: "2027-02-01",
        totalHeld: yen(20_000),
        netThisPeriod: net.get("travel") ?? yen(0),
      },
      {
        goalId: "emergency",
        targetAmount: yen(30_000),
        targetDate: null,
        totalHeld: yen(0),
        netThisPeriod: net.get("emergency") ?? yen(0),
      },
    ],
  });
}

describe("templateState: unassigned = income + U − Σ base", () => {
  it("no movements", () => {
    expect(computeUnassigned(setup([])).amount).toBe(250_000 - 90_000);
  });

  it("hold from Unassigned lowers unassigned; hold from a category does not", () => {
    const fromUnassigned = mv({
      id: "h",
      kind: "goal_hold",
      amount: yen(10_000),
      fromPeriodId: "A",
      toGoalId: "travel",
    });
    const fromCategory = mv({
      id: "h2",
      kind: "goal_hold",
      amount: yen(5_000),
      fromPeriodId: "A",
      fromCategoryId: "dining",
      toGoalId: "travel",
    });
    const s1 = setup([fromUnassigned]);
    expect(s1.goals[0]!.heldThisPeriod).toBe(10_000);
    expect(computeUnassigned(s1).amount).toBe(150_000);
    const s2 = setup([fromUnassigned, fromCategory]);
    expect(s2.goals[0]!.heldThisPeriod).toBe(15_000);
    expect(computeUnassigned(s2).amount).toBe(150_000);
  });

  it("release into the period returns money to unassigned; net negative is clamped to 0", () => {
    const rel = mv({
      id: "r",
      kind: "goal_release",
      amount: yen(4_000),
      fromGoalId: "travel",
      toPeriodId: "A",
    });
    const s = setup([rel]);
    expect(s.goals[0]!.heldThisPeriod).toBe(0);
    expect(computeUnassigned(s).amount).toBe(164_000);
  });
});

describe("runBudgetTemplate", () => {
  const configs = new Map<string, TemplateMethodConfig>([
    [
      "pay_yourself_first",
      {
        method: "pay_yourself_first",
        params: { basis: "unassigned", funds: [{ goalId: "travel", amount: yen(20_000) }] },
      },
    ],
    ["sinking_fund", { method: "sinking_fund", params: { goalIds: ["travel"] } }],
    [
      "envelope",
      { method: "envelope", params: { envelopes: [{ categoryId: "dining", limit: yen(35_000) }] } },
    ],
  ]) as Map<never, TemplateMethodConfig>;
  const goalPeriods = new Map([
    [
      "travel",
      [
        range,
        { start: "2026-12-25", endExclusive: "2027-01-25" },
        { start: "2027-01-25", endExclusive: "2027-02-25" },
      ],
    ],
  ]) as Map<string, { start: never; endExclusive: never }[]>;

  it("combines methods; a goal targeted by two methods is held once (conflict until resolved)", () => {
    const state = setup([]);
    const run = runBudgetTemplate({
      state,
      methods: ["pay_yourself_first", "sinking_fund", "envelope"],
      configs,
      goalPeriods,
    });
    const travel = run.plan.rows.filter((r) => r.key === "goal:travel");
    expect(travel).toHaveLength(1);
    // PYF 20.000 vs sinking (60.000 − 20.000) / 3 = 13.333 → conflict.
    expect(travel[0]!.status).toBe("conflict");
    expect(run.plan.canApply).toBe(false);

    const resolved = runBudgetTemplate({
      state,
      methods: ["pay_yourself_first", "sinking_fund", "envelope"],
      configs,
      goalPeriods,
      resolutions: { "goal:travel": { method: "sinking_fund" } },
    });
    expect(resolved.plan.canApply).toBe(true);
    expect(resolved.plan.rows.find((r) => r.key === "goal:travel")!.after).toBe(13_333);
    // Bảo toàn: Σ base + Σ giữ trong kỳ + chưa phân bổ không đổi.
    const after = applyPlanToState(state, resolved.plan);
    const total = (st: typeof state, u: number) =>
      st.categories.reduce((x, c) => x + c.base, 0) +
      st.goals.reduce((x, g) => x + g.heldThisPeriod, 0) +
      u;
    expect(total(after, resolved.plan.unassignedAfter)).toBe(
      total(state, resolved.plan.unassignedBefore),
    );
    expect(resolved.plan.unassignedAfter).toBe(160_000 - 13_333 - 5_000);
  });

  it("methods without saved config use defaults; kakeibo never allocates", () => {
    const run = runBudgetTemplate({
      state: setup([]),
      methods: ["envelope", "zero_based", "kakeibo", "fifty_thirty_twenty"],
      configs: new Map(),
      goalPeriods,
    });
    expect(run.previews.map((p) => p.method)).toEqual([
      "envelope",
      "zero_based",
      "kakeibo",
      "fifty_thirty_twenty",
    ]);
    expect(run.plan.changedCount).toBe(0);
    expect(run.plan.canApply).toBe(true);
  });
});
