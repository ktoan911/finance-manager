import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { dependentCsv, dependentReminders, dependentYear, needsMinimum } from "./dependents";

const d = (s: string) => s as LocalDate;
const fmt = (n: number) => `¥${n}`;
const people = [
  { id: "bo", name: "Bố", birthYear: 1968 },
  { id: "em", name: "Em", birthYear: 2000 },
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
      shortJpy: 130_000,
      age: 58,
      needsMinimum: true,
    });
    expect(dy.people[1]).toMatchObject({ totalJpy: 0, shortJpy: 0, needsMinimum: false });
    expect(dy.unassigned).toEqual({ count: 2, totalJpy: 70_000 });
    expect(dependentReminders(dy, d("2026-08-01"), fmt)).toEqual([]);
    const notes = dependentReminders(dy, d("2026-09-01"), fmt);
    expect(notes[0]).toContain("Bố");
    expect(notes[0]).toContain("¥130000");
    expect(notes[1]).toContain("2 lần gửi");
    const csv = dependentCsv(dy, new Map([["b", { service: "DCOM", receivedVnd: 24_000_000 }]]));
    expect(csv.split("\n")[1]).toBe("2026-01-16,Bố,150000,DCOM,24000000");
    expect(csv).toContain("Tổng,Bố,250000,2 lần,");
  });
});
