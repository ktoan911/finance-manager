import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { countDays, dayInfo, DEFAULT_WORK_CALENDAR as CAL, splitPool } from ".";

const d = (s: string) => s as LocalDate;

describe("D68: lịch đi làm / nghỉ", () => {
  it("cuối tuần, ngày lễ, cuối năm là ngày nghỉ; khoảng ngày riêng thắng, khoảng sau thắng trước", () => {
    expect(dayInfo(CAL, d("2027-01-01"))).toEqual({ kind: "off", reason: "holiday" });
    expect(dayInfo(CAL, d("2027-01-04"))).toEqual({ kind: "work", reason: "workday" });
    expect(dayInfo(CAL, d("2027-01-09"))).toEqual({ kind: "off", reason: "weekly" });
    expect(dayInfo(CAL, d("2027-01-11"))).toEqual({ kind: "off", reason: "holiday" }); // 成人の日
    const cal = {
      ...CAL,
      ranges: [
        { start: d("2027-01-04"), end: d("2027-01-06"), kind: "off" as const },
        { start: d("2027-01-05"), end: d("2027-01-05"), kind: "work" as const },
      ],
    };
    expect(dayInfo(cal, d("2027-01-04")).kind).toBe("off");
    expect(dayInfo(cal, d("2027-01-05")).kind).toBe("work");
    expect(dayInfo({ ...CAL, holidays: false }, d("2027-01-01")).kind).toBe("work"); // thứ Sáu
    expect(countDays(CAL, d("2027-01-04"), d("2027-01-12"))).toEqual({ work: 5, off: 3 });
  });
});

describe("D68: chia quỹ", () => {
  const days = { work: 5, off: 2 };
  it("bình thường: ngày nghỉ gấp đôi ngày đi làm, cộng lại đúng quỹ", () => {
    expect(splitPool(9_000, days, 2)).toEqual({ work: 1_000, off: 2_000 });
  });
  it("hụt quỹ: ngày nghỉ giữ mức cũ, ngày đi làm chịu phần hụt", () => {
    expect(splitPool(7_500, days, 2, { work: 1_000, off: 2_000 })).toEqual({
      work: 700,
      off: 2_000,
    });
  });
  it("hụt nhiều: ngày đi làm giữ nửa mức công bằng, phần còn lại mới cắt ngày nghỉ", () => {
    const r = splitPool(4_500, days, 2, { work: 1_000, off: 2_000 });
    expect(r).toEqual({ work: 250, off: 1_625 });
    expect(r.work * 5 + r.off * 2).toBe(4_500);
  });
  it("có dư: ngày đi làm giữ mức, phần dư dồn hết sang ngày nghỉ (D70)", () => {
    const keep = { work: 1_000, off: 2_000 };
    expect(splitPool(9_600, days, 2, keep)).toEqual({ work: 1_000, off: 2_300 });
    // Đã bị giảm vì tiêu lố rồi mới dư: vẫn dồn sang ngày nghỉ.
    expect(splitPool(8_000, days, 2, { work: 700, off: 2_000 })).toEqual({ work: 700, off: 2_250 });
    // Ngày đi làm không bao giờ dưới nửa mức công bằng của quỹ hiện tại.
    expect(splitPool(9_000, days, 2, { work: 0, off: 0 })).toEqual({ work: 500, off: 3_250 });
    // Không còn ngày nghỉ thì chia cho ngày đi làm.
    expect(splitPool(3_600, { work: 3, off: 0 }, 2, keep).work).toBe(1_200);
  });
  it("chỉ còn một loại ngày, hoặc hết quỹ", () => {
    expect(splitPool(900, { work: 0, off: 3 }, 2).off).toBe(300);
    expect(splitPool(900, { work: 3, off: 0 }, 2, { work: 200, off: 500 })).toEqual({
      work: 300,
      off: 600,
    });
    expect(splitPool(-5, days, 2, { work: 1_000, off: 2_000 })).toEqual({ work: 0, off: 0 });
  });
});
