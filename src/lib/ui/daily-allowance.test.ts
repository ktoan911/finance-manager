import { describe, expect, it } from "vitest";
import { todayAllowance } from "./daily-allowance";

let seq = 0;
const line = (group: string | null, remaining: number, id = `c${++seq}`) => ({
  category: { id, spendingGroup: group },
  remaining,
});
const none = new Map<string, number>();

describe("todayAllowance (D47)", () => {
  const base = { today: "2026-12-13", endExclusive: "2026-12-25", currency: "JPY" } as const;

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
    expect(r.fromTomorrow).toBe(3_360); // 37.000 ÷ 11, làm tròn xuống 10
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
    expect(r.fromTomorrow).toBe(3_160); // 34.800 ÷ 11
  });

  it("tiêu quá mức hôm nay: còn lại âm và các ngày sau giảm", () => {
    const r = todayAllowance({
      ...base,
      lines: [line("flexible", 36_000 - 5_000, "food")],
      spentToday: new Map([["food", 5_000]]),
      available: 500_000,
    });
    expect(r.leftToday).toBe(-2_000);
    expect(r.fromTomorrow).toBe(2_810);
  });

  it("danh mục vượt (còn lại âm) không trừ vào quỹ của danh mục khác", () => {
    const r = todayAllowance({
      ...base,
      lines: [line("flexible", -11_500), line(null, 12_000)],
      spentToday: none,
      available: 600_000,
    });
    expect(r.poolStart).toBe(12_000);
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
    expect(broke.fromTomorrow).toBe(0);
  });

  it("chưa có ngân sách: tính theo tiền khả dụng, mọi khoản chi hôm nay đều tính; VND làm tròn 1.000", () => {
    const r = todayAllowance({
      today: "2026-12-13",
      endExclusive: "2026-12-25",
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
      today: "2026-12-24",
      lines: [line("flexible", 3_000)],
      spentToday: none,
      available: 9_000,
    });
    expect(r.days).toBe(1);
    expect(r.todayBudget).toBe(3_000);
    expect(r.fromTomorrow).toBeNull();
  });
});
