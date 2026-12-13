import { describe, expect, it } from "vitest";
import { computeGoalReserve } from "./goal-reserve";

describe("computeGoalReserve (D7, D14.1)", () => {
  it("adds holds and goal rollovers, subtracts releases, reversals and spendings once", () => {
    const r = computeGoalReserve(
      [
        { kind: "goal_hold", amount: 20_000, toGoalId: "g" },
        { kind: "rollover", amount: 3_000, toGoalId: "g" },
        { kind: "rollover", amount: 9_999, toGoalId: null },
        { kind: "goal_release", amount: 2_000, toGoalId: null, fromGoalId: "g" },
        { kind: "reversal", reversedKind: "goal_hold", amount: 1_000, toGoalId: "g" },
        { kind: "transfer", amount: 7_777, toGoalId: null },
      ],
      [{ goalId: "g", amount: 5_000 }],
    );
    expect(r.byGoal.get("g")).toBe(15_000);
    expect(r.total).toBe(15_000);
  });

  it("spec example: hold ¥20.000, spend ¥5.000 from the fund ⇒ ¥15.000 held", () => {
    expect(
      computeGoalReserve(
        [{ kind: "goal_hold", amount: 20_000, toGoalId: "g" }],
        [{ goalId: "g", amount: 5_000 }],
      ).total,
    ).toBe(15_000);
  });

  it("clamps negative funds to zero and can filter goals", () => {
    const r = computeGoalReserve(
      [
        { kind: "goal_hold", amount: 1_000, toGoalId: "a" },
        { kind: "goal_hold", amount: 4_000, toGoalId: "b" },
      ],
      [{ goalId: "a", amount: 3_000 }],
      new Set(["a"]),
    );
    expect(r.byGoal.get("a")).toBe(0);
    expect(r.byGoal.has("b")).toBe(false);
    expect(r.total).toBe(0);
  });
});

import { computeAvailableUntilPayday } from "./index";
import { yen } from "../money";

describe("availableUntilPayday with goal reserve", () => {
  it("spec example: liquid ¥100.000, held ¥20.000 ⇒ ¥80.000, one separate line", () => {
    const res = computeAvailableUntilPayday({
      accounts: [
        {
          id: "bank",
          name: "Bank",
          type: "bank",
          includeInCashflow: true,
          archived: false,
          openingBalance: yen(100_000),
          openingDate: "2026-12-01",
        },
      ],
      transactions: [],
      planned: [],
      today: "2026-12-13",
      nextPayday: "2026-12-25",
      reserve: yen(0),
      goalReserve: yen(20_000),
    });
    expect(res.amount).toBe(80_000);
    expect(res.lines.filter((l) => l.kind === "goal_hold")).toEqual([
      { kind: "goal_hold", label: "Tiền giữ cho quỹ", date: null, amount: -20_000 },
    ]);
    expect(res.reserve).toBe(20_000);
  });
});
