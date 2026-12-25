import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import {
  DCOM_FEE_TIERS,
  DEFAULT_REMIT_PLAN,
  receiveVnd,
  remitFee,
  withStrategyDefaults,
} from "./advisor";
import { monthSchedule, spreadCheck } from "./schedule";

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
