import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { daysInMonth, makeLocalDate } from "@/domain/dates";
import { dayInfo, DEFAULT_WORK_CALENDAR as CAL } from ".";
import { mergeSheetRanges, parseCalendarSheet, sheetMismatches, sheetRanges } from "./from-sheet";

const d = (s: string) => s as LocalDate;
/** Lịch năm mẫu: như mặc định, thêm nghỉ 4–5/1 và 29–30/12. */
const EXTRA = new Set(["2027-01-04", "2027-01-05", "2027-12-29", "2027-12-30"]);
const PRINTED = [14, 10, 9, 9, 13, 8, 10, 10, 10, 11, 10, 11];
const sheetJson = () => ({
  year: 2027,
  months: PRINTED.map((printedOff, i) => ({
    month: i + 1,
    printedOff,
    off: Array.from({ length: daysInMonth(2027, i + 1) }, (_, k) => k + 1).filter((day) => {
      const date = makeLocalDate(2027, i + 1, day);
      return EXTRA.has(date) || dayInfo(CAL, date).kind === "off";
    }),
  })),
});

describe("D69: lịch nghỉ từ ảnh", () => {
  it("lịch cả năm: khớp số in từng tháng, chỉ còn các khoảng khác mặc định", () => {
    const sheet = parseCalendarSheet("```json\n" + JSON.stringify(sheetJson()) + "\n```")!;
    expect(sheetMismatches(sheet)).toEqual([]);
    expect(sheet.months.reduce((t, m) => t + m.off.length, 0)).toBe(125);
    expect(sheetRanges(CAL, sheet)).toEqual([
      { start: "2027-01-04", end: "2027-01-05", kind: "off" },
      { start: "2027-12-29", end: "2027-12-30", kind: "off" },
    ]);
  });

  it("đọc sót ngày thì báo tháng lệch; ngày lễ vẫn đi làm thành khoảng đi làm", () => {
    const json = sheetJson();
    json.months[1]!.off = json.months[1]!.off.filter((x) => x !== 11);
    const sheet = parseCalendarSheet(JSON.stringify(json))!;
    expect(sheetMismatches(sheet)).toEqual([{ month: 2, read: 9, printed: 10 }]);
    expect(sheetRanges(CAL, sheet)).toContainEqual({
      start: "2027-02-11",
      end: "2027-02-11",
      kind: "work",
    });
  });

  it("JSON hỏng, thiếu năm hoặc ngày không có thật thì bỏ", () => {
    for (const raw of [
      "không đọc được",
      "{",
      '{"months":[]}',
      '{"year":2027,"months":[]}',
      '{"year":2027,"months":[{"month":2,"off":[30]}]}',
      '{"year":2027,"months":[{"month":13,"off":[1]}]}',
    ])
      expect(parseCalendarSheet(raw), raw).toBeNull();
  });

  it("nghỉ phép tự thêm vẫn thắng lịch công ty; đọc lại cùng ảnh không thêm trùng", () => {
    const mine = {
      ...CAL,
      ranges: [{ start: d("2027-01-05"), end: d("2027-01-05"), kind: "work" as const }],
    };
    const sheet = [{ start: d("2027-01-04"), end: d("2027-01-05"), kind: "off" as const }];
    const merged = mergeSheetRanges(mine, sheet);
    expect(dayInfo(merged, d("2027-01-04")).kind).toBe("off");
    expect(dayInfo(merged, d("2027-01-05")).kind).toBe("work");
    expect(mergeSheetRanges(merged, sheet).ranges).toHaveLength(2);
  });
});
