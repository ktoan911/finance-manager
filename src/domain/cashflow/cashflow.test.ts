import { describe, expect, it } from "vitest";
import { yen } from "../money";
import type { LedgerTransaction } from "../transactions";
import {
  computeAvailableUntilPayday,
  computeCurrentBalance,
  computeForecast,
  type CashflowAccount,
  type PlannedFlow,
  negativeBalanceWarnings,
} from "./index";

const acc = (
  id: string,
  type: CashflowAccount["type"],
  openingBalance: number,
): CashflowAccount => ({
  id,
  name: id,
  type,
  includeInCashflow: type !== "credit_card",
  archived: false,
  openingBalance: yen(openingBalance),
  openingDate: "2026-11-01",
});
const accounts = [
  acc("cash", "cash", 10_000),
  acc("bank", "bank", 200_000),
  acc("pasmo", "ewallet", 0),
  acc("card", "credit_card", 0),
];

let n = 0;
const tx = (
  t: Partial<LedgerTransaction> & Pick<LedgerTransaction, "type" | "amount" | "accountId" | "date">,
): LedgerTransaction => ({
  id: `t${++n}`,
  toAccountId: null,
  splits: [],
  ...t,
});
const plan = (
  p: Partial<PlannedFlow> & Pick<PlannedFlow, "date" | "direction" | "amount">,
): PlannedFlow => ({
  id: `p${++n}`,
  accountId: "bank",
  categoryId: null,
  label: "Kế hoạch",
  confirmed: false,
  status: "planned",
  ...p,
});

const today = "2026-12-13";
const nextPayday = "2026-12-25";

describe("currentBalance", () => {
  it("PASMO nạp tiền là chuyển (tổng không đổi), đi tàu là chi; quẹt thẻ không đụng thanh khoản", () => {
    const txs = [
      tx({
        type: "transfer",
        amount: yen(5_000),
        accountId: "bank",
        toAccountId: "pasmo",
        date: "2026-12-01",
      }),
      tx({
        type: "expense",
        amount: yen(320),
        accountId: "pasmo",
        date: "2026-12-02",
        splits: [{ categoryId: "train", amount: yen(320) }],
      }),
      tx({
        type: "expense",
        amount: yen(12_000),
        accountId: "card",
        date: "2026-12-03",
        splits: [{ categoryId: "shop", amount: yen(12_000) }],
      }),
      tx({
        type: "expense",
        amount: yen(999),
        accountId: "bank",
        date: "2026-12-20",
        splits: [{ categoryId: "shop", amount: yen(999) }],
      }),
    ];
    const cb = computeCurrentBalance(accounts, txs, today);
    expect(cb.total).toBe(210_000 - 320);
    expect(cb.accounts.find((a) => a.accountId === "card")).toMatchObject({
      balance: -12_000,
      liquid: false,
    });
    expect(cb.accounts.find((a) => a.accountId === "pasmo")?.balance).toBe(4_680);
  });
});

describe("availableUntilPayday", () => {
  it("cộng thu đã xác nhận, trừ chi kế hoạch và dự phòng; bỏ matched/cancelled; quá hạn tính và gắn cờ", () => {
    const planned = [
      plan({
        date: "2026-12-15",
        direction: "in",
        amount: yen(20_000),
        confirmed: true,
        label: "Hoàn tiền bảo hiểm",
      }),
      plan({ date: "2026-12-16", direction: "in", amount: yen(99_000), confirmed: false }),
      plan({ date: "2026-12-20", direction: "out", amount: yen(30_000), label: "Trả thẻ" }),
      plan({ date: "2026-12-10", direction: "out", amount: yen(5_000), label: "Tiền điện" }),
      plan({ date: "2026-12-18", direction: "out", amount: yen(7_000), status: "matched" }),
      plan({ date: "2026-12-19", direction: "out", amount: yen(7_000), status: "cancelled" }),
      plan({ date: "2026-12-25", direction: "out", amount: yen(80_000), label: "Tiền nhà kỳ sau" }),
      plan({ date: "2026-12-21", direction: "out", amount: yen(1_000), accountId: "card" }),
    ];
    const r = computeAvailableUntilPayday({
      accounts,
      transactions: [],
      planned,
      today,
      nextPayday,
      reserve: yen(10_000),
    });
    expect(r.currentBalance).toBe(210_000);
    expect(r.amount).toBe(210_000 + 20_000 - 30_000 - 5_000 - 10_000);
    expect(r.overdueCount).toBe(1);
    expect(r.lines.find((l) => l.label === "Tiền điện")).toMatchObject({
      overdue: true,
      amount: -5_000,
    });
    expect(r.lines.some((l) => l.label === "Tiền nhà kỳ sau")).toBe(false);
    expect(r.shortfall).toBeNull();
  });

  it("âm: thiếu hụt có ngày và khoản", () => {
    const planned = [
      plan({ date: "2026-12-14", direction: "out", amount: yen(100_000), label: "Học phí" }),
      plan({ date: "2026-12-20", direction: "out", amount: yen(150_000), label: "Tiền nhà" }),
    ];
    const r = computeAvailableUntilPayday({
      accounts,
      transactions: [],
      planned,
      today,
      nextPayday,
      reserve: yen(0),
    });
    expect(r.amount).toBe(-40_000);
    expect(r.shortfall).toMatchObject({ date: "2026-12-20", amount: -40_000 });
    expect(r.shortfall?.items.map((i) => i.label)).toEqual(["Tiền nhà"]);
  });
});

describe("forecast", () => {
  it("số dư cuối ngày, điểm thấp nhất, mốc ngày lương; trả thẻ theo ngày trả và không tính trùng khoản quẹt", () => {
    const txs = [
      tx({
        type: "expense",
        amount: yen(30_000),
        accountId: "card",
        date: "2026-12-05",
        splits: [{ categoryId: "shop", amount: yen(30_000) }],
      }),
    ];
    const planned = [
      plan({ date: "2026-12-20", direction: "out", amount: yen(30_000), label: "Trả thẻ" }),
      plan({
        date: "2026-12-20",
        direction: "in",
        amount: yen(5_000),
        confirmed: true,
        label: "Bán đồ cũ",
      }),
      plan({
        date: "2026-12-26",
        direction: "in",
        amount: yen(250_000),
        confirmed: true,
        label: "Lương",
      }),
    ];
    const f = computeForecast({
      accounts,
      transactions: txs,
      planned,
      today,
      nextPayday,
      extraDays: 3,
    });
    expect(f.endExclusive).toBe("2026-12-28");
    expect(f.points[0]).toMatchObject({ date: today, balance: 210_000 });
    const d20 = f.points.find((p) => p.date === "2026-12-20")!;
    expect(d20).toMatchObject({ balance: 185_000, inflow: 5_000, outflow: 30_000 });
    expect(f.lowest).toEqual({ date: "2026-12-20", balance: 185_000 });
    expect(f.points.at(-1)?.balance).toBe(435_000);
    expect(f.milestones.some((m) => m.kind === "payday" && m.date === nextPayday)).toBe(true);
  });
});

describe("negativeBalanceWarnings (#30)", () => {
  const acc = (id: string, type: "cash" | "bank" | "ewallet" | "credit_card", balance: number) => ({
    id,
    name: id,
    type,
    balance,
  });

  it("flags only non-archived cash/ewallet accounts below zero, in the book currency", () => {
    const out = negativeBalanceWarnings(
      [
        acc("Tiền mặt", "cash", -6_440),
        acc("PASMO", "ewallet", -200),
        acc("Ngân hàng", "bank", -1_000),
        acc("Thẻ", "credit_card", -50_000),
        acc("Ví cũ", "cash", 0),
        { ...acc("Lưu trữ", "cash", -10), archived: true },
      ],
      "JPY",
    );
    expect(out.map((w) => w.accountId)).toEqual(["Tiền mặt", "PASMO"]);
    expect(out[0]!.message).toMatch(/^Tiền mặt đang âm −¥6\.440\. /);
    const vnd = negativeBalanceWarnings([acc("Tiền mặt", "cash", -6_440)], "VND");
    expect(vnd[0]!.message).toContain("−6.440 ₫");
  });
});
