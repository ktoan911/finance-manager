import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  accountDebitWarnings,
  debtMessage,
  debtReminders,
  feeSummary,
  isGoodRate,
  purchaseDateAdvice,
  quickCheckDue,
  safeRemittance,
} from "./index";

const d = (s: string) => s as LocalDate;

describe("C1 accountDebitWarnings", () => {
  const accounts = [
    { id: "yucho", name: "Yucho", type: "bank", balance: 60_000 },
    { id: "sbi", name: "SBI", type: "bank", balance: 200_000 },
    { id: "cash", name: "Ví", type: "cash", balance: 1_000 },
  ];

  it("cảnh báo tài khoản sẽ âm vào ngày trừ, gợi ý tài khoản đủ tiền", () => {
    const w = accountDebitWarnings({
      accounts,
      today: d("2026-12-20"),
      flows: [
        { date: d("2026-12-22"), accountId: "yucho", amount: -3_000, label: "Điện thoại" },
        { date: d("2026-12-27"), accountId: "yucho", amount: -85_000, label: "Trả thẻ Rakuten" },
        { date: d("2026-12-27"), accountId: "sbi", amount: -10_000, label: "Gas" },
      ],
    });
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({
      accountId: "yucho",
      date: "2026-12-27",
      dueLabel: "Trả thẻ Rakuten",
      dueAmount: 85_000,
      balanceAfter: -28_000,
      shortBy: 28_000,
      daysUntil: 7,
      suggestFrom: { accountId: "sbi", spare: 190_000 },
    });
  });

  it("bỏ qua khoản ngoài khoảng xem, tiền mặt, và tài khoản đủ tiền", () => {
    const w = accountDebitWarnings({
      accounts,
      today: d("2026-12-20"),
      withinDays: 7,
      flows: [
        { date: d("2026-12-28"), accountId: "yucho", amount: -90_000, label: "Ngoài khoảng" },
        { date: d("2026-12-21"), accountId: "cash", amount: -5_000, label: "Ăn" },
        { date: d("2026-12-21"), accountId: "sbi", amount: -5_000, label: "Gas" },
      ],
    });
    expect(w).toEqual([]);
  });

  it("thu vào trước khi trừ trong cùng ngày thì không âm; không có ai đủ tiền thì không gợi ý", () => {
    const w = accountDebitWarnings({
      accounts: [{ id: "a", name: "A", type: "bank", balance: 1_000 }],
      today: d("2026-12-20"),
      flows: [
        { date: d("2026-12-21"), accountId: "a", amount: 5_000, label: "Lương" },
        { date: d("2026-12-21"), accountId: "a", amount: -5_500, label: "Tiền nhà" },
        { date: d("2026-12-23"), accountId: "a", amount: -2_000, label: "Điện" },
      ],
    });
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ date: "2026-12-23", shortBy: 1_500, suggestFrom: null });
  });
});

describe("C4 purchaseDateAdvice", () => {
  const points = [
    { date: d("2026-12-20"), balance: 50_000 },
    { date: d("2026-12-22"), balance: 20_000 },
    { date: d("2026-12-25"), balance: 260_000 },
    { date: d("2026-12-27"), balance: 170_000 },
  ];

  it("tìm ngày sớm nhất an toàn và ngày tốt nhất", () => {
    const a = purchaseDateAdvice(points, 100_000, 30_000, d("2026-12-20"))!;
    expect(a.chosen).toEqual({ date: "2026-12-20", lowest: -80_000 });
    // Mức an toàn 30.000 không đạt ở ngày nào: ngày 22 vốn đã chỉ còn 20.000.
    expect(a.earliestSafe).toBeNull();
    expect(a.best).toEqual({ date: "2026-12-25", lowest: 20_000 });
    expect(a.missing).toBe(10_000);
  });

  it("an toàn theo mức dự phòng; thiếu thì báo số còn thiếu", () => {
    const ok = purchaseDateAdvice(points, 100_000, 10_000, null)!;
    expect(ok.earliestSafe?.date).toBe("2026-12-25");
    expect(ok.missing).toBe(0);
    const big = purchaseDateAdvice(points, 400_000, 0, null)!;
    expect(big.earliestSafe).toBeNull();
    expect(big.missing).toBe(230_000);
    expect(purchaseDateAdvice([], 1, 0, null)).toBeNull();
  });
});

describe("D5 safeRemittance / isGoodRate", () => {
  it("trừ ngân sách còn phải tiêu, làm tròn xuống", () => {
    expect(
      safeRemittance({ availableUntilPayday: 143_500, budgetRemaining: 60_200, currency: "JPY" }),
    ).toBe(83_000);
    expect(
      safeRemittance({ availableUntilPayday: 40_000, budgetRemaining: 60_000, currency: "JPY" }),
    ).toBe(0);
    expect(
      safeRemittance({ availableUntilPayday: 50_000, budgetRemaining: -9_000, currency: "JPY" }),
    ).toBe(50_000);
  });
  it("tỷ giá tốt khi cao hơn trung bình 30 ngày hoặc chạm mức đặt", () => {
    expect(isGoodRate({ latestRate: 170, vsAvg30Pct: 1.2 }, null)).toBe(true);
    expect(isGoodRate({ latestRate: 170, vsAvg30Pct: 0.4 }, null)).toBe(false);
    expect(isGoodRate({ latestRate: 170, vsAvg30Pct: -2 }, 169)).toBe(true);
    expect(isGoodRate(null, 1)).toBe(false);
  });
});

describe("E2 quickCheckDue", () => {
  it("chưa từng hoặc đã ≥ 7 ngày", () => {
    expect(quickCheckDue(null, d("2026-12-20"))).toBe(true);
    expect(quickCheckDue(d("2026-12-14"), d("2026-12-20"))).toBe(false);
    expect(quickCheckDue(d("2026-12-13"), d("2026-12-20"))).toBe(true);
  });
});

describe("E3 feeSummary", () => {
  it("nhận phí theo chữ hoặc danh mục, chỉ khoản nhỏ, so tháng trước", () => {
    const s = feeSummary(
      [
        { date: d("2026-12-03"), amount: 110, text: "ATM手数料", categoryName: null },
        { date: d("2026-12-10"), amount: 220, text: "振込手数料 SBI", categoryName: null },
        { date: d("2026-12-11"), amount: 330, text: "", categoryName: "Phí ngân hàng" },
        { date: d("2026-12-12"), amount: 5_000, text: "ATM", categoryName: null },
        { date: d("2026-12-12"), amount: 600, text: "Lawson", categoryName: "Ăn vặt" },
        { date: d("2026-11-20"), amount: 110, text: "ATM fee", categoryName: null },
        { date: d("2026-12-25"), amount: 110, text: "ATM", categoryName: null },
      ],
      d("2026-12-20"),
      "JPY",
    );
    expect(s).toEqual({
      month: "2026-12",
      count: 3,
      total: 660,
      previousCount: 1,
      previousTotal: 110,
    });
  });
});

describe("E4 debtReminders", () => {
  it("gom theo người, chỉ người có khoản cũ ≥ 7 ngày, lâu nhất trước; soạn tin nhắn", () => {
    const r = debtReminders(
      [
        {
          personId: "h",
          personName: "Huy",
          date: d("2026-12-12"),
          label: "Lẩu",
          outstanding: 3_200,
        },
        {
          personId: "h",
          personName: "Huy",
          date: d("2026-12-18"),
          label: "Taxi",
          outstanding: 800,
        },
        {
          personId: "l",
          personName: "Lan",
          date: d("2026-12-01"),
          label: "Vé",
          outstanding: 5_000,
        },
        {
          personId: "m",
          personName: "Minh",
          date: d("2026-12-19"),
          label: "Cafe",
          outstanding: 500,
        },
        { personId: "x", personName: "Xong", date: d("2026-11-01"), label: "Cũ", outstanding: 0 },
      ],
      d("2026-12-20"),
    );
    expect(r.map((x) => [x.personName, x.total, x.daysWaiting])).toEqual([
      ["Lan", 5_000, 19],
      ["Huy", 4_000, 8],
    ]);
    const msg = debtMessage(
      r[1]!,
      (n) => `¥${n}`,
      (dd) => dd.slice(5),
    );
    expect(msg).toContain("Chào Huy");
    expect(msg).toContain("- 12-12 Lẩu: ¥3200");
    expect(msg).toContain("Tổng ¥4000");
  });
});
