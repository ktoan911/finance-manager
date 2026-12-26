import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  EMPTY_DOCS,
  dependentCsv,
  dependentGroup,
  dependentReminders,
  dependentYear,
  needsMinimum,
  plannedRecipientFor,
  recipientPlan,
} from "./dependents";

const d = (s: string) => s as LocalDate;
const fmt = (n: number) => `¥${n}`;
const people = [
  { id: "bo", name: "Bố", birthYear: 1968, docs: EMPTY_DOCS },
  { id: "em", name: "Em", birthYear: 2000, docs: EMPTY_DOCS },
];

describe("D58: 扶養控除 38 man/người", () => {
  it("30–69 tuổi (tính tới 31/12) mới cần mức 38 man; không rõ năm sinh thì coi như cần", () => {
    expect(needsMinimum({ birthYear: 1968 }, 2026)).toBe(true);
    expect(needsMinimum({ birthYear: 2000 }, 2026)).toBe(false);
    expect(needsMinimum({ birthYear: 1956 }, 2026)).toBe(false);
    expect(needsMinimum({ birthYear: 1957 }, 2026)).toBe(true);
    expect(needsMinimum({ birthYear: null }, 2026)).toBe(true);
  });

  it("cộng theo từng người trong năm; lần chưa gán tách riêng; nhắc từ tháng 9", () => {
    const sends = [
      { id: "a", date: d("2025-12-16"), amount: 150_000, recipientId: "bo" },
      { id: "b", date: d("2026-01-16"), amount: 150_000, recipientId: "bo" },
      { id: "c", date: d("2026-02-16"), amount: 100_000, recipientId: "bo" },
      { id: "x", date: d("2026-03-16"), amount: 50_000, recipientId: null },
      { id: "y", date: d("2026-04-16"), amount: 20_000, recipientId: "da-xoa" },
    ];
    const dy = dependentYear(sends, people, 2026);
    expect(dy.people[0]).toMatchObject({
      totalJpy: 250_000,
      count: 2,
      first: "2026-01-16",
      last: "2026-02-16",
      shortJpy: 135_000,
      targetJpy: 385_000,
      age: 58,
      needsMinimum: true,
    });
    expect(dy.people[1]).toMatchObject({ totalJpy: 0, shortJpy: 0, needsMinimum: false });
    expect(dy.unassigned).toEqual({ count: 2, totalJpy: 70_000 });
    expect(dependentReminders(dy, d("2026-08-01"), fmt)).toEqual([]);
    const notes = dependentReminders(dy, d("2026-09-01"), fmt);
    expect(notes[0]).toContain("Bố");
    expect(notes[0]).toContain("¥135000");
    expect(notes[1]).toContain("chưa có lần gửi nào cho Em");
    expect(notes[2]).toContain("2 lần gửi");
    const csv = dependentCsv(dy, new Map([["b", { service: "DCOM", receivedVnd: 24_000_000 }]]));
    expect(csv.split("\n")[1]).toBe("2026-01-16,Bố,150000,DCOM,24000000,");
    expect(csv).toContain("Tổng (生計を一にする事実),Bố,250000,2 lần,,");
  });
});

describe("D59: nhóm tuổi, quy định 2028, lịch người nhận", () => {
  it("nhóm tuổi và mức lợi; công tắc 2028 đòi 38 man cho mọi người từ 16 tuổi", () => {
    expect(dependentGroup(2007, 2027)).toBe("young"); // 20 tuổi
    expect(dependentGroup(1996, 2027)).toBe("core"); // 31 tuổi
    expect(dependentGroup(1950, 2027)).toBe("elder");
    expect(dependentGroup(2012, 2027)).toBe("under16");
    expect(dependentGroup(2010, 2027)).toBe("general"); // 17 tuổi
    expect(needsMinimum({ birthYear: 2007 }, 2028, { rule2028: true })).toBe(true);
    expect(needsMinimum({ birthYear: 2007 }, 2027, { rule2028: true })).toBe(false);
    expect(needsMinimum({ birthYear: 2015 }, 2028, { rule2028: true })).toBe(false);
  });

  it("bố, mẹ (30–69) và em 19 tuổi: xếp liền 3 tháng cho bố, 3 tháng cho mẹ, 1 tháng cho em, không thêm lệnh", () => {
    const family = [
      { id: "bo", name: "Bố", birthYear: 1970, docs: EMPTY_DOCS },
      { id: "me", name: "Mẹ", birthYear: 1972, docs: EMPTY_DOCS },
      { id: "em", name: "Em", birthYear: 2008, docs: EMPTY_DOCS },
    ];
    const dy = dependentYear([], family, 2027);
    expect(dy.potentialMan).toBe(18.1);
    const plan = recipientPlan(dy, d("2026-12-26"), 150_000, "bo");
    expect(plan.months.map((m) => m.recipientId)).toEqual([
      "bo",
      "bo",
      "bo",
      "me",
      "me",
      "me",
      "em",
      "bo",
      "bo",
      "bo",
      "bo",
      "bo",
    ]);
    expect(plan.extraNeeded).toEqual([]);
    expect(plannedRecipientFor([plan], "2027-04")).toBe("me");
  });

  it("giữa năm: tháng đã gửi giữ nguyên, phần còn thiếu xếp vào tháng còn lại; tháng 12 chỉ khi hết tháng", () => {
    const family = [
      { id: "bo", name: "Bố", birthYear: 1970, docs: EMPTY_DOCS },
      { id: "me", name: "Mẹ", birthYear: 1972, docs: EMPTY_DOCS },
    ];
    const sends = [
      { id: "1", date: d("2027-08-16"), amount: 150_000, recipientId: "bo", receiptOk: true },
      { id: "2", date: d("2027-09-16"), amount: 150_000, recipientId: "bo" },
    ];
    const dy = dependentYear(sends, family, 2027);
    expect(dy.people[0]).toMatchObject({ receiptCount: 1, shortJpy: 85_000, qualified: false });
    const plan = recipientPlan(dy, d("2027-10-01"), 150_000, null);
    expect(plan.months.slice(7).map((m) => [m.status, m.recipientId])).toEqual([
      ["sent", "bo"],
      ["sent", "bo"],
      ["planned", "bo"],
      ["planned", "me"],
      ["planned", "me"],
    ]);
    // Mẹ cần 3 lệnh nhưng chỉ còn 2 tháng ⇒ cần thêm một lệnh riêng.
    expect(plan.extraNeeded).toEqual([{ recipientId: "me", name: "Mẹ", shortJpy: 85_000 }]);
    const notes = dependentReminders(dy, d("2027-12-01"), fmt);
    expect(notes[0]).toContain("đừng để sát 31/12");
  });
});
