import { describe, expect, it } from "vitest";
import { addDays, eachDayOfRange, makeRange, type LocalDate } from "../dates";
import { yen } from "../money";
import type { CardSchedule } from "./card-statement";
import { PlanningInputError } from "./issues";
import { simulatePurchase, type PurchaseBaseline, type PurchaseDraft } from "./purchase-simulation";

/**
 * Hôm nay 13/12/2026, lương kế 25/12, dự báo tới hết 08/01/2027 (lương + 14 ngày).
 * Số dư 50.000; 20/12 trả tiền nhà −39.000 → 11.000 (đáy gốc); 25/12 lương +250.000;
 * 05/01 trả thẻ −30.000.
 */
function buildBaseline(): PurchaseBaseline {
  const days = eachDayOfRange(makeRange("2026-12-13", "2027-01-09"));
  let bal = 50000;
  const forecast = days.map((date) => {
    if (date === "2026-12-20") bal -= 39000;
    if (date === "2026-12-25") bal += 250000;
    if (date === "2027-01-05") bal -= 30000;
    return { date, balance: yen(bal) };
  });
  return {
    today: "2026-12-13",
    nextPayday: "2026-12-25",
    forecast,
    availableUntilPayday: yen(11000),
    budgetPeriods: [
      {
        range: makeRange("2026-11-25", "2026-12-25"),
        source: "stored",
        lines: [
          {
            categoryId: "shopping",
            adjustedLimit: yen(20000),
            spent: yen(12000),
            remaining: yen(8000),
          },
          { categoryId: null, adjustedLimit: yen(0), spent: yen(0), remaining: yen(0) },
        ],
      },
      {
        range: makeRange("2026-12-25", "2027-01-25"),
        source: "default_preview",
        lines: [
          {
            categoryId: "shopping",
            adjustedLimit: yen(20000),
            spent: yen(0),
            remaining: yen(20000),
          },
        ],
      },
    ],
  };
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

const cash = (date: LocalDate, amount = 5000): PurchaseDraft => ({
  label: "Tai nghe",
  amount: yen(amount),
  date,
  categoryId: "shopping",
  method: { kind: "cash", accountId: "bank" },
});

const card10: CardSchedule = { closingDay: 10, paymentDay: 5, paymentMonth: "next_month" };

describe("simulatePurchase · cash", () => {
  it("matches the design example: Còn lại ¥8.000 → ¥3.000, đáy ¥11.000 → ¥6.000", () => {
    const r = simulatePurchase(buildBaseline(), cash("2026-12-14"));
    expect(r.outflowDate).toBe("2026-12-14");
    expect(r.budget).toMatchObject({
      status: "ok",
      period: { start: "2026-11-25", endExclusive: "2026-12-25" },
      source: "stored",
      lineFound: true,
      before: { adjustedLimit: 20000, spent: 12000, remaining: 8000 },
      after: { adjustedLimit: 20000, spent: 17000, remaining: 3000 },
      remainingDelta: -5000,
      overBudgetAfter: false,
    });
    expect(r.lowest).toEqual({
      before: { date: "2026-12-20", balance: 11000 },
      after: { date: "2026-12-20", balance: 6000 },
      amountDelta: -5000,
      dateChanged: false,
    });
    expect(r.availableUntilPayday).toEqual({ before: 11000, after: 6000, delta: -5000 });
    expect(r.outsideHorizon).toBe(false);
    expect(r.gaps).toEqual([]);
    // Days before the outflow are untouched, days from it are lowered.
    expect(r.afterForecast[0]!.balance).toBe(50000);
    expect(r.afterForecast[1]!.balance).toBe(45000);
  });

  it("a purchase after the low point can move the low point's date", () => {
    const r = simulatePurchase(buildBaseline(), cash("2027-01-06", 280000));
    expect(r.lowest).toMatchObject({
      before: { date: "2026-12-20", balance: 11000 },
      after: { date: "2027-01-06", balance: -49000 },
      amountDelta: -60000,
      dateChanged: true,
    });
    expect(r.firstNegative).toEqual({ before: null, after: "2027-01-06" });
    // After next payday → available-until-payday unchanged (half-open).
    expect(r.availableUntilPayday.delta).toBe(0);
    // Budget uses the next period (default preview, D6a).
    expect(r.budget).toMatchObject({
      status: "ok",
      source: "default_preview",
      after: { remaining: -260000 },
      overBudgetAfter: true,
    });
  });

  it("purchase on payday belongs to the new period and does not affect available-until-payday", () => {
    const r = simulatePurchase(buildBaseline(), cash("2026-12-25"));
    expect(r.availableUntilPayday.delta).toBe(0);
    expect(r.budget.status === "ok" && r.budget.period.start).toBe("2026-12-25");
  });

  it("purchase the day before payday counts against available-until-payday", () => {
    expect(simulatePurchase(buildBaseline(), cash("2026-12-24")).availableUntilPayday.delta).toBe(
      -5000,
    );
  });

  it("purchase today lowers today's end-of-day point", () => {
    const r = simulatePurchase(buildBaseline(), cash("2026-12-13"));
    expect(r.afterForecast[0]).toEqual({ date: "2026-12-13", balance: 45000 });
  });

  it("over budget and shortfall reported", () => {
    const r = simulatePurchase(buildBaseline(), cash("2026-12-14", 20000));
    expect(r.budget).toMatchObject({ after: { remaining: -12000 }, overBudgetAfter: true });
    expect(r.lowest?.after).toEqual({ date: "2026-12-20", balance: -9000 });
    expect(r.firstNegative).toEqual({ before: null, after: "2026-12-20" });
    expect(r.availableUntilPayday.after).toBe(-9000);
  });

  it("category without a line is treated as limit 0", () => {
    const r = simulatePurchase(buildBaseline(), { ...cash("2026-12-14"), categoryId: "gift" });
    expect(r.budget).toMatchObject({
      status: "ok",
      lineFound: false,
      after: { adjustedLimit: 0, spent: 5000, remaining: -5000 },
    });
  });
});

describe("simulatePurchase · card", () => {
  const cardPurchase = (date: LocalDate, extra: Partial<PurchaseDraft["method"]> = {}) =>
    ({
      amount: yen(5000),
      date,
      categoryId: "shopping",
      method: { kind: "card", cardAccountId: "card", schedule: card10, ...extra },
    }) as PurchaseDraft;

  it("budget uses the purchase date; cash flow uses the statement payment date", () => {
    const r = simulatePurchase(buildBaseline(), cardPurchase("2026-12-14"));
    // Statement 11/12–10/01 → paid 05/02/2027, outside the horizon (ends 08/01).
    expect(r.statement).toMatchObject({ closeDate: "2027-01-10", paymentDate: "2027-02-05" });
    expect(r.outflowDate).toBe("2027-02-05");
    expect(r.outsideHorizon).toBe(true);
    expect(r.budget).toMatchObject({ status: "ok", after: { remaining: 3000 } });
    expect(r.lowest?.amountDelta).toBe(0);
    expect(r.availableUntilPayday.delta).toBe(0);
    expect(r.afterForecast).toEqual(buildBaseline().forecast);
  });

  it("card payment inside the horizon adds to the existing statement obligation day", () => {
    const schedule: CardSchedule = { closingDay: 15, paymentDay: 5, paymentMonth: "next_month" };
    const r = simulatePurchase(buildBaseline(), cardPurchase("2026-12-14", { schedule }));
    expect(r.outflowDate).toBe("2027-01-05");
    const jan5 = r.afterForecast.find((p) => p.date === "2027-01-05")!;
    expect(jan5.balance).toBe(50000 - 39000 + 250000 - 30000 - 5000);
    expect(r.afterForecast.find((p) => p.date === "2027-01-04")!.balance).toBe(261000);
    expect(r.lowest?.after).toEqual({ date: "2026-12-20", balance: 11000 });
    expect(r.availableUntilPayday.delta).toBe(0);
  });

  it("manual payment date overrides the schedule; without either the cash flow is unknown", () => {
    const manual = simulatePurchase(
      buildBaseline(),
      cardPurchase("2026-12-14", { schedule: null, paymentDate: "2026-12-22" }),
    );
    expect(manual.outflowDate).toBe("2026-12-22");
    expect(manual.statement).toBeNull();
    expect(manual.availableUntilPayday.delta).toBe(-5000);

    const unknown = simulatePurchase(
      buildBaseline(),
      cardPurchase("2026-12-14", { schedule: null }),
    );
    expect(unknown.outflowDate).toBeNull();
    expect(unknown.gaps).toEqual(["missing_card_schedule"]);
    expect(unknown.lowest).toBeNull();
    expect(unknown.firstNegative).toBeNull();
    expect(unknown.availableUntilPayday).toEqual({ before: 11000, after: null, delta: null });
    // Budget still computed from the purchase date.
    expect(unknown.budget.status).toBe("ok");
  });

  it("rejects a manual payment date before the purchase", () => {
    expect(() =>
      simulatePurchase(buildBaseline(), cardPurchase("2026-12-14", { paymentDate: "2026-12-13" })),
    ).toThrow(PlanningInputError);
  });
});

describe("simulatePurchase · gaps, validation and immutability", () => {
  it("reports missing budget period and missing forecast", () => {
    const b = { ...buildBaseline(), budgetPeriods: [], forecast: [] };
    const r = simulatePurchase(b, cash("2026-12-14"));
    expect(r.budget).toEqual({ status: "unavailable", reason: "no_budget_period" });
    expect(r.lowest).toBeNull();
    expect(r.gaps).toEqual(["no_budget_period", "no_forecast"]);
    expect(r.afterForecast).toEqual([]);
  });

  it("rejects past dates, non-positive amounts and unsorted forecasts", () => {
    expect(() => simulatePurchase(buildBaseline(), cash("2026-12-12"))).toThrow(PlanningInputError);
    expect(() => simulatePurchase(buildBaseline(), cash("2026-12-14", 0))).toThrow(
      PlanningInputError,
    );
    const b = buildBaseline();
    expect(() =>
      simulatePurchase({ ...b, forecast: [...b.forecast].reverse() }, cash("2026-12-14")),
    ).toThrow(PlanningInputError);
  });

  it("never mutates the baseline or the purchase (deep-frozen inputs)", () => {
    const baseline = deepFreeze(buildBaseline());
    const purchase = deepFreeze({
      amount: yen(5000),
      date: "2026-12-14" as LocalDate,
      categoryId: "shopping",
      method: { kind: "card" as const, cardAccountId: "card", schedule: { ...card10 } },
    });
    const snapB = structuredClone(baseline);
    const snapP = structuredClone(purchase);
    const r1 = simulatePurchase(baseline, purchase);
    const r2 = simulatePurchase(baseline, cash("2026-12-14"));
    expect(baseline).toEqual(snapB);
    expect(purchase).toEqual(snapP);
    expect(r1.afterForecast).not.toBe(baseline.forecast);
    // Mutating the result does not leak into the baseline.
    r2.afterForecast[0]!.balance = yen(1);
    if (r2.budget.status === "ok") r2.budget.period.start = "2000-01-01";
    expect(baseline).toEqual(snapB);
  });

  it("closing the simulation keeps data: repeated runs are identical", () => {
    const b = buildBaseline();
    expect(simulatePurchase(b, cash("2026-12-14"))).toEqual(
      simulatePurchase(b, cash("2026-12-14")),
    );
    expect(b.forecast.at(-1)!.date).toBe(addDays("2026-12-25", 14));
  });
});
