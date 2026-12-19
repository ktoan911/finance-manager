import { describe, expect, it } from "vitest";
import {
  JP_HOLIDAYS,
  computeJpHolidays,
  isJpBankHoliday,
  isoWeekday,
  previousJpBusinessDay,
  salaryArrivalDate,
  type LocalDate,
} from "./index";

const d = (s: string) => s as LocalDate;

describe("JP business days (#33)", () => {
  it("holiday table: substitute holidays follow a Sunday holiday", () => {
    expect(isoWeekday(d("2026-05-03"))).toBe(7);
    expect(JP_HOLIDAYS.get(d("2026-05-06"))).toBe("休日");
    expect(isoWeekday(d("2027-03-21"))).toBe(7);
    expect(JP_HOLIDAYS.has(d("2027-03-22"))).toBe(true);
    // Silver Week 2026: 21 (敬老) – 22 (国民の休日) – 23 (秋分).
    expect(["2026-09-21", "2026-09-22", "2026-09-23"].every((x) => JP_HOLIDAYS.has(d(x)))).toBe(
      true,
    );
  });

  it("weekends, holidays and year-end bank closures are non-business days", () => {
    expect(isJpBankHoliday(d("2026-10-24"))).toBe(true); // thứ Bảy
    expect(isJpBankHoliday(d("2026-10-25"))).toBe(true); // Chủ nhật
    expect(isJpBankHoliday(d("2026-11-23"))).toBe(true); // 勤労感謝の日 (thứ Hai)
    expect(isJpBankHoliday(d("2026-12-31"))).toBe(true);
    expect(isJpBankHoliday(d("2027-01-04"))).toBe(false);
    expect(isJpBankHoliday(d("2026-12-25"))).toBe(false);
  });

  it("previous business day skips weekends and holiday chains", () => {
    expect(previousJpBusinessDay(d("2026-10-25"))).toBe("2026-10-23");
    expect(previousJpBusinessDay(d("2026-12-25"))).toBe("2026-12-25");
    // Tuần lễ Vàng 2026: 2–6/5 nghỉ liền (thứ Bảy → thứ Tư) → thứ Sáu 1/5.
    expect(previousJpBusinessDay(d("2026-05-06"))).toBe("2026-05-01");
    // 23/9/2026 (thu phân) → 18/9 (thứ Sáu) vì 19–23 đều nghỉ.
    expect(previousJpBusinessDay(d("2026-09-23"))).toBe("2026-09-18");
    // Đầu năm: 3/1/2027 (Chủ nhật) → 30/12/2026.
    expect(previousJpBusinessDay(d("2027-01-03"))).toBe("2026-12-30");
  });

  it("D46: outside 2026–2028 holidays are computed by law (no longer weekends only)", () => {
    // 2029-01-08 là 成人の日 (thứ Hai thứ hai của tháng 1) ⇒ lùi về thứ Sáu 05/01 (03/01 là ngày nghỉ NH).
    expect(previousJpBusinessDay(d("2029-01-08"))).toBe("2029-01-05");
    expect(previousJpBusinessDay(d("2029-03-25"))).toBe("2029-03-23");
  });

  it("salaryArrivalDate is identity when the setting is off", () => {
    expect(salaryArrivalDate(d("2026-10-25"), false)).toBe("2026-10-25");
    expect(salaryArrivalDate(d("2026-10-25"), true)).toBe("2026-10-23");
  });
});

describe("D46: ngày lễ tính theo luật cho năm ngoài bảng", () => {
  it("khớp đúng bảng chính thức 2026–2028", () => {
    for (const y of [2026, 2027, 2028]) {
      const official = [...JP_HOLIDAYS.keys()].filter((k) => k.startsWith(String(y))).sort();
      expect([...computeJpHolidays(y).keys()].sort()).toEqual(official);
    }
  });

  it("năm 2029–2030: Happy Monday, xuân/thu phân, 振替休日, 国民の休日", () => {
    const h29 = computeJpHolidays(2029);
    expect(h29.get(d("2029-09-23"))).toBe("秋分の日"); // Chủ nhật
    expect(h29.get(d("2029-09-24"))).toBe("休日"); // nghỉ bù
    expect(h29.get(d("2029-01-08"))).toBe("成人の日");
    const h30 = computeJpHolidays(2030);
    expect(h30.get(d("2030-05-06"))).toBe("休日"); // 05-05 Chủ nhật
    expect(isJpBankHoliday(d("2030-03-20"))).toBe(true);
    expect(isJpBankHoliday(d("2030-03-19"))).toBe(false);
  });
});
