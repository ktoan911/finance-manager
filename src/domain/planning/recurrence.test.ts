import { describe, expect, it } from "vitest";
import { makeRange, type LocalDate } from "../dates";
import { yen, type Yen } from "../money";
import { PlanningInputError } from "./issues";
import {
  expandRecurrence,
  expandRecurrences,
  findOrphanExceptions,
  isOccurrenceDate,
  occurrenceKey,
  pauseRule,
  previewOccurrences,
  removeException,
  resumeRule,
  splitRecurrence,
  upsertException,
  type RecurrenceRule,
} from "./recurrence";

interface Bill {
  amount: Yen;
  accountId: string;
  label: string;
  confirmed?: boolean;
}

const rent: RecurrenceRule<Bill> = {
  id: "rent",
  frequency: { kind: "monthly", dayOfMonth: 20 },
  startDate: "2026-12-01",
  payload: { amount: yen(60000), accountId: "bank", label: "Tiền nhà" },
};

const dates = (occ: { date: LocalDate }[]) => occ.map((o) => o.date);

describe("expandRecurrence · monthly", () => {
  it("generates the day N each month within a half-open range", () => {
    const occ = expandRecurrence(rent, makeRange("2026-12-01", "2027-03-20"));
    expect(dates(occ)).toEqual(["2026-12-20", "2027-01-20", "2027-02-20"]);
    expect(occ[0]).toMatchObject({
      key: "rent:2026-12-20",
      ruleId: "rent",
      originalDate: "2026-12-20",
      status: "scheduled",
      active: true,
      clamped: false,
    });
  });

  it("includes range.start and excludes range.endExclusive", () => {
    expect(dates(expandRecurrence(rent, makeRange("2026-12-20", "2027-01-20")))).toEqual([
      "2026-12-20",
    ]);
  });

  it("day 31 shifts to month end, including leap February", () => {
    const rule: RecurrenceRule<null> = {
      id: "r31",
      frequency: { kind: "monthly", dayOfMonth: 31 },
      startDate: "2027-01-01",
      payload: null,
    };
    const occ = expandRecurrence(rule, makeRange("2027-01-01", "2028-06-01"));
    expect(dates(occ).slice(0, 4)).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
    expect(occ.find((o) => o.date.startsWith("2028-02"))?.date).toBe("2028-02-29");
    expect(occ.filter((o) => o.clamped).map((o) => o.date)).toEqual([
      "2027-02-28",
      "2027-04-30",
      "2027-06-30",
      "2027-09-30",
      "2027-11-30",
      "2028-02-29",
      "2028-04-30",
    ]);
  });

  it("day 29/30 in February of common and leap years", () => {
    const mk = (d: number): RecurrenceRule<null> => ({
      id: `r${d}`,
      frequency: { kind: "monthly", dayOfMonth: d },
      startDate: "2027-02-01",
      payload: null,
    });
    expect(dates(expandRecurrence(mk(29), makeRange("2027-02-01", "2027-03-01")))).toEqual([
      "2027-02-28",
    ]);
    expect(dates(expandRecurrence(mk(30), makeRange("2028-02-01", "2028-03-01")))).toEqual([
      "2028-02-29",
    ]);
    expect(dates(expandRecurrence(mk(29), makeRange("2028-02-01", "2028-03-01")))[0]).toBe(
      "2028-02-29",
    );
  });

  it("skips the first month when startDate is after day N", () => {
    const rule = { ...rent, startDate: "2026-12-21" as LocalDate };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-01", "2027-02-01")))).toEqual([
      "2027-01-20",
    ]);
  });

  it("respects an inclusive endDate", () => {
    const rule = { ...rent, endDate: "2027-02-20" as LocalDate };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-01", "2028-01-01")))).toEqual([
      "2026-12-20",
      "2027-01-20",
      "2027-02-20",
    ]);
    const before = { ...rent, endDate: "2027-02-19" as LocalDate };
    expect(expandRecurrence(before, makeRange("2026-12-01", "2028-01-01"))).toHaveLength(2);
  });

  it("every K months keeps the phase anchored at the start month", () => {
    const rule: RecurrenceRule<null> = {
      id: "q",
      frequency: { kind: "monthly", dayOfMonth: 10, intervalMonths: 3 },
      startDate: "2026-11-05",
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-01-01", "2027-12-31")))).toEqual([
      "2026-11-10",
      "2027-02-10",
      "2027-05-10",
      "2027-08-10",
      "2027-11-10",
    ]);
    // Range starting far in the future yields the same phase.
    expect(dates(expandRecurrence(rule, makeRange("2030-01-01", "2030-12-31")))).toEqual([
      "2030-02-10",
      "2030-05-10",
      "2030-08-10",
      "2030-11-10",
    ]);
  });

  it("every 2 months from day 31 clamps per target month", () => {
    const rule: RecurrenceRule<null> = {
      id: "b",
      frequency: { kind: "monthly", dayOfMonth: 31, intervalMonths: 2 },
      startDate: "2026-12-31",
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-01", "2027-07-01")))).toEqual([
      "2026-12-31",
      "2027-02-28",
      "2027-04-30",
      "2027-06-30",
    ]);
  });

  it("returns [] for ranges before start, after end, or empty", () => {
    expect(expandRecurrence(rent, makeRange("2026-01-01", "2026-12-01"))).toEqual([]);
    expect(
      expandRecurrence({ ...rent, endDate: "2027-01-01" }, makeRange("2027-02-01", "2027-06-01")),
    ).toEqual([]);
    expect(expandRecurrence(rent, { start: "2027-01-01", endExclusive: "2027-01-01" })).toEqual([]);
  });

  it("is deterministic and does not mutate the rule", () => {
    const frozen = Object.freeze({
      ...rent,
      payload: Object.freeze({ ...rent.payload }),
      exceptions: Object.freeze([
        Object.freeze({ originalDate: "2027-01-20" as LocalDate, kind: "skip" as const }),
      ]),
    });
    const snapshot = structuredClone(frozen);
    const a = expandRecurrence(frozen, makeRange("2026-12-01", "2027-06-01"));
    const b = expandRecurrence(frozen, makeRange("2026-12-01", "2027-06-01"));
    expect(a).toEqual(b);
    expect(frozen).toEqual(snapshot);
    // Payloads are fresh copies: mutating output never touches the rule.
    (a[0]!.payload as { label: string }).label = "changed";
    expect(frozen.payload.label).toBe("Tiền nhà");
  });

  it("throws on absurd ranges instead of looping forever", () => {
    const daily: RecurrenceRule<null> = {
      id: "w",
      frequency: { kind: "weekly", weekday: 1 },
      startDate: "2000-01-01",
      payload: null,
    };
    expect(() => expandRecurrence(daily, makeRange("2000-01-01", "2200-01-01"))).toThrow(
      PlanningInputError,
    );
  });
});

describe("expandRecurrence · weekly and yearly", () => {
  it("weekly on a weekday (ISO)", () => {
    const rule: RecurrenceRule<null> = {
      id: "gym",
      frequency: { kind: "weekly", weekday: 5 }, // Friday
      startDate: "2026-12-13", // Sunday
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-01", "2027-01-02")))).toEqual([
      "2026-12-18",
      "2026-12-25",
      "2027-01-01",
    ]);
  });

  it("weekly on the start weekday includes the start date", () => {
    const rule: RecurrenceRule<null> = {
      id: "m",
      frequency: { kind: "weekly", weekday: 1 },
      startDate: "2026-12-14", // Monday
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-14", "2026-12-22")))).toEqual([
      "2026-12-14",
      "2026-12-21",
    ]);
  });

  it("weekly before the start weekday in the anchor week starts next week", () => {
    const rule: RecurrenceRule<null> = {
      id: "m",
      frequency: { kind: "weekly", weekday: 1 },
      startDate: "2026-12-16", // Wednesday
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-01", "2026-12-29")))).toEqual([
      "2026-12-21",
      "2026-12-28",
    ]);
  });

  it("every 2 weeks keeps the phase from the anchor week", () => {
    const rule: RecurrenceRule<null> = {
      id: "bi",
      frequency: { kind: "weekly", weekday: 3, intervalWeeks: 2 },
      startDate: "2026-12-02", // Wednesday
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-10", "2027-01-31")))).toEqual([
      "2026-12-16",
      "2026-12-30",
      "2027-01-13",
      "2027-01-27",
    ]);
  });

  it("yearly on 29/02 lands on 28/02 in common years", () => {
    const rule: RecurrenceRule<null> = {
      id: "y",
      frequency: { kind: "yearly", month: 2, dayOfMonth: 29 },
      startDate: "2026-01-01",
      payload: null,
    };
    const occ = expandRecurrence(rule, makeRange("2026-01-01", "2029-01-01"));
    expect(dates(occ)).toEqual(["2026-02-28", "2027-02-28", "2028-02-29"]);
    expect(occ.map((o) => o.clamped)).toEqual([true, true, false]);
  });

  it("yearly crossing year boundary in the range", () => {
    const rule: RecurrenceRule<null> = {
      id: "ins",
      frequency: { kind: "yearly", month: 1, dayOfMonth: 5 },
      startDate: "2026-06-01",
      payload: null,
    };
    expect(dates(expandRecurrence(rule, makeRange("2026-12-01", "2027-02-01")))).toEqual([
      "2027-01-05",
    ]);
  });
});

describe("validation", () => {
  const bad = (frequency: RecurrenceRule<null>["frequency"]): RecurrenceRule<null> => ({
    id: "x",
    frequency,
    startDate: "2026-12-01",
    payload: null,
  });
  const range = makeRange("2026-12-01", "2027-01-01");
  it.each([
    bad({ kind: "monthly", dayOfMonth: 0 }),
    bad({ kind: "monthly", dayOfMonth: 32 }),
    bad({ kind: "monthly", dayOfMonth: 10, intervalMonths: 0 }),
    bad({ kind: "monthly", dayOfMonth: 1.5 }),
    bad({ kind: "weekly", weekday: 0 }),
    bad({ kind: "weekly", weekday: 8 }),
    bad({ kind: "weekly", weekday: 1, intervalWeeks: 0 }),
    bad({ kind: "yearly", month: 13, dayOfMonth: 1 }),
    bad({ kind: "yearly", month: 4, dayOfMonth: 31 }),
  ])("rejects invalid frequency %#", (rule) => {
    expect(() => expandRecurrence(rule, range)).toThrow(PlanningInputError);
  });

  it("rejects endDate before startDate, bad dates and duplicate exceptions", () => {
    expect(() => expandRecurrence({ ...rent, endDate: "2026-11-30" }, range)).toThrow(
      PlanningInputError,
    );
    expect(() =>
      expandRecurrence({ ...rent, startDate: "2026-02-30" as LocalDate }, range),
    ).toThrow(PlanningInputError);
    expect(() =>
      expandRecurrence(
        {
          ...rent,
          exceptions: [
            { originalDate: "2026-12-20", kind: "skip" },
            { originalDate: "2026-12-20", kind: "modify", date: "2026-12-21" },
          ],
        },
        range,
      ),
    ).toThrow(PlanningInputError);
  });
});

describe("one-off exceptions", () => {
  const range = makeRange("2026-12-01", "2027-04-01");

  it("skip keeps a trace with the original key and leaves the rest untouched", () => {
    const rule = upsertException(rent, { originalDate: "2027-01-20", kind: "skip" });
    const occ = expandRecurrence(rule, range);
    expect(occ.map((o) => [o.date, o.status, o.active])).toEqual([
      ["2026-12-20", "scheduled", true],
      ["2027-01-20", "skipped", false],
      ["2027-02-20", "scheduled", true],
      ["2027-03-20", "scheduled", true],
    ]);
    expect(rent.exceptions).toBeUndefined();
  });

  it("modify changes date/payload of one occurrence and keeps its key", () => {
    const rule = upsertException(rent, {
      originalDate: "2027-01-20",
      kind: "modify",
      date: "2027-01-22",
      patch: { amount: yen(62000) },
    });
    const occ = expandRecurrence(rule, range);
    const jan = occ.find((o) => o.originalDate === "2027-01-20")!;
    expect(jan).toMatchObject({
      key: "rent:2027-01-20",
      date: "2027-01-22",
      status: "modified",
      payload: { amount: 62000, accountId: "bank", label: "Tiền nhà" },
    });
    expect(
      occ.filter((o) => o.status === "scheduled").every((o) => o.payload.amount === 60000),
    ).toBe(true);
  });

  it("a modified occurrence moved into the range appears; moved out disappears", () => {
    const rule = upsertException(rent, {
      originalDate: "2027-01-20",
      kind: "modify",
      date: "2027-02-02",
    });
    expect(dates(expandRecurrence(rule, makeRange("2027-02-01", "2027-02-10")))).toEqual([
      "2027-02-02",
    ]);
    expect(expandRecurrence(rule, makeRange("2027-01-15", "2027-01-25"))).toEqual([]);
  });

  it("output is sorted by effective date even when a modification reorders", () => {
    const rule = upsertException(rent, {
      originalDate: "2027-01-20",
      kind: "modify",
      date: "2027-02-25",
    });
    const occ = expandRecurrence(rule, range);
    expect(occ.map((o) => o.originalDate)).toEqual([
      "2026-12-20",
      "2027-02-20",
      "2027-01-20",
      "2027-03-20",
    ]);
  });

  it("upsert replaces, removeException restores the original schedule", () => {
    let rule = upsertException(rent, { originalDate: "2027-01-20", kind: "skip" });
    rule = upsertException(rule, {
      originalDate: "2027-01-20",
      kind: "modify",
      date: "2027-01-21",
    });
    expect(rule.exceptions).toHaveLength(1);
    rule = removeException(rule, "2027-01-20");
    expect(expandRecurrence(rule, range).every((o) => o.status === "scheduled")).toBe(true);
  });

  it("upsert refuses dates that are not occurrences", () => {
    expect(() => upsertException(rent, { originalDate: "2027-01-21", kind: "skip" })).toThrow(
      PlanningInputError,
    );
  });

  it("stale exceptions are ignored by expand and reported by findOrphanExceptions", () => {
    const rule: RecurrenceRule<Bill> = {
      ...rent,
      exceptions: [{ originalDate: "2027-01-21", kind: "skip" }],
    };
    expect(expandRecurrence(rule, range).every((o) => o.active)).toBe(true);
    expect(findOrphanExceptions(rule)).toEqual([{ originalDate: "2027-01-21", kind: "skip" }]);
  });
});

describe("pause / resume", () => {
  const range = makeRange("2026-12-01", "2027-05-01");
  it("paused occurrences are inactive; resume restores from the given date", () => {
    let rule = pauseRule(rent, "2027-01-01");
    expect(expandRecurrence(rule, range).map((o) => o.status)).toEqual([
      "scheduled",
      "paused",
      "paused",
      "paused",
      "paused",
    ]);
    expect(pauseRule(rule, "2027-02-01")).toBe(rule);
    rule = resumeRule(rule, "2027-03-01");
    expect(expandRecurrence(rule, range).map((o) => o.status)).toEqual([
      "scheduled",
      "paused",
      "paused",
      "scheduled",
      "scheduled",
    ]);
  });

  it("resuming on or before the pause start removes the pause", () => {
    const rule = resumeRule(pauseRule(rent, "2027-01-01"), "2027-01-01");
    expect(rule.pauses).toEqual([]);
  });

  it("skip wins over pause; pause wins over modify", () => {
    let rule = upsertException(rent, { originalDate: "2027-01-20", kind: "skip" });
    rule = upsertException(rule, {
      originalDate: "2027-02-20",
      kind: "modify",
      date: "2027-02-21",
    });
    rule = pauseRule(rule, "2027-01-01");
    const occ = expandRecurrence(rule, range);
    expect(occ.find((o) => o.originalDate === "2027-01-20")?.status).toBe("skipped");
    const feb = occ.find((o) => o.originalDate === "2027-02-20")!;
    expect(feb.status).toBe("paused");
    expect(feb.date).toBe("2027-02-20");
  });
});

describe("previewOccurrences", () => {
  it("returns the first three active occurrences from a date", () => {
    const rule = upsertException(rent, { originalDate: "2026-12-20", kind: "skip" });
    expect(dates(previewOccurrences(rule, "2026-12-13"))).toEqual([
      "2027-01-20",
      "2027-02-20",
      "2027-03-20",
    ]);
  });

  it("returns fewer when the schedule ends", () => {
    expect(dates(previewOccurrences({ ...rent, endDate: "2027-01-31" }, "2026-12-01", 3))).toEqual([
      "2026-12-20",
      "2027-01-20",
    ]);
  });

  it("finds sparse yearly occurrences", () => {
    const rule: RecurrenceRule<null> = {
      id: "y",
      frequency: { kind: "yearly", month: 3, dayOfMonth: 1 },
      startDate: "2026-12-01",
      payload: null,
    };
    expect(dates(previewOccurrences(rule, "2026-12-13", 3))).toEqual([
      "2027-03-01",
      "2028-03-01",
      "2029-03-01",
    ]);
  });
});

describe("splitRecurrence (sửa cả chuỗi từ một mốc)", () => {
  const range = makeRange("2026-12-01", "2027-06-01");

  it("ends the old series before the pivot and starts a new one at the pivot", () => {
    const split = splitRecurrence(rent, "2027-02-20", {
      newRuleId: "rent-v2",
      payloadPatch: { amount: yen(65000) },
    });
    expect(split.head?.endDate).toBe("2027-02-19");
    expect(split.tail).toMatchObject({ id: "rent-v2", startDate: "2027-02-20" });
    const all = expandRecurrences<Bill>([split.head!, split.tail], range);
    expect(all.map((o) => [o.key, o.payload.amount])).toEqual([
      ["rent:2026-12-20", 60000],
      ["rent:2027-01-20", 60000],
      ["rent-v2:2027-02-20", 65000],
      ["rent-v2:2027-03-20", 65000],
      ["rent-v2:2027-04-20", 65000],
      ["rent-v2:2027-05-20", 65000],
    ]);
    // Original rule untouched.
    expect(rent.endDate).toBeUndefined();
    expect(rent.payload.amount).toBe(60000);
  });

  it("keys before the pivot are unchanged (planned items stay idempotent)", () => {
    const before = expandRecurrence(rent, makeRange("2026-12-01", "2027-02-20")).map((o) => o.key);
    const split = splitRecurrence(rent, "2027-02-20", { newRuleId: "v2" });
    expect(expandRecurrence(split.head!, range).map((o) => o.key)).toEqual(before);
  });

  it("splitting at the first occurrence replaces the whole series", () => {
    const split = splitRecurrence(rent, "2026-12-20", { newRuleId: "v2" });
    expect(split.head).toBeNull();
    expect(split.tail.startDate).toBe("2026-12-20");
  });

  it("carries aligned exceptions and reports orphaned ones when the day changes", () => {
    let rule = upsertException(rent, { originalDate: "2027-01-20", kind: "skip" });
    rule = upsertException(rule, {
      originalDate: "2027-03-20",
      kind: "modify",
      patch: { amount: yen(1) },
    });
    rule = upsertException(rule, { originalDate: "2027-04-20", kind: "skip" });

    const sameDay = splitRecurrence(rule, "2027-02-20", { newRuleId: "v2" });
    expect(sameDay.head?.exceptions).toEqual([{ originalDate: "2027-01-20", kind: "skip" }]);
    expect(sameDay.carriedExceptions.map((e) => e.originalDate)).toEqual([
      "2027-03-20",
      "2027-04-20",
    ]);
    expect(sameDay.orphanedExceptions).toEqual([]);

    const newDay = splitRecurrence(rule, "2027-02-20", {
      newRuleId: "v3",
      frequency: { kind: "monthly", dayOfMonth: 25 },
    });
    expect(newDay.carriedExceptions).toEqual([]);
    expect(newDay.orphanedExceptions.map((e) => e.originalDate)).toEqual([
      "2027-03-20",
      "2027-04-20",
    ]);
    expect(dates(expandRecurrence(newDay.tail, range))).toEqual([
      "2027-02-25",
      "2027-03-25",
      "2027-04-25",
      "2027-05-25",
    ]);
  });

  it("returns before/after previews for the confirmation screen", () => {
    const split = splitRecurrence(
      rent,
      "2027-03-20",
      { newRuleId: "v2", endDate: "2027-04-30" },
      range,
    );
    expect(dates(split.before!)).toEqual(["2027-03-20", "2027-04-20", "2027-05-20"]);
    expect(dates(split.after!)).toEqual(["2027-03-20", "2027-04-20"]);
  });

  it("rejects a pivot that is not an occurrence or reusing the rule id", () => {
    expect(() => splitRecurrence(rent, "2027-02-21", { newRuleId: "v2" })).toThrow(
      PlanningInputError,
    );
    expect(() => splitRecurrence(rent, "2027-02-20", { newRuleId: "rent" })).toThrow(
      PlanningInputError,
    );
  });
});

describe("keys and helpers", () => {
  it("occurrenceKey is ruleId:originalDate", () => {
    expect(occurrenceKey("abc", "2026-12-20")).toBe("abc:2026-12-20");
  });

  it("isOccurrenceDate honours clamping and bounds", () => {
    const r31: RecurrenceRule<null> = {
      id: "r",
      frequency: { kind: "monthly", dayOfMonth: 31 },
      startDate: "2027-01-01",
      endDate: "2027-12-31",
      payload: null,
    };
    expect(isOccurrenceDate(r31, "2027-02-28")).toBe(true);
    expect(isOccurrenceDate(r31, "2027-02-27")).toBe(false);
    expect(isOccurrenceDate(r31, "2028-01-31")).toBe(false);
  });

  it("expandRecurrences merges several rules deterministically", () => {
    const salary: RecurrenceRule<Bill> = {
      id: "salary",
      frequency: { kind: "monthly", dayOfMonth: 20 },
      startDate: "2026-12-01",
      payload: { amount: yen(250000), accountId: "bank", label: "Lương" },
    };
    const occ = expandRecurrences([salary, rent], makeRange("2026-12-01", "2027-01-01"));
    expect(occ.map((o) => o.key)).toEqual(["rent:2026-12-20", "salary:2026-12-20"]);
  });
});

describe("expandRecurrence · payday shifted to previous JP business day (#33)", () => {
  const salary: RecurrenceRule<Bill> = {
    id: "salary",
    frequency: { kind: "monthly", dayOfMonth: 25, businessDayShift: "previous_jp" },
    startDate: "2026-09-01",
    payload: { amount: yen(280000), accountId: "bank", label: "Lương" },
  };

  it("moves the effective date, keeps the key on the original payday", () => {
    const occ = expandRecurrence(salary, makeRange("2026-10-01", "2027-02-01"));
    // 25/10/2026 Chủ nhật → 23/10; 25/11 thứ Tư; 25/12 thứ Sáu; 25/01/2027 thứ Hai.
    expect(dates(occ)).toEqual(["2026-10-23", "2026-11-25", "2026-12-25", "2027-01-25"]);
    expect(occ[0]).toMatchObject({
      key: "salary:2026-10-25",
      originalDate: "2026-10-25",
      date: "2026-10-23",
      status: "scheduled",
    });
  });

  it("an occurrence whose payday is just after the range but arrives inside it is included", () => {
    expect(dates(expandRecurrence(salary, makeRange("2026-10-01", "2026-10-24")))).toEqual([
      "2026-10-23",
    ]);
    expect(expandRecurrence(salary, makeRange("2026-10-24", "2026-11-01"))).toEqual([]);
  });

  it("an explicit per-occurrence date still wins", () => {
    const moved = upsertException(salary, {
      originalDate: "2026-10-25",
      kind: "modify",
      date: "2026-10-26",
    });
    expect(dates(expandRecurrence(moved, makeRange("2026-10-01", "2026-11-01")))).toEqual([
      "2026-10-26",
    ]);
  });

  it("without the flag the date stays on the payday", () => {
    const plain = { ...salary, frequency: { kind: "monthly" as const, dayOfMonth: 25 } };
    expect(dates(expandRecurrence(plain, makeRange("2026-10-01", "2026-11-01")))).toEqual([
      "2026-10-25",
    ]);
  });
});
