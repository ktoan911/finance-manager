import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { netWorthDates, netWorthSeries } from "./net-worth";

const d = (s: string) => s as LocalDate;

describe("D55: tài sản ròng theo tháng", () => {
  it("cuối mỗi tháng trước + hôm nay", () => {
    expect(netWorthDates(d("2026-03-15"), 4)).toEqual([
      "2025-12-31",
      "2026-01-31",
      "2026-02-28",
      "2026-03-15",
    ]);
  });

  it("tài khoản + sổ + cho vay − nợ; tài khoản mở sau ngày đó không tính", () => {
    const pts = netWorthSeries(
      [
        { id: "bank", type: "bank", openingBalance: 100_000, openingDate: d("2026-01-01") },
        { id: "card", type: "credit_card", openingBalance: 0, openingDate: d("2026-01-01") },
        { id: "lend", type: "loan_receivable", openingBalance: 0, openingDate: d("2026-01-01") },
        { id: "late", type: "cash", openingBalance: 5_000, openingDate: d("2026-03-01") },
      ],
      [
        {
          type: "expense",
          amount: yen(20_000),
          accountId: "card",
          toAccountId: null,
          date: d("2026-01-10"),
        },
        {
          type: "transfer",
          amount: yen(30_000),
          accountId: "bank",
          toAccountId: "lend",
          date: d("2026-02-05"),
        },
        {
          type: "income",
          amount: yen(50_000),
          accountId: "bank",
          toAccountId: null,
          date: d("2026-02-25"),
        },
      ],
      [
        {
          book: {
            principal: 200_000,
            ratePpm: 0,
            compounding: "none",
            taxProfile: "exempt",
            openDate: d("2026-02-01"),
          },
          closedDate: null,
        },
      ],
      [d("2026-01-31"), d("2026-02-28"), d("2026-03-10")],
    );
    expect(pts.map((p) => [p.cash, p.books, p.receivable, p.debt, p.net])).toEqual([
      [100_000, 0, 0, 20_000, 80_000],
      [120_000, 200_000, 30_000, 20_000, 330_000],
      [125_000, 200_000, 30_000, 20_000, 335_000],
    ]);
  });
});
