import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  asLocalDate,
  calendarMonthContaining,
  compareDates,
  daysInMonth,
  diffDays,
  eachDayOfRange,
  fixedClock,
  formatDateFullVi,
  formatDateVi,
  formatRangeVi,
  InvalidLocalDateError,
  isLeapYear,
  isLocalDate,
  isoWeekday,
  makeRange,
  nextPaydayAfter,
  payPeriodContaining,
  paydayFor,
  periodContaining,
  quarterContaining,
  rangeContains,
  rangeFromInclusive,
  rangeLastDay,
  rangeLengthDays,
  rangesOverlap,
  shiftPeriod,
  todayInTokyo,
  tokyoDateOf,
  weekContaining,
  yearContaining,
  type LocalDate,
} from "./index";

describe("LocalDate basics", () => {
  it("validates real calendar dates only", () => {
    expect(isLocalDate("2026-12-25")).toBe(true);
    expect(isLocalDate("2028-02-29")).toBe(true);
    expect(isLocalDate("2027-02-29")).toBe(false);
    expect(isLocalDate("2026-04-31")).toBe(false);
    expect(isLocalDate("2026-13-01")).toBe(false);
    expect(isLocalDate("2026-1-01")).toBe(false);
    expect(isLocalDate("2026-12-25T00:00")).toBe(false);
    expect(isLocalDate(20261225)).toBe(false);
    expect(() => asLocalDate("2027-02-29")).toThrow(InvalidLocalDateError);
  });

  it("knows leap years and month lengths", () => {
    expect(isLeapYear(2028)).toBe(true);
    expect(isLeapYear(2027)).toBe(false);
    expect(isLeapYear(2100)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
    expect(daysInMonth(2027, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 12)).toBe(31);
  });

  it("adds days across month, year and leap boundaries", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-02-28", 1)).toBe("2027-03-01");
    expect(addDays("2026-12-25", 0)).toBe("2026-12-25");
    expect(addDays("2026-01-01", 365)).toBe("2027-01-01");
  });

  it("adds months, clamping to the end of shorter months", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonths("2026-03-31", 1)).toBe("2026-04-30");
    expect(addMonths("2026-12-25", 1)).toBe("2027-01-25");
    expect(addMonths("2027-01-25", -1)).toBe("2026-12-25");
    expect(addMonths("2026-05-15", -17)).toBe("2024-12-15");
  });

  it("diffs and compares", () => {
    expect(diffDays("2026-11-25", "2026-12-25")).toBe(30);
    expect(diffDays("2026-12-25", "2026-11-25")).toBe(-30);
    const sorted: LocalDate[] = ["2027-01-01", "2026-12-25", "2026-12-24"];
    expect(sorted.sort(compareDates)).toEqual(["2026-12-24", "2026-12-25", "2027-01-01"]);
  });

  it("computes ISO weekday (Mon=1..Sun=7)", () => {
    expect(isoWeekday("2026-12-14")).toBe(1);
    expect(isoWeekday("2026-12-13")).toBe(7);
  });
});

describe("Tokyo clock boundary (D4)", () => {
  it("2026-12-24T15:00:00Z is already 25/12 in Tokyo", () => {
    expect(todayInTokyo(fixedClock("2026-12-24T15:00:00Z"))).toBe("2026-12-25");
  });

  it("2026-12-24T14:59:59.999Z is still 24/12 in Tokyo", () => {
    expect(todayInTokyo(fixedClock("2026-12-24T14:59:59.999Z"))).toBe("2026-12-24");
  });

  it("does not depend on the host time zone (tests run with TZ=America/Los_Angeles)", () => {
    expect(process.env.TZ).toBe("America/Los_Angeles");
    expect(tokyoDateOf(Date.parse("2026-12-31T15:00:00Z"))).toBe("2027-01-01");
    expect(tokyoDateOf(new Date("2026-12-31T14:59:59.999Z"))).toBe("2026-12-31");
  });

  it("the payday boundary flips exactly at Tokyo midnight", () => {
    const before = todayInTokyo(fixedClock("2026-12-24T14:59:59.999Z"));
    const after = todayInTokyo(fixedClock("2026-12-24T15:00:00Z"));
    expect(payPeriodContaining(before, 25)).toEqual({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
    });
    expect(payPeriodContaining(after, 25)).toEqual({
      start: "2026-12-25",
      endExclusive: "2027-01-25",
    });
  });

  it("fixedClock rejects invalid instants and is stable", () => {
    expect(() => fixedClock("not a date")).toThrow(RangeError);
    const clock = fixedClock(0);
    expect(clock.now().getTime()).toBe(0);
    expect(clock.now()).not.toBe(clock.now());
  });
});

describe("paydayFor: 29–31 shift to month end", () => {
  it("payDay 31 in February of a common year → 28/02", () => {
    expect(paydayFor(2027, 2, 31)).toBe("2027-02-28");
  });
  it("payDay 31 in February of a leap year → 29/02", () => {
    expect(paydayFor(2028, 2, 31)).toBe("2028-02-29");
  });
  it("payDay 31 in April → 30/04", () => {
    expect(paydayFor(2026, 4, 31)).toBe("2026-04-30");
  });
  it("payDay 29/30 in February", () => {
    expect(paydayFor(2027, 2, 29)).toBe("2027-02-28");
    expect(paydayFor(2028, 2, 29)).toBe("2028-02-29");
    expect(paydayFor(2028, 2, 30)).toBe("2028-02-29");
  });
  it("keeps the day when the month is long enough", () => {
    expect(paydayFor(2026, 1, 31)).toBe("2026-01-31");
    expect(paydayFor(2026, 12, 25)).toBe("2026-12-25");
    expect(paydayFor(2026, 2, 1)).toBe("2026-02-01");
  });
  it("rejects invalid pay days", () => {
    expect(() => paydayFor(2026, 1, 0)).toThrow(RangeError);
    expect(() => paydayFor(2026, 1, 32)).toThrow(RangeError);
    expect(() => paydayFor(2026, 1, 1.5)).toThrow(RangeError);
  });
});

describe("payPeriodContaining", () => {
  it("payDay 25 around the current period", () => {
    expect(payPeriodContaining("2026-12-13", 25)).toEqual({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
    });
    expect(payPeriodContaining("2026-11-25", 25)).toEqual({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
    });
  });

  it("crosses the year: 25/12–24/01", () => {
    const period = payPeriodContaining("2026-12-25", 25);
    expect(period).toEqual({ start: "2026-12-25", endExclusive: "2027-01-25" });
    expect(payPeriodContaining("2027-01-24", 25)).toEqual(period);
    expect(payPeriodContaining("2027-01-01", 25)).toEqual(period);
    expect(formatRangeVi(period)).toBe("25/12–24/01");
    expect(formatRangeVi(period, { referenceYear: 2026 })).toBe("25/12–24/01/2027");
  });

  it("payDay 31 through a common-year February", () => {
    expect(payPeriodContaining("2027-02-27", 31)).toEqual({
      start: "2027-01-31",
      endExclusive: "2027-02-28",
    });
    expect(payPeriodContaining("2027-02-28", 31)).toEqual({
      start: "2027-02-28",
      endExclusive: "2027-03-31",
    });
    expect(payPeriodContaining("2027-03-30", 31)).toEqual({
      start: "2027-02-28",
      endExclusive: "2027-03-31",
    });
  });

  it("payDay 31 through a leap-year February", () => {
    expect(payPeriodContaining("2028-02-28", 31)).toEqual({
      start: "2028-01-31",
      endExclusive: "2028-02-29",
    });
    expect(payPeriodContaining("2028-02-29", 31)).toEqual({
      start: "2028-02-29",
      endExclusive: "2028-03-31",
    });
  });

  it("payDay 31 through April (30 days)", () => {
    expect(payPeriodContaining("2026-04-29", 31)).toEqual({
      start: "2026-03-31",
      endExclusive: "2026-04-30",
    });
    expect(payPeriodContaining("2026-04-30", 31)).toEqual({
      start: "2026-04-30",
      endExclusive: "2026-05-31",
    });
  });

  it("payDay 1 matches the calendar month", () => {
    expect(payPeriodContaining("2026-12-13", 1)).toEqual(calendarMonthContaining("2026-12-13"));
  });

  it("consecutive pay periods are contiguous for every pay day over 3 years", () => {
    for (let payDay = 1; payDay <= 31; payDay++) {
      let period = payPeriodContaining("2026-01-01", payDay);
      for (let i = 0; i < 36; i++) {
        const next = payPeriodContaining(period.endExclusive, payDay);
        expect(next.start).toBe(period.endExclusive);
        expect(rangeLengthDays(next)).toBeGreaterThanOrEqual(28);
        expect(rangeLengthDays(next)).toBeLessThanOrEqual(31);
        period = next;
      }
    }
  });

  it("nextPaydayAfter excludes today when today is payday", () => {
    expect(nextPaydayAfter("2026-12-24", 25)).toBe("2026-12-25");
    expect(nextPaydayAfter("2026-12-25", 25)).toBe("2027-01-25");
  });
});

describe("half-open ranges", () => {
  const period = makeRange("2026-11-25", "2026-12-25");

  it("includes start, excludes endExclusive", () => {
    expect(rangeContains(period, "2026-11-25")).toBe(true);
    expect(rangeContains(period, "2026-12-24")).toBe(true);
    expect(rangeContains(period, "2026-12-25")).toBe(false);
    expect(rangeContains(period, "2026-11-24")).toBe(false);
  });

  it("last day, length and enumeration", () => {
    expect(rangeLastDay(period)).toBe("2026-12-24");
    expect(rangeLengthDays(period)).toBe(30);
    const days = eachDayOfRange(period);
    expect(days).toHaveLength(30);
    expect(days[0]).toBe("2026-11-25");
    expect(days.at(-1)).toBe("2026-12-24");
  });

  it("adjacent ranges do not overlap", () => {
    const next = makeRange("2026-12-25", "2027-01-25");
    expect(rangesOverlap(period, next)).toBe(false);
    expect(rangesOverlap(period, makeRange("2026-12-24", "2026-12-26"))).toBe(true);
  });

  it("rejects empty or reversed ranges and converts inclusive bounds", () => {
    expect(() => makeRange("2026-12-25", "2026-12-25")).toThrow(RangeError);
    expect(() => makeRange("2026-12-26", "2026-12-25")).toThrow(RangeError);
    expect(rangeFromInclusive("2026-11-25", "2026-12-24")).toEqual(period);
  });
});

describe("calendar periods", () => {
  it("calendar month", () => {
    expect(calendarMonthContaining("2026-12-13")).toEqual({
      start: "2026-12-01",
      endExclusive: "2027-01-01",
    });
    expect(calendarMonthContaining("2028-02-29")).toEqual({
      start: "2028-02-01",
      endExclusive: "2028-03-01",
    });
  });

  it("week starts on Monday", () => {
    // 2026-12-13 is a Sunday → belongs to the week of Monday 07/12.
    expect(weekContaining("2026-12-13")).toEqual({
      start: "2026-12-07",
      endExclusive: "2026-12-14",
    });
    expect(weekContaining("2026-12-14")).toEqual({
      start: "2026-12-14",
      endExclusive: "2026-12-21",
    });
    expect(weekContaining("2026-12-31")).toEqual({
      start: "2026-12-28",
      endExclusive: "2027-01-04",
    });
  });

  it("quarter", () => {
    expect(quarterContaining("2026-12-13")).toEqual({
      start: "2026-10-01",
      endExclusive: "2027-01-01",
    });
    expect(quarterContaining("2026-01-01")).toEqual({
      start: "2026-01-01",
      endExclusive: "2026-04-01",
    });
    expect(quarterContaining("2026-06-30")).toEqual({
      start: "2026-04-01",
      endExclusive: "2026-07-01",
    });
  });

  it("year", () => {
    expect(yearContaining("2026-12-31")).toEqual({
      start: "2026-01-01",
      endExclusive: "2027-01-01",
    });
  });

  it("periodContaining dispatches and shiftPeriod moves whole periods", () => {
    const ctx = { payDay: 25 };
    const current = periodContaining("payPeriod", "2026-12-13", ctx);
    expect(shiftPeriod("payPeriod", current, -1, ctx)).toEqual({
      start: "2026-10-25",
      endExclusive: "2026-11-25",
    });
    expect(shiftPeriod("payPeriod", current, 1, ctx)).toEqual({
      start: "2026-12-25",
      endExclusive: "2027-01-25",
    });
    expect(shiftPeriod("payPeriod", current, 0, ctx)).toEqual(current);
    const month = periodContaining("month", "2026-12-13", ctx);
    expect(shiftPeriod("month", month, 2, ctx)).toEqual({
      start: "2027-02-01",
      endExclusive: "2027-03-01",
    });
    expect(shiftPeriod("week", periodContaining("week", "2026-12-13", ctx), -1, ctx)).toEqual({
      start: "2026-11-30",
      endExclusive: "2026-12-07",
    });
    expect(shiftPeriod("quarter", periodContaining("quarter", "2026-12-13", ctx), 1, ctx)).toEqual({
      start: "2027-01-01",
      endExclusive: "2027-04-01",
    });
    expect(shiftPeriod("year", periodContaining("year", "2026-12-13", ctx), -1, ctx)).toEqual({
      start: "2025-01-01",
      endExclusive: "2026-01-01",
    });
  });
});

describe("Vietnamese formatting (D12)", () => {
  it("formats dates as dd/MM, adding the year only when it differs", () => {
    expect(formatDateVi("2026-12-25")).toBe("25/12");
    expect(formatDateVi("2026-12-25", { referenceYear: 2026 })).toBe("25/12");
    expect(formatDateVi("2027-01-24", { referenceYear: 2026 })).toBe("24/01/2027");
    expect(formatDateFullVi("2026-01-05")).toBe("05/01/2026");
  });

  it("formats half-open ranges by their last real day", () => {
    expect(formatRangeVi(makeRange("2026-11-25", "2026-12-25"))).toBe("25/11–24/12");
    expect(formatRangeVi(makeRange("2026-11-25", "2026-12-25"), { referenceYear: 2026 })).toBe(
      "25/11–24/12",
    );
    expect(formatRangeVi(makeRange("2026-12-25", "2026-12-26"))).toBe("25/12–25/12");
  });
});
