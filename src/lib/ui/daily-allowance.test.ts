import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { DEFAULT_WORK_CALENDAR } from "@/domain/work-calendar";
import { todayAllowance } from "./daily-allowance";

const d = (s: string) => s as LocalDate;

let seq = 0;
const line = (group: string | null, remaining: number, id = `c${++seq}`) => ({
  category: { id, spendingGroup: group },
  remaining,
});
const none = new Map<string, number>();
/** Mọi ngày như nhau: kiểm phần quỹ, kẹp tiền, làm tròn của D47. */
const EVEN = { restWeekdays: [], holidays: false, offRatio: 1, ranges: [] };

describe("todayAllowance (D47)", () => {
  const base = {
    today: d("2026-12-13"),
    endExclusive: d("2026-12-25"),
    currency: "JPY" as const,
    calendar: EVEN,
  };

  it("chưa tiêu gì: chia phần còn lại không cố định cho số ngày còn lại (tính cả hôm nay)", () => {
    const r = todayAllowance({
      ...base,
      lines: [line("fixed", 50_000), line("flexible", 20_000), line("essential", 17_000)],
      spentToday: none,
      available: 600_000,
    });
    expect(r.days).toBe(12);
    expect(r.poolStart).toBe(37_000);
    expect(r.todayBudget).toBe(3_080);
    expect(r.spentToday).toBe(0);
    expect(r.leftToday).toBe(3_080);
    expect(r.fromTomorrow?.work).toBe(3_360); // 37.000 ÷ 11, làm tròn xuống 10
    expect(r.basis).toBe("budget");
  });

  it("tiêu trong ngày: số còn lại hôm nay giảm đúng bằng số vừa tiêu, mức hôm nay giữ nguyên", () => {
    const food = line("flexible", 36_000 - 1_200, "food");
    const r = todayAllowance({
      ...base,
      lines: [food, line("fixed", 50_000, "rent")],
      spentToday: new Map([
        ["food", 1_200],
        ["rent", 80_000], // khoản cố định không tính vào chi tiêu theo ngày
      ]),
      available: 500_000,
    });
    expect(r.todayBudget).toBe(3_000);
    expect(r.spentToday).toBe(1_200);
    expect(r.leftToday).toBe(1_800);
    expect(r.fromTomorrow?.work).toBe(3_160); // 34.800 ÷ 11
  });

  it("tiêu quá mức hôm nay: còn lại âm và các ngày sau giảm", () => {
    const r = todayAllowance({
      ...base,
      lines: [line("flexible", 36_000 - 5_000, "food")],
      spentToday: new Map([["food", 5_000]]),
      available: 500_000,
    });
    expect(r.leftToday).toBe(-2_000);
    expect(r.fromTomorrow?.work).toBe(2_810);
  });

  it("danh mục vượt (còn lại âm) trừ vào quỹ chung của các ngày sau (D68)", () => {
    const r = todayAllowance({
      ...base,
      lines: [line("flexible", -11_500), line(null, 12_000)],
      spentToday: none,
      available: 600_000,
    });
    expect(r.poolStart).toBe(500);
  });

  it("kẹp theo tiền khả dụng khi tiền thật ít hơn ngân sách", () => {
    const r = todayAllowance({
      ...base,
      lines: [line("flexible", 50_000)],
      spentToday: none,
      available: 12_000,
    });
    expect(r.poolStart).toBe(12_000);
    expect(r.limitedByCash).toBe(true);
    const broke = todayAllowance({
      ...base,
      lines: [line("flexible", 5)],
      spentToday: none,
      available: -100,
    });
    expect(broke.todayBudget).toBe(0);
    expect(broke.fromTomorrow?.work).toBe(0);
  });

  it("chưa có ngân sách: tính theo tiền khả dụng, mọi khoản chi hôm nay đều tính; VND làm tròn 1.000", () => {
    const r = todayAllowance({
      ...base,
      currency: "VND",
      lines: null,
      spentToday: new Map([["x", 345_678]]),
      available: 12_000_000,
    });
    expect(r.basis).toBe("cash");
    expect(r.poolStart).toBe(12_345_678);
    expect(r.todayBudget).toBe(1_028_000);
    expect(r.leftToday).toBe(1_028_000 - 345_678);
  });

  it("ngày cuối kỳ: chia cho 1 ngày, không có mức từ mai", () => {
    const r = todayAllowance({
      ...base,
      today: d("2026-12-24"),
      lines: [line("flexible", 3_000)],
      spentToday: none,
      available: 9_000,
    });
    expect(r.days).toBe(1);
    expect(r.todayBudget).toBe(3_000);
    expect(r.fromTomorrow).toBeNull();
  });
});

describe("todayAllowance theo lịch đi làm/nghỉ (D68)", () => {
  // Kỳ 04/01 (T2) – 17/01 (CN) 2027: nghỉ 9, 10, 11 (lễ), 16, 17 ⇒ 9 ngày làm + 5 ngày nghỉ = 19 phần.
  const run = (today: string, spends: [string, number][], limit = 19_000) => {
    const spent = spends.reduce((t, [, n]) => t + n, 0);
    return todayAllowance({
      lines: [line("flexible", limit - spent, "food")],
      spentToday: new Map([
        ["food", spends.filter(([x]) => x === today).reduce((t, [, n]) => t + n, 0)],
      ]),
      available: 900_000,
      today: d(today),
      endExclusive: d("2027-01-18"),
      currency: "JPY",
      calendar: DEFAULT_WORK_CALENDAR,
      periodStart: d("2027-01-04"),
      spentByDay: spends.map(([date, amount]) => ({ date: d(date), categoryId: "food", amount })),
    });
  };

  it("ngày nghỉ gấp đôi ngày đi làm", () => {
    const r = run("2027-01-04", []);
    expect(r).toMatchObject({ dayKind: "work", todayBudget: 1_000, workdaysReduced: false });
    const asPlanned: [string, number][] = [4, 5, 6, 7, 8].map((n) => [`2027-01-0${n}`, 1_000]);
    expect(run("2027-01-09", asPlanned)).toMatchObject({ dayKind: "off", todayBudget: 2_000 });
  });

  it("hôm nay tiêu lố: từ mai ngày nghỉ giữ 2.000, ngày đi làm giảm", () => {
    const r = run("2027-01-04", [["2027-01-04", 3_400]]);
    expect(r.leftToday).toBe(-2_400);
    expect(r.fromTomorrow).toMatchObject({ work: 700, off: 2_000, workDays: 8, offDays: 5 });
    expect(r.fromTomorrow!.days[4]).toMatchObject({ date: "2027-01-09", kind: "off" });
    expect(r.workdaysReduced).toBe(true);
  });

  it("những ngày sau vẫn nhớ: ngày nghỉ giữ mức, ngày đi làm còn dư thì dồn sang ngày nghỉ", () => {
    const over: [string, number][] = [["2027-01-04", 3_400]];
    expect(run("2027-01-05", over)).toMatchObject({ todayBudget: 700, daysOffRaised: false });
    // 05/01 không tiêu gì: 700 dư chia cho 5 ngày nghỉ còn lại, ngày đi làm vẫn 700.
    const r = run("2027-01-06", over);
    expect(r).toMatchObject({ todayBudget: 700, daysOffRaised: true, workdaysReduced: true });
    expect(r.fromTomorrow!.days.find((x) => x.kind === "off")!.amount).toBe(2_280); // gồm cả 700 hôm nay chưa tiêu
  });

  it("cả tuần đi làm tiêu ít: cuối tuần được thêm đúng phần dư (D70)", () => {
    const thrifty: [string, number][] = [4, 5, 6, 7, 8].map((n) => [`2027-01-0${n}`, 600]);
    const r = run("2027-01-09", thrifty); // dư 5 × 400 = 2.000 cho 5 ngày nghỉ
    expect(r).toMatchObject({ dayKind: "off", todayBudget: 2_400, daysOffRaised: true });
    expect(r.workdaysReduced).toBe(false);
    expect(run("2027-01-09", [...thrifty, ["2027-01-09", 2_400]]).fromTomorrow).toMatchObject({
      work: 1_000,
      off: 2_400,
    });
  });

  it("tiêu lố vào ngày nghỉ cũng trừ ngày đi làm trước", () => {
    const spends: [string, number][] = [4, 5, 6, 7, 8].map((n) => [`2027-01-0${n}`, 1_000]);
    const r = run("2027-01-09", [...spends, ["2027-01-09", 3_000]]);
    expect(r.fromTomorrow).toMatchObject({ work: 750, off: 2_000 });
  });
});
