import { describe, expect, it } from "vitest";
import { addDays, type LocalDate } from "@/domain/dates";
import {
  adviseRemittance,
  DEFAULT_REMIT_PLAN,
  fxWindowStats,
  rateOn,
  receiveVnd,
  remitFee,
  type MonthFlow,
  type RemitAdvisorInput,
} from "./advisor";
import type { FxPoint } from "./index";

const fmt = (n: number) => `¥${n}`;

/** 180 ngày tỷ giá 160…169 lặp lại, cộng điểm hôm nay = `todayRate`. */
function series(today: LocalDate, todayRate: number): FxPoint[] {
  const out: FxPoint[] = [];
  for (let i = 180; i >= 1; i--)
    out.push({ date: addDays(today, -i), rate: 160 + (i % 10), source: "t" });
  out.push({ date: today, rate: todayRate, source: "t" });
  return out;
}

const months = (income: number, expense: number, remit: number): MonthFlow[] =>
  ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"].map((m) => ({
    month: m,
    income: m === "2026-12" ? 0 : income,
    expense: m === "2026-12" ? 0 : expense,
    remit,
  }));

const sends = [
  "2026-06-26",
  "2026-07-26",
  "2026-08-26",
  "2026-09-26",
  "2026-10-26",
  "2026-11-26",
].map((d) => ({ date: d as LocalDate, amount: 50_000 }));

function input(today: LocalDate, todayRate: number, over: Partial<RemitAdvisorInput> = {}) {
  return {
    today,
    fx: series(today, todayRate),
    sends,
    months: months(250_000, 180_000, 50_000),
    availableUntilPayday: 200_000,
    budgetRemaining: 60_000,
    freeSavings: 1_000_000,
    nextPayday: "2026-12-25" as LocalDate,
    upcoming: [],
    plan: { ...DEFAULT_REMIT_PLAN, monthlyTargetJpy: 60_000 },
    alertRate: null,
    ...over,
  } satisfies RemitAdvisorInput;
}

describe("fxWindowStats / rateOn", () => {
  it("phân vị, trung bình, mức tốt (phân vị 75)", () => {
    const s = fxWindowStats(series("2026-12-20" as LocalDate, 175), "2026-12-20" as LocalDate)!;
    expect(s.percentile).toBe(100);
    expect(s.low180).toBe(160);
    expect(s.high180).toBe(175);
    expect(s.goodRate).toBeGreaterThanOrEqual(166);
    expect(s.goodRate).toBeLessThanOrEqual(168);
    expect(s.coverageDays).toBe(181);
    const low = fxWindowStats(series("2026-12-20" as LocalDate, 159), "2026-12-20" as LocalDate)!;
    expect(low.percentile).toBe(0);
  });
  it("rateOn lấy ngày gần nhất không sau ngày hỏi", () => {
    const fx: FxPoint[] = [
      { date: "2026-12-01" as LocalDate, rate: 160, source: "t" },
      { date: "2026-12-05" as LocalDate, rate: 165, source: "t" },
    ];
    expect(rateOn(fx, "2026-12-04" as LocalDate)).toBe(160);
    expect(rateOn(fx, "2026-12-05" as LocalDate)).toBe(165);
    expect(rateOn(fx, "2026-11-01" as LocalDate)).toBe(160);
  });
});

describe("adviseRemittance", () => {
  it("tỷ giá cao: gửi ngay phần còn thiếu + nửa mục tiêu tháng sau, trong giới hạn an toàn", () => {
    const a = adviseRemittance(input("2026-12-20" as LocalDate, 175), fmt);
    expect(a.verdict).toBe("send_now");
    expect(a.maxSendJpy).toBe(140_000);
    expect(a.suggestedJpy).toBe(90_000);
    expect(a.suggestedVnd).toBe(15_750_000);
    expect(a.headline).toContain("¥90000");
  });

  it("tỷ giá thấp, chưa gấp: chờ tới mức tốt, hạn cuối tháng", () => {
    const a = adviseRemittance(input("2026-12-20" as LocalDate, 158), fmt);
    expect(a.verdict).toBe("wait");
    expect(a.suggestedJpy).toBe(0);
    expect(a.later).toMatchObject({ amountJpy: 60_000, deadline: "2026-12-31" });
    expect(a.later!.atRate).toBeGreaterThanOrEqual(a.fx!.goodRate);
  });

  it("tỷ giá khá: gửi một nửa, nửa còn lại chờ", () => {
    const a = adviseRemittance(input("2026-12-20" as LocalDate, 165.5), fmt);
    expect(a.verdict).toBe("send_part");
    expect(a.suggestedJpy).toBe(30_000);
    expect(a.later?.amountJpy).toBe(30_000);
  });

  it("sắp hết tháng mà chưa gửi đủ: gửi ngay dù tỷ giá thấp", () => {
    const a = adviseRemittance(input("2026-12-28" as LocalDate, 158), fmt);
    expect(a.verdict).toBe("send_now");
    expect(a.suggestedJpy).toBe(60_000);
  });

  it("quỹ khẩn cấp 20 % Tiết kiệm tự do: chỉ gửi phần dùng tự do; hết tiền thì no_money", () => {
    const part = adviseRemittance(
      input("2026-12-20" as LocalDate, 175, { freeSavings: 100_000 }),
      fmt,
    );
    expect(part.money.keepJpy).toBe(20_000);
    expect(part.maxSendJpy).toBe(80_000);
    const none = adviseRemittance(
      input("2026-12-20" as LocalDate, 175, { freeSavings: -5_000 }),
      fmt,
    );
    expect(none.maxSendJpy).toBe(0);
    expect(none.verdict).toBe("no_money");
  });

  it("lịch sử 6 tháng, năng lực bền vững, gửi quá sức", () => {
    const a = adviseRemittance(input("2026-12-20" as LocalDate, 165), fmt);
    expect(a.history.sends6).toBe(6);
    expect(a.history.avgPerMonth6).toBe(50_000);
    expect(a.history.typicalDay).toBe(26);
    expect(a.history.achievedRate).not.toBeNull();
    expect(a.capacity).toMatchObject({ avgSurplus: 70_000, sustainableMonthly: 56_000 });
    expect(a.capacity.overSending).toBe(false);
    const over = adviseRemittance(
      input("2026-12-20" as LocalDate, 165, { months: months(250_000, 230_000, 50_000) }),
      fmt,
    );
    expect(over.capacity.overSending).toBe(true);
    expect(over.reasons.some((r) => r.tone === "bad" && r.text.includes("hụt dần"))).toBe(true);
  });

  it("tự thêm Tết trong 120 ngày; dịp có số ₫ quy ra ¥", () => {
    const a = adviseRemittance(
      input("2026-12-20" as LocalDate, 170, {
        plan: {
          ...DEFAULT_REMIT_PLAN,
          monthlyTargetJpy: 60_000,
          events: [{ name: "Đám cưới em", date: "2027-01-05" as LocalDate, amountVnd: 17_000_000 }],
        },
      }),
      fmt,
    );
    expect(a.nextEvent).toMatchObject({ name: "Đám cưới em", daysLeft: 16, needJpy: 100_000 });
    const t = adviseRemittance(input("2026-12-20" as LocalDate, 170), fmt);
    expect(t.nextEvent).toMatchObject({ name: "Tết Nguyên đán", date: "2027-02-06" });
  });

  it("không có tỷ giá ⇒ no_data", () => {
    const a = adviseRemittance(input("2026-12-20" as LocalDate, 170, { fx: [] }), fmt);
    expect(a.verdict).toBe("no_data");
  });
});

describe("phí dịch vụ", () => {
  const plan = { ...DEFAULT_REMIT_PLAN, feeFixedJpy: 500, feePct: 0.5 };
  it("phí cố định + %, số nhận sau phí", () => {
    expect(remitFee(plan, 100_000)).toBe(1_000);
    expect(receiveVnd(plan, 100_000, 170)).toBe(16_830_000);
    expect(remitFee(plan, 0)).toBe(0);
  });
  it("số gửi tối thiểu để phí ≤ 1 %", () => {
    const a = adviseRemittance(input("2026-12-20" as LocalDate, 175, { plan: plan }), fmt);
    expect(a.minEfficientJpy).toBe(100_000); // 500 + 0,5 % × 100.000 = 1.000 = 1 %
    expect(a.feeJpy).toBeGreaterThan(0);
  });
});

describe("gửi một lần cho đáng (phí cố định)", () => {
  it("số gửi được nhỏ ⇒ gom tới sau ngày lương rồi gửi một lần", () => {
    const a = adviseRemittance(
      input("2026-12-20" as LocalDate, 175, {
        plan: {
          ...DEFAULT_REMIT_PLAN,
          monthlyTargetJpy: 60_000,
          feeFixedJpy: 2_000,
        },
      }),
      fmt,
    );
    expect(a.minEfficientJpy).toBe(200_000);
    expect(a.verdict).toBe("accumulate");
    expect(a.suggestedJpy).toBe(0);
    expect(a.later).toMatchObject({ amountJpy: 210_000, deadline: "2026-12-25" });
    expect(a.batch).toMatchObject({
      nowJpy: 140_000,
      nowFeeJpy: 2_000,
      afterPaydayJpy: 210_000,
      savedFeeJpy: 2_000,
    });
  });

  it("đang gấp (cuối tháng) thì vẫn gửi dù phí cao", () => {
    const a = adviseRemittance(
      input("2026-12-28" as LocalDate, 158, {
        plan: {
          ...DEFAULT_REMIT_PLAN,
          monthlyTargetJpy: 60_000,
          feeFixedJpy: 2_000,
        },
      }),
      fmt,
    );
    expect(a.verdict).toBe("send_now");
    expect(a.suggestedJpy).toBe(60_000);
  });
});
