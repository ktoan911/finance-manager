import { describe, expect, it } from "vitest";
import { formatRangeVi, makeRange, type LocalDate } from "../dates";
import { yen } from "../money";
import {
  cardPaymentPlans,
  closeDateFor,
  computeStatementObligations,
  listStatementPeriods,
  nextStatementPeriods,
  OPENING_KEY,
  paymentDateForClose,
  shouldRegeneratePaymentPlan,
  statementPeriodContaining,
  validateCardSchedule,
  type CardCharge,
  type CardPayment,
  type CardSchedule,
  type CardScheduleVersion,
} from "./card-statement";
import { PlanningInputError } from "./issues";

const close10: CardSchedule = { closingDay: 10, paymentDay: 5, paymentMonth: "next_month" };
const closeEom: CardSchedule = { closingDay: 31, paymentDay: 27, paymentMonth: "next_month" };

describe("validateCardSchedule", () => {
  it("accepts common Japanese schedules", () => {
    expect(validateCardSchedule(close10)).toEqual([]);
    expect(validateCardSchedule(closeEom)).toEqual([]);
    expect(
      validateCardSchedule({ closingDay: 15, paymentDay: 27, paymentMonth: "same_month" }),
    ).toEqual([]);
  });

  it("rejects out-of-range days and same-month payment not after close", () => {
    expect(
      validateCardSchedule({ closingDay: 0, paymentDay: 32, paymentMonth: "next_month" }).map(
        (i) => i.code,
      ),
    ).toEqual(["closing_day_range", "payment_day_range"]);
    expect(
      validateCardSchedule({ closingDay: 15, paymentDay: 15, paymentMonth: "same_month" })[0]?.code,
    ).toBe("payment_not_after_close");
    // 28 → 29 same month breaks in a common-year February (28 vs 28).
    expect(
      validateCardSchedule({ closingDay: 28, paymentDay: 29, paymentMonth: "same_month" })[0]?.code,
    ).toBe("payment_not_after_close");
    expect(
      validateCardSchedule({
        closingDay: 10,
        paymentDay: 5,
        paymentMonth: "later" as never,
      })[0]?.code,
    ).toBe("payment_month_invalid");
  });

  it("same-month schedules accepted by validation always pay after close", () => {
    for (let c = 1; c <= 27; c++) {
      for (let p = c + 1; p <= 31; p++) {
        const s: CardSchedule = { closingDay: c, paymentDay: p, paymentMonth: "same_month" };
        expect(validateCardSchedule(s)).toEqual([]);
        for (const [y, m] of [
          [2027, 2],
          [2028, 2],
          [2026, 4],
        ] as const) {
          const close = closeDateFor(s, y, m);
          expect(paymentDateForClose(s, close) > close).toBe(true);
        }
      }
    }
  });
});

describe("close and payment dates", () => {
  it("clamps closing/payment days to month end", () => {
    expect(closeDateFor(closeEom, 2027, 2)).toBe("2027-02-28");
    expect(closeDateFor(closeEom, 2028, 2)).toBe("2028-02-29");
    expect(paymentDateForClose(closeEom, "2027-01-31")).toBe("2027-02-27");
    expect(
      paymentDateForClose(
        { closingDay: 15, paymentDay: 31, paymentMonth: "next_month" },
        "2027-01-15",
      ),
    ).toBe("2027-02-28");
    expect(paymentDateForClose(close10, "2026-12-10")).toBe("2027-01-05");
  });
});

describe("statementPeriodContaining (D13.1)", () => {
  it("closing day 10: 11/11–10/12, close day is inclusive", () => {
    const p = statementPeriodContaining(close10, "2026-12-10");
    expect(p.range).toEqual({ start: "2026-11-11", endExclusive: "2026-12-11" });
    expect(formatRangeVi(p.range)).toBe("11/11–10/12");
    expect(p).toMatchObject({
      key: "2026-12-10",
      closeDate: "2026-12-10",
      paymentDate: "2027-01-05",
      transitional: false,
    });
    expect(statementPeriodContaining(close10, "2026-11-11").key).toBe("2026-12-10");
    expect(statementPeriodContaining(close10, "2026-12-11").key).toBe("2027-01-10");
  });

  it("end-of-month closing across February (common and leap)", () => {
    expect(statementPeriodContaining(closeEom, "2027-02-15").range).toEqual({
      start: "2027-02-01",
      endExclusive: "2027-03-01",
    });
    expect(statementPeriodContaining(closeEom, "2028-02-29")).toMatchObject({
      closeDate: "2028-02-29",
      paymentDate: "2028-03-27",
    });
    expect(statementPeriodContaining(closeEom, "2027-03-01").range.start).toBe("2027-03-01");
  });

  it("closing day 30 makes February absorb into a single short period", () => {
    const s: CardSchedule = { closingDay: 30, paymentDay: 10, paymentMonth: "next_month" };
    expect(statementPeriodContaining(s, "2027-02-28").range).toEqual({
      start: "2027-01-31",
      endExclusive: "2027-03-01",
    });
    expect(statementPeriodContaining(s, "2027-03-01").range).toEqual({
      start: "2027-03-01",
      endExclusive: "2027-03-31",
    });
  });

  it("crosses the year boundary", () => {
    const p = statementPeriodContaining(
      { closingDay: 15, paymentDay: 10, paymentMonth: "next_month" },
      "2026-12-31",
    );
    expect(p.range).toEqual({ start: "2026-12-16", endExclusive: "2027-01-16" });
    expect(p.paymentDate).toBe("2027-02-10");
  });

  it("periods are contiguous for every closing day over 3 years", () => {
    for (let c = 1; c <= 31; c++) {
      const s: CardSchedule = { closingDay: c, paymentDay: 10, paymentMonth: "next_month" };
      const list = listStatementPeriods(s, makeRange("2026-01-01", "2029-01-01"));
      for (let i = 1; i < list.length; i++) {
        expect(list[i]!.range.start).toBe(list[i - 1]!.range.endExclusive);
        expect(list[i]!.paymentDate > list[i]!.closeDate).toBe(true);
      }
    }
  });

  it("rejects invalid schedules and dates", () => {
    expect(() =>
      statementPeriodContaining(
        { closingDay: 20, paymentDay: 10, paymentMonth: "same_month" },
        "2026-12-01",
      ),
    ).toThrow(PlanningInputError);
    expect(() => statementPeriodContaining(close10, "2026-02-30" as LocalDate)).toThrow(
      PlanningInputError,
    );
  });
});

describe("schedule versions (Hiệu lực từ kỳ)", () => {
  const versions: CardScheduleVersion[] = [
    { ...close10, effectiveFrom: "2020-01-01" },
    { closingDay: 25, paymentDay: 10, paymentMonth: "next_month", effectiveFrom: "2027-01-11" },
  ];

  it("keeps old periods and creates a transitional period", () => {
    const list = listStatementPeriods(versions, makeRange("2026-11-11", "2027-03-01"));
    expect(list.map((p) => [p.range.start, p.closeDate, p.paymentDate, p.transitional])).toEqual([
      ["2026-11-11", "2026-12-10", "2027-01-05", false],
      ["2026-12-11", "2027-01-10", "2027-02-05", false],
      ["2027-01-11", "2027-01-25", "2027-02-10", true],
      ["2027-01-26", "2027-02-25", "2027-03-10", false],
      ["2027-02-26", "2027-03-25", "2027-04-10", false],
    ]);
  });

  it("first version extrapolates into the past", () => {
    expect(statementPeriodContaining(versions, "2010-05-05").closeDate).toBe("2010-05-10");
  });

  it("a later effective date producing a long transitional period", () => {
    const v: CardScheduleVersion[] = [
      { closingDay: 25, paymentDay: 10, paymentMonth: "next_month", effectiveFrom: "2020-01-01" },
      { closingDay: 5, paymentDay: 27, paymentMonth: "same_month", effectiveFrom: "2027-01-20" },
    ];
    const p = statementPeriodContaining(v, "2027-01-30");
    expect(p.range).toEqual({ start: "2026-12-26", endExclusive: "2027-02-06" });
    expect(p.transitional).toBe(true);
    expect(p.paymentDate).toBe("2027-02-27");
  });

  it("rejects unsorted versions", () => {
    expect(() => statementPeriodContaining([versions[1]!, versions[0]!], "2027-01-01")).toThrow(
      PlanningInputError,
    );
    expect(() => statementPeriodContaining([], "2027-01-01")).toThrow(PlanningInputError);
  });
});

describe("listStatementPeriods / nextStatementPeriods", () => {
  it("lists periods overlapping a range", () => {
    const list = listStatementPeriods(close10, makeRange("2026-12-10", "2026-12-12"));
    expect(list.map((p) => p.key)).toEqual(["2026-12-10", "2027-01-10"]);
    expect(
      listStatementPeriods(close10, { start: "2026-12-10", endExclusive: "2026-12-10" }),
    ).toEqual([]);
  });

  it("previews the next two periods", () => {
    expect(nextStatementPeriods(close10, "2026-12-13").map((p) => formatRangeVi(p.range))).toEqual([
      "11/12–10/01",
      "11/01–10/02",
    ]);
  });
});

describe("computeStatementObligations", () => {
  const stmts = listStatementPeriods(close10, makeRange("2026-10-11", "2027-01-11"));
  // Keys: 2026-11-10, 2026-12-10, 2027-01-10
  const charges: CardCharge[] = [
    { id: "c1", date: "2026-10-20", amount: yen(10000), kind: "expense" },
    { id: "c2", date: "2026-11-10", amount: yen(5000), kind: "expense" }, // close day → Nov stmt
    { id: "c3", date: "2026-11-11", amount: yen(30000), kind: "expense" }, // → Dec stmt
    { id: "r1", date: "2026-11-20", amount: yen(2000), kind: "refund" },
    { id: "c4", date: "2026-12-12", amount: yen(8000), kind: "expense" }, // → Jan stmt
  ];

  it("computes net obligation per statement by purchase date", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges,
      payments: [],
      today: "2026-12-13",
    });
    expect(r.obligations.map((o) => [o.key, o.purchases, o.refunds, o.due])).toEqual([
      ["2026-11-10", 15000, 0, 15000],
      ["2026-12-10", 30000, 2000, 28000],
      ["2027-01-10", 8000, 0, 8000],
    ]);
    expect(r.obligations.map((o) => [o.closed, o.settlement, o.overdue])).toEqual([
      [true, "unpaid", true], // paid by 05/12, today 13/12
      [true, "unpaid", false],
      [false, "unpaid", false],
    ]);
    expect(r.totalDebt).toBe(51000);
    expect(r.unallocatedCredit).toBe(0);
  });

  it("allocates payments FIFO to the oldest statement, including partial payments", () => {
    const payments: CardPayment[] = [
      { id: "p2", date: "2027-01-05", amount: yen(20000) },
      { id: "p1", date: "2026-12-05", amount: yen(10000) },
    ];
    const r = computeStatementObligations({
      statements: stmts,
      charges,
      payments,
      today: "2027-01-06",
    });
    const [nov, dec, jan] = r.obligations;
    expect(nov).toMatchObject({ paid: 15000, outstanding: 0, settlement: "paid", overdue: false });
    expect(nov!.allocations).toEqual([
      { paymentId: "p1", amount: 10000, manual: false },
      { paymentId: "p2", amount: 5000, manual: false },
    ]);
    expect(dec).toMatchObject({ paid: 15000, outstanding: 13000, settlement: "partial" });
    expect(dec!.overdue).toBe(true);
    expect(jan).toMatchObject({ paid: 0, outstanding: 8000, settlement: "unpaid" });
    expect(r.totalDebt).toBe(21000);
    expect(cardPaymentPlans(r)).toEqual([
      {
        statementKey: "2026-12-10",
        closeDate: "2026-12-10",
        date: "2027-01-05",
        amount: 13000,
        overdue: true,
        closed: true,
      },
      {
        statementKey: "2027-01-10",
        closeDate: "2027-01-10",
        date: "2027-02-05",
        amount: 8000,
        overdue: false,
        closed: false,
      },
    ]);
  });

  it("is independent of payment input order and does not mutate inputs", () => {
    const payments: CardPayment[] = [
      { id: "a", date: "2026-12-05", amount: yen(7000) },
      { id: "b", date: "2026-12-05", amount: yen(9000) },
    ];
    const frozen = Object.freeze(payments.map((p) => Object.freeze({ ...p })));
    const snapshot = structuredClone(frozen);
    const r1 = computeStatementObligations({
      statements: stmts,
      charges,
      payments: frozen,
      today: "2026-12-13",
    });
    const r2 = computeStatementObligations({
      statements: [...stmts].reverse(),
      charges: [...charges].reverse(),
      payments: [...frozen].reverse(),
      today: "2026-12-13",
    });
    expect(r1).toEqual(r2);
    expect(frozen).toEqual(snapshot);
  });

  it("manual allocation overrides FIFO; excess and unknown keys fall back to FIFO", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges,
      payments: [
        {
          id: "p",
          date: "2026-12-20",
          amount: yen(40000),
          manualAllocations: [
            { statementKey: "2026-12-10", amount: yen(30000) }, // due only 28000
            { statementKey: "nope", amount: yen(1000) },
          ],
        },
      ],
      today: "2026-12-20",
    });
    const [nov, dec, jan] = r.obligations;
    expect(dec!.allocations).toEqual([{ paymentId: "p", amount: 28000, manual: true }]);
    expect(nov).toMatchObject({ paid: 12000, outstanding: 3000 });
    expect(nov!.allocations).toEqual([{ paymentId: "p", amount: 12000, manual: false }]);
    expect(jan!.paid).toBe(0);
    expect(r.issues.map((i) => i.code).sort()).toEqual([
      "manual_exceeds_due",
      "manual_unknown_statement",
    ]);
  });

  it("flags manual allocations larger than the payment", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges,
      payments: [
        {
          id: "p",
          date: "2026-12-20",
          amount: yen(1000),
          manualAllocations: [{ statementKey: "2026-12-10", amount: yen(5000) }],
        },
      ],
      today: "2026-12-20",
    });
    expect(r.issues.map((i) => i.code)).toEqual(["manual_exceeds_payment"]);
    expect(r.obligations[1]!.paid).toBe(1000);
  });

  it("overpayment becomes credit (Số dư có) and negative total debt", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges,
      payments: [{ id: "p", date: "2026-12-20", amount: yen(60000) }],
      today: "2026-12-20",
    });
    expect(r.obligations.every((o) => o.outstanding === 0)).toBe(true);
    expect(r.unallocatedCredit).toBe(9000);
    expect(r.totalDebt).toBe(-9000);
    expect(cardPaymentPlans(r)).toEqual([]);
  });

  it("refund larger than purchases yields credit applied FIFO", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges: [
        { id: "c", date: "2026-10-20", amount: yen(10000), kind: "expense" },
        { id: "r", date: "2026-11-20", amount: yen(4000), kind: "refund" },
      ],
      payments: [],
      today: "2026-12-13",
    });
    const [nov, dec] = r.obligations;
    expect(dec).toMatchObject({ net: -4000, due: 0, settlement: "nothing_due" });
    expect(nov).toMatchObject({ due: 10000, paid: 4000, outstanding: 6000 });
    expect(nov!.allocations).toEqual([
      { paymentId: "credit:2026-12-10", amount: 4000, manual: false },
    ]);
    expect(r.totalDebt).toBe(6000);
  });

  it("opening debt is the oldest obligation; charges outside statements are unassigned", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges: [...charges, { id: "old", date: "2026-09-01", amount: yen(1234), kind: "expense" }],
      payments: [{ id: "p", date: "2026-12-01", amount: yen(5000) }],
      openingDebt: yen(3000),
      today: "2026-12-13",
    });
    expect(r.obligations[0]).toMatchObject({
      key: OPENING_KEY,
      statement: null,
      due: 3000,
      paid: 3000,
      outstanding: 0,
      closed: true,
      overdue: false,
    });
    expect(r.obligations[1]).toMatchObject({ paid: 2000, outstanding: 13000 });
    expect(r.unassignedCharges.map((c) => c.id)).toEqual(["old"]);
    expect(r.totalDebt).toBe(3000 + 51000 + 1234 - 5000);
  });

  it("empty statements: nothing_due, no plans", () => {
    const r = computeStatementObligations({
      statements: stmts,
      charges: [],
      payments: [],
      today: "2026-12-13",
    });
    expect(r.obligations.every((o) => o.settlement === "nothing_due" && !o.overdue)).toBe(true);
    expect(cardPaymentPlans(r)).toEqual([]);
  });

  it("rejects non-positive amounts and overlapping statements", () => {
    expect(() =>
      computeStatementObligations({
        statements: stmts,
        charges: [{ id: "x", date: "2026-11-01", amount: yen(0), kind: "expense" }],
        payments: [],
        today: "2026-12-13",
      }),
    ).toThrow(PlanningInputError);
    expect(() =>
      computeStatementObligations({
        statements: [stmts[0]!, stmts[0]!],
        charges: [],
        payments: [],
        today: "2026-12-13",
      }),
    ).toThrow(PlanningInputError);
  });

  it("conservation: Σpaid + credit = Σpayments + Σrefund-credits", () => {
    const payments: CardPayment[] = [
      { id: "1", date: "2026-11-01", amount: yen(3333) },
      { id: "2", date: "2026-12-01", amount: yen(17777) },
      { id: "3", date: "2027-01-01", amount: yen(40000) },
    ];
    const r = computeStatementObligations({
      statements: stmts,
      charges,
      payments,
      today: "2027-01-02",
    });
    const paid = r.obligations.reduce((s, o) => s + o.paid, 0);
    expect(paid + r.unallocatedCredit).toBe(3333 + 17777 + 40000);
    expect(r.obligations.every((o) => o.outstanding >= 0 && o.paid <= o.due)).toBe(true);
  });
});

describe("shouldRegeneratePaymentPlan (D13.3)", () => {
  it("only unmatched plans on/after the effective date", () => {
    expect(shouldRegeneratePaymentPlan({ date: "2027-02-05", matched: false }, "2027-01-11")).toBe(
      true,
    );
    expect(shouldRegeneratePaymentPlan({ date: "2027-01-11", matched: false }, "2027-01-11")).toBe(
      true,
    );
    expect(shouldRegeneratePaymentPlan({ date: "2027-01-05", matched: false }, "2027-01-11")).toBe(
      false,
    );
    expect(shouldRegeneratePaymentPlan({ date: "2027-02-05", matched: true }, "2027-01-11")).toBe(
      false,
    );
  });
});
