import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  DCOM_FEE_TIERS,
  DEFAULT_REMIT_PLAN,
  receiveVnd,
  remitFee,
  withStrategyDefaults,
} from "./advisor";
import { bonusMerge, monthSchedule, sendThreshold, spreadCheck } from "./schedule";

const d = (s: string) => s as LocalDate;
const fmt = (n: number) => `¥${n}`;
const plan = { ...DEFAULT_REMIT_PLAN, monthlyTargetJpy: 150_000 };

describe("D57: lịch gửi tháng (15–18)", () => {
  it("trạng thái theo ngày và số đã gửi", () => {
    expect(monthSchedule(d("2026-12-10"), [], plan, fmt)).toMatchObject({
      status: "before_window",
      daysToWindow: 5,
      windowStart: "2026-12-15",
      windowEnd: "2026-12-18",
    });
    expect(monthSchedule(d("2026-12-16"), [], plan, fmt)).toMatchObject({
      status: "in_window",
      daysLeftInWindow: 3,
    });
    expect(monthSchedule(d("2026-12-18"), [], plan, fmt).status).toBe("last_day");
    expect(monthSchedule(d("2026-12-20"), [], plan, fmt).status).toBe("overdue");
    expect(
      monthSchedule(d("2026-12-20"), [{ date: d("2026-12-16"), amount: 150_000 }], plan, fmt),
    ).toMatchObject({ status: "sent", sentJpy: 150_000 });
    expect(
      monthSchedule(d("2026-12-20"), [{ date: d("2026-12-16"), amount: 50_000 }], plan, fmt).status,
    ).toBe("partial");
    // Lần gửi tháng trước không tính cho tháng này.
    expect(
      monthSchedule(d("2026-12-16"), [{ date: d("2026-11-16"), amount: 150_000 }], plan, fmt)
        .status,
    ).toBe("in_window");
  });

  it("khung cuối tháng ngắn được kẹp vào ngày cuối", () => {
    const p = { ...plan, windowStartDay: 28, windowEndDay: 31 };
    expect(monthSchedule(d("2027-02-10"), [], p, fmt).windowEnd).toBe("2027-02-28");
  });
});

describe("D57: khoảng cách tỷ giá dịch vụ", () => {
  it("trong ngưỡng ⇒ chuyển luôn; rộng ⇒ chờ; ngày cuối khung ⇒ vẫn chuyển", () => {
    const ok = spreadCheck(160.9, 160.5, plan, null);
    expect(ok.gapPct).toBe(0.25);
    expect(ok.verdict).toBe("send");
    const wide = spreadCheck(160.9, 159.5, plan, {
      status: "in_window",
      windowEnd: d("2026-12-18"),
    });
    expect(wide.verdict).toBe("wait");
    expect(
      spreadCheck(160.9, 159.5, plan, { status: "last_day", windowEnd: d("2026-12-18") }).verdict,
    ).toBe("send_deadline");
  });
});

describe("D57: phí theo bậc DCOM", () => {
  const p = { ...DEFAULT_REMIT_PLAN, feeTiers: DCOM_FEE_TIERS };
  it("≤ 25 man ¥1.000, ≤ 100 man ¥1.750; phí trả thêm, không trừ vào số đổi", () => {
    expect(remitFee(p, 150_000)).toBe(1_000);
    expect(remitFee(p, 250_000)).toBe(1_000);
    expect(remitFee(p, 250_001)).toBe(1_750);
    expect(receiveVnd(p, 150_000, 160.5)).toBe(24_075_000);
  });
  it("kế hoạch cũ (chưa có chiến thuật) ⇒ 15 man/tháng, phí DCOM", () => {
    const legacy = withStrategyDefaults({
      monthlyTargetJpy: null,
      feeFixedJpy: 0,
      feePct: 0,
      maxFeePct: 1,
      events: [],
    });
    expect(legacy).toMatchObject({
      monthlyTargetJpy: 150_000,
      service: "DCOM",
      windowStartDay: 15,
    });
    expect(legacy.feeTiers).toEqual(DCOM_FEE_TIERS);
    // Kế hoạch đã lưu theo chiến thuật thì giữ nguyên.
    expect(
      withStrategyDefaults({ ...DEFAULT_REMIT_PLAN, monthlyTargetJpy: 200_000 }).feeTiers,
    ).toEqual([]);
  });
});

describe("D58: khung gửi tính từ ngày bấm Nhận lương", () => {
  it("chưa bấm ⇒ chờ lương (không nhắc); bấm rồi ⇒ khung 4 ngày từ hôm đó; quá dự kiến ⇒ hỏi lương về chưa", () => {
    const wait = monthSchedule(d("2026-12-16"), [], plan, fmt, { lastReceivedOn: d("2026-11-14") });
    expect(wait).toMatchObject({
      status: "before_window",
      payMode: true,
      payReceivedOn: null,
      payLate: false,
    });
    expect(wait.headline).toContain("bấm Nhận lương");
    const late = monthSchedule(d("2026-12-19"), [], plan, fmt, { lastReceivedOn: null });
    expect(late).toMatchObject({ status: "before_window", payLate: true });
    // Lương về sớm thứ Sáu 13 ⇒ khung 13–16.
    const paid = monthSchedule(d("2026-12-13"), [], plan, fmt, { lastReceivedOn: d("2026-12-13") });
    expect(paid).toMatchObject({
      status: "in_window",
      windowStart: "2026-12-13",
      windowEnd: "2026-12-16",
      payReceivedOn: "2026-12-13",
    });
    expect(
      monthSchedule(d("2026-12-16"), [], plan, fmt, { lastReceivedOn: d("2026-12-13") }).status,
    ).toBe("last_day");
    expect(
      monthSchedule(d("2026-12-17"), [], plan, fmt, { lastReceivedOn: d("2026-12-13") }).status,
    ).toBe("overdue");
    expect(
      monthSchedule(d("2026-12-17"), [{ date: d("2026-12-14"), amount: 150_000 }], plan, fmt, {
        lastReceivedOn: d("2026-12-13"),
      }).status,
    ).toBe("sent");
  });
});

describe("D58: ngưỡng tỷ giá dịch vụ và gộp tiền thưởng", () => {
  it("ngưỡng = giá giữa trừ 0,35 %, làm tròn lên 2 số", () => {
    const th = sendThreshold(160.9, plan);
    expect(th).toBe(160.34);
    expect(spreadCheck(160.9, th, plan, null).verdict).toBe("send");
    expect(spreadCheck(160.9, th - 0.01, plan, null).verdict).toBe("wait");
  });
  it("gộp thưởng 10 man vào 15 man tháng này: một lệnh 25 man phí ¥1.000 thay vì ¥2.000", () => {
    const p = { ...plan, feeTiers: DCOM_FEE_TIERS };
    expect(bonusMerge(p, { status: "in_window", target: 150_000, sentJpy: 0 }, 100_000)).toEqual({
      now: true,
      remainingJpy: 150_000,
      totalJpy: 250_000,
      feeSeparateJpy: 2_000,
      feeMergedJpy: 1_000,
      savingJpy: 1_000,
    });
    expect(
      bonusMerge(p, { status: "before_window", target: 150_000, sentJpy: 0 }, 100_000)?.now,
    ).toBe(false);
    expect(
      bonusMerge(p, { status: "sent", target: 150_000, sentJpy: 150_000 }, 100_000),
    ).toBeNull();
    // Gộp vượt bậc thì vẫn đỡ: 15 + 50 man ⇒ ¥1.750 thay vì ¥1.000 + ¥1.750.
    expect(
      bonusMerge(p, { status: "in_window", target: 150_000, sentJpy: 0 }, 500_000)?.savingJpy,
    ).toBe(1_000);
    expect(
      bonusMerge(plan, { status: "in_window", target: 150_000, sentJpy: 0 }, 100_000),
    ).toBeNull();
  });
});
