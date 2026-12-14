import { describe, expect, it } from "vitest";
import { dailyAllowance } from "./daily-allowance";

const line = (group: string | null, remaining: number) => ({
  category: { spendingGroup: group },
  remaining,
});

describe("dailyAllowance", () => {
  const base = { today: "2026-12-13", endExclusive: "2026-12-25", currency: "JPY" } as const;

  it("chia phần còn lại không cố định cho số ngày còn lại (tính cả hôm nay), làm tròn xuống", () => {
    const r = dailyAllowance({
      ...base,
      lines: [line("fixed", 50_000), line("flexible", 20_000), line("essential", 17_000)],
      available: 600_000,
    });
    expect(r.days).toBe(12);
    expect(r.pool).toBe(37_000);
    expect(r.perDay).toBe(3_080);
    expect(r.basis).toBe("budget");
  });

  it("danh mục vượt (còn lại âm) không trừ vào quỹ của danh mục khác", () => {
    const r = dailyAllowance({
      ...base,
      lines: [line("flexible", -11_500), line(null, 12_000)],
      available: 600_000,
    });
    expect(r.pool).toBe(12_000);
  });

  it("kẹp theo tiền khả dụng khi tiền thật ít hơn ngân sách", () => {
    const r = dailyAllowance({ ...base, lines: [line("flexible", 50_000)], available: 12_000 });
    expect(r.pool).toBe(12_000);
    expect(r.limitedByCash).toBe(true);
    expect(dailyAllowance({ ...base, lines: [line("flexible", 5)], available: -100 }).perDay).toBe(
      0,
    );
  });

  it("chưa có ngân sách: tính theo tiền khả dụng; VND làm tròn 1.000", () => {
    const r = dailyAllowance({
      today: "2026-12-13",
      endExclusive: "2026-12-25",
      currency: "VND",
      lines: null,
      available: 12_345_678,
    });
    expect(r.basis).toBe("cash");
    expect(r.perDay).toBe(1_028_000);
  });

  it("ngày cuối kỳ vẫn chia cho 1 ngày", () => {
    const r = dailyAllowance({
      ...base,
      today: "2026-12-24",
      lines: [line("flexible", 3_000)],
      available: 9_000,
    });
    expect(r.days).toBe(1);
    expect(r.perDay).toBe(3_000);
  });
});
