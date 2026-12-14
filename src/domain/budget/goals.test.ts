import { describe, expect, it } from "vitest";
import { yen } from "../money";
import { DomainError } from "../errors";
import { computeBudgetPeriod, lineFor, type BudgetMovement } from "./compute";
import { planClose } from "./close";
import {
  assertWithinHeld,
  goalBalances,
  goalHeld,
  goalLedger,
  goalNetForPeriod,
  goalProgress,
  goalTransfersByLine,
  totalGoalHeld,
  type GoalSpending,
} from "./goals";

let t = 0;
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
  createdAt: ++t,
  ...m,
});

const hold = (id: string, amount: number, extra: Partial<BudgetMovement> = {}) =>
  mv({ id, kind: "goal_hold", amount: yen(amount), fromPeriodId: "A", toGoalId: "g", ...extra });
const release = (id: string, amount: number, extra: Partial<BudgetMovement> = {}) =>
  mv({ id, kind: "goal_release", amount: yen(amount), fromGoalId: "g", toPeriodId: "A", ...extra });
const spend = (id: string, amount: number, goalId = "g"): GoalSpending => ({
  id,
  goalId,
  transactionId: `tx_${id}`,
  amount: yen(amount),
  createdAt: ++t,
});

describe("goalBalances: held = vào − ra − chi bằng quỹ", () => {
  it("hold, rollover to goal, release and spendings", () => {
    const movements = [
      hold("h1", 20_000),
      mv({
        id: "r1",
        kind: "rollover",
        amount: yen(3_000),
        fromPeriodId: "P",
        fromCategoryId: "c",
        toGoalId: "g",
      }),
      release("x1", 5_000),
    ];
    const b = goalBalances(movements, [spend("s1", 4_000)]).get("g")!;
    expect(b).toEqual({ goalId: "g", inflow: 23_000, released: 5_000, spent: 4_000, held: 14_000 });
    expect(goalHeld("g", movements, [spend("s1", 4_000)])).toBe(14_000);
    expect(goalHeld("other", movements, [])).toBe(0);
  });

  it("reversal undoes a hold and a release exactly once", () => {
    const h = hold("h", 10_000);
    const r = release("r", 4_000);
    const undoHold = mv({
      ...h,
      id: "uh",
      kind: "reversal",
      reversesMovementId: "h",
      reversedKind: "goal_hold",
    });
    const undoRelease = mv({
      ...r,
      id: "ur",
      kind: "reversal",
      reversesMovementId: "r",
      reversedKind: "goal_release",
    });
    expect(goalHeld("g", [h, r], [])).toBe(6_000);
    expect(goalHeld("g", [h, r, undoRelease], [])).toBe(10_000);
    expect(goalHeld("g", [h, r, undoRelease, undoHold], [])).toBe(0);
    expect(goalBalances([h, r, undoRelease], []).get("g")).toMatchObject({
      inflow: 10_000,
      released: 0,
    });
  });

  it("D7 example: hold 20.000, spend 5.000 from the goal → held 15.000 (counted once)", () => {
    const movements = [hold("h", 20_000)];
    expect(totalGoalHeld(movements, [spend("s", 5_000)])).toBe(15_000);
  });

  it("ignores non-goal movements and sums several goals", () => {
    const movements = [
      hold("h1", 1_000),
      hold("h2", 2_000, { toGoalId: "g2" }),
      mv({
        id: "t",
        kind: "transfer",
        amount: yen(9_000),
        fromPeriodId: "A",
        toPeriodId: "A",
        toCategoryId: "x",
      }),
    ];
    expect(totalGoalHeld(movements, [])).toBe(3_000);
  });
});

describe("goalNetForPeriod", () => {
  it("holds from the period + rollovers − releases into the period", () => {
    const movements = [
      hold("h1", 10_000),
      hold("h2", 7_000, { fromPeriodId: "B" }),
      release("r1", 3_000),
      release("r2", 1_000, { toPeriodId: "B" }),
      mv({
        id: "ro",
        kind: "rollover",
        amount: yen(2_000),
        fromPeriodId: "A",
        fromCategoryId: "c",
        toGoalId: "g",
      }),
    ];
    expect(goalNetForPeriod("A", movements).get("g")).toBe(9_000);
    expect(goalNetForPeriod("B", movements).get("g")).toBe(6_000);
  });

  it("can be negative when more is released than held in the period", () => {
    expect(goalNetForPeriod("A", [release("r", 5_000)]).get("g")).toBe(-5_000);
  });
});

describe("D14.1: goal flows appear in transferIn/Out with goal labels", () => {
  const categories = [
    {
      id: "dining",
      name: "Ăn ngoài",
      archived: false,
      sortOrder: 0,
      rolloverPolicy: "to_goal" as const,
      rolloverGoalId: "g",
    },
  ];
  const period = { id: "A", start: "2026-11-25", endExclusive: "2026-12-25" } as const;

  it("labels per line; engine columns match the label totals", () => {
    const movements = [
      hold("h1", 5_000, { fromCategoryId: "dining" }),
      hold("h2", 2_000),
      release("r1", 1_500),
    ];
    const comp = computeBudgetPeriod(period, {
      categories,
      allocations: [{ categoryId: "dining", amount: yen(30_000) }],
      movements,
      spending: new Map(),
    });
    const labels = goalTransfersByLine("A", movements);
    expect(labels.get("dining")).toEqual([{ goalId: "g", in: 0, out: 5_000 }]);
    expect(labels.get(null)).toEqual([{ goalId: "g", in: 1_500, out: 2_000 }]);
    expect(lineFor(comp, "dining").transferOut).toBe(5_000);
    expect(lineFor(comp, null)).toMatchObject({ transferIn: 1_500, transferOut: 2_000 });
  });

  it("to_goal rollover at close credits the goal exactly once", () => {
    const comp = computeBudgetPeriod(period, {
      categories,
      allocations: [{ categoryId: "dining", amount: yen(30_000) }],
      movements: [],
      spending: new Map([["dining", yen(26_000)]]),
    });
    const plan = planClose(comp, categories, "B");
    const r = plan.rollovers.find((x) => x.fromCategoryId === "dining")!;
    expect(r).toMatchObject({ policy: "to_goal", toGoalId: "g", toPeriodId: null, amount: 4_000 });
    const rolloverMovement = mv({ id: "ro", kind: "rollover", ...r });
    // Chạy lại cùng khóa idempotency → DB chặn bản trùng; quỹ chỉ nhận một lần.
    expect(goalHeld("g", [rolloverMovement], [])).toBe(4_000);
  });
});

describe("assertWithinHeld", () => {
  it("throws VALIDATION with the maximum on the amount field", () => {
    expect(() => assertWithinHeld(yen(3_000), 3_000, "JPY")).not.toThrow();
    try {
      assertWithinHeld(yen(3_000), 3_001, "JPY");
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect((e as DomainError).code).toBe("VALIDATION");
      expect((e as DomainError).fieldErrors).toEqual({ amount: ["Tối đa ¥3.000"] });
    }
  });

  it("formats the maximum in the book currency (VND, #3)", () => {
    try {
      assertWithinHeld(yen(300_000), 300_001, "VND");
      expect.unreachable();
    } catch (e) {
      expect((e as DomainError).fieldErrors).toEqual({ amount: ["Tối đa 300.000\u00a0₫"] });
    }
  });
});

describe("goalLedger", () => {
  it("orders entries and tracks held after each step, labelling template movements", () => {
    const h = hold("h", 10_000);
    const tpl = hold("tpl", 2_000);
    const s = spend("s", 1_000);
    const r = release("r", 3_000);
    const ledger = goalLedger("g", [h, tpl, r], [s], new Set(["tpl"]));
    expect(ledger.map((e) => [e.kind, e.amount, e.heldAfter])).toEqual([
      ["hold", 10_000, 10_000],
      ["template", 2_000, 12_000],
      ["spending", -1_000, 11_000],
      ["release", -3_000, 8_000],
    ]);
  });
});

describe("goalProgress", () => {
  it("percent floors, achieved and overdue shortfall", () => {
    expect(
      goalProgress(
        { targetAmount: yen(60_000), targetDate: "2027-03-24" },
        yen(20_000),
        "2026-12-13",
      ),
    ).toEqual({
      held: 20_000,
      progressPct: 33,
      remainingToTarget: 40_000,
      achieved: false,
      overdueShortfall: null,
    });
    expect(
      goalProgress(
        { targetAmount: yen(60_000), targetDate: "2026-12-01" },
        yen(20_000),
        "2026-12-13",
      ).overdueShortfall,
    ).toBe(40_000);
    expect(
      goalProgress({ targetAmount: yen(60_000), targetDate: null }, yen(70_000), "2026-12-13"),
    ).toMatchObject({
      achieved: true,
      remainingToTarget: 0,
      progressPct: 116,
    });
    expect(
      goalProgress({ targetAmount: null, targetDate: null }, yen(5), "2026-12-13").progressPct,
    ).toBeNull();
  });
});
