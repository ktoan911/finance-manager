import { describe, expect, it } from "vitest";
import { yen } from "../money";
import { computeBudgetPeriod, lineFor, type BudgetMovement } from "./compute";

const period = { id: "A", start: "2026-11-25", endExclusive: "2026-12-25" } as const;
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

describe("D14.1: goal_hold / goal_release in transferIn/Out", () => {
  const data = (movements: BudgetMovement[]) => ({
    categories: [
      {
        id: "dining",
        name: "Ăn ngoài",
        archived: false,
        sortOrder: 0,
        rolloverPolicy: "carry" as const,
        rolloverGoalId: null,
      },
    ],
    allocations: [{ categoryId: "dining", amount: yen(30_000) }],
    movements,
    spending: new Map(),
  });

  it("hold reduces the source line, release increases Unassigned, reversal undoes", () => {
    const hold = mv({
      id: "h",
      kind: "goal_hold",
      amount: yen(5_000),
      fromPeriodId: "A",
      fromCategoryId: "dining",
      toGoalId: "g",
    });
    const release = mv({
      id: "r",
      kind: "goal_release",
      amount: yen(2_000),
      fromGoalId: "g",
      toPeriodId: "A",
    });
    const c = computeBudgetPeriod(period, data([hold, release]));
    expect(lineFor(c, "dining")).toMatchObject({ transferOut: 5_000, adjustedLimit: 25_000 });
    expect(lineFor(c, null)).toMatchObject({ transferIn: 2_000, adjustedLimit: 2_000 });

    const undo = mv({
      ...hold,
      id: "u",
      kind: "reversal",
      reversesMovementId: "h",
      reversedKind: "goal_hold",
    });
    const c2 = computeBudgetPeriod(period, data([hold, undo]));
    expect(lineFor(c2, "dining")).toMatchObject({ transferOut: 0, adjustedLimit: 30_000 });
  });
});
