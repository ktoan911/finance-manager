/**
 * D57: chiến thuật gửi hằng tháng — hàm thuần.
 *
 * Lương về thì gửi cả số mỗi tháng (mặc định 15 man) trong MỘT lệnh, trong khung ngày 15–18; không
 * chia nhỏ, không gom tháng, không chờ tỷ giá. Trước khi bấm chỉ so tỷ giá dịch vụ với giá giữa thị
 * trường: khoảng cách trong ngưỡng thì chuyển luôn; rộng hơn hẳn thì chờ 1–2 ngày, nhưng tới ngày
 * cuối khung vẫn chuyển.
 */
import {
  daysInMonth,
  diffDays,
  makeLocalDate,
  parseLocalDate,
  type LocalDate,
} from "@/domain/dates";
import type { RemitPlan } from "./advisor";

export type ScheduleStatus =
  | "sent"
  | "partial"
  | "before_window"
  | "in_window"
  | "last_day"
  | "overdue";

export interface MonthSchedule {
  month: string;
  windowStart: LocalDate;
  windowEnd: LocalDate;
  target: number;
  sentJpy: number;
  sends: { date: LocalDate; amount: number }[];
  status: ScheduleStatus;
  /** Ngày tới đầu khung (> 0 khi chưa tới khung). */
  daysToWindow: number;
  /** Số ngày còn lại trong khung tính cả hôm nay (0 khi đã qua). */
  daysLeftInWindow: number;
  headline: string;
}

const dm = (d: LocalDate) => `${d.slice(8)}/${d.slice(5, 7)}`;

function clampDay(year: number, month: number, day: number): LocalDate {
  return makeLocalDate(year, month, Math.min(Math.max(1, day), daysInMonth(year, month)));
}

/** Coi là "đã gửi đủ" khi đạt ≥ 95 % số mỗi tháng (lệch do làm tròn, phí). */
export const SENT_RATIO = 0.95;

export function monthSchedule(
  today: LocalDate,
  sendsThisMonth: readonly { date: LocalDate; amount: number }[],
  plan: Pick<RemitPlan, "monthlyTargetJpy" | "windowStartDay" | "windowEndDay">,
  fmt: (jpy: number) => string,
): MonthSchedule {
  const t = parseLocalDate(today);
  const month = today.slice(0, 7);
  const windowStart = clampDay(t.year, t.month, plan.windowStartDay);
  const windowEnd = clampDay(t.year, t.month, Math.max(plan.windowStartDay, plan.windowEndDay));
  const target = plan.monthlyTargetJpy ?? 150_000;
  const sends = sendsThisMonth.filter((s) => s.date.slice(0, 7) === month);
  const sentJpy = sends.reduce((a, s) => a + s.amount, 0);
  const daysToWindow = Math.max(0, diffDays(today, windowStart));
  const daysLeftInWindow =
    today > windowEnd ? 0 : diffDays(today < windowStart ? windowStart : today, windowEnd) + 1;
  let status: ScheduleStatus;
  if (sentJpy >= target * SENT_RATIO) status = "sent";
  else if (sentJpy > 0) status = "partial";
  else if (today < windowStart) status = "before_window";
  else if (today < windowEnd) status = "in_window";
  else if (today === windowEnd) status = "last_day";
  else status = "overdue";
  const range = `${dm(windowStart)}–${dm(windowEnd)}`;
  const last = sends[sends.length - 1];
  const headline =
    status === "sent"
      ? `Tháng này đã gửi ${fmt(sentJpy)}${last ? ` (ngày ${dm(last.date)})` : ""}. Lần tới: ${plan.windowStartDay}–${plan.windowEndDay} tháng sau.`
      : status === "partial"
        ? `Tháng này mới gửi ${fmt(sentJpy)} / ${fmt(target)}. Chiến thuật là gửi cả trong một lệnh; phần còn lại ${fmt(target - sentJpy)}.`
        : status === "before_window"
          ? `Chưa tới khung gửi ${range} (còn ${daysToWindow} ngày). Lương về thì gửi cả ${fmt(target)} trong một lệnh.`
          : status === "in_window"
            ? `Đang trong khung gửi ${range}: gửi cả ${fmt(target)} trong một lệnh. Kiểm tra khoảng cách tỷ giá rồi bấm.`
            : status === "last_day"
              ? `Hôm nay là ngày cuối khung ${range}: gửi ${fmt(target)} ngay, không chờ thêm.`
              : `Đã quá khung ${range} mà chưa gửi: gửi ${fmt(target)} ngay, chờ chỉ mất thêm lãi.`;
  return {
    month,
    windowStart,
    windowEnd,
    target,
    sentJpy,
    sends,
    status,
    daysToWindow,
    daysLeftInWindow,
    headline,
  };
}

export interface SpreadCheck {
  midRate: number;
  serviceRate: number;
  /** (giá giữa − giá dịch vụ) / giá giữa × 100; âm = dịch vụ báo cao hơn giá giữa. */
  gapPct: number;
  verdict: "send" | "wait" | "send_deadline";
  text: string;
}

export function spreadCheck(
  midRate: number,
  serviceRate: number,
  plan: Pick<RemitPlan, "maxSpreadPct" | "service">,
  schedule: Pick<MonthSchedule, "status" | "windowEnd"> | null,
): SpreadCheck {
  const gapPct = Math.round(((midRate - serviceRate) / midRate) * 10_000) / 100;
  const fmtPct = (n: number) => `${n.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
  const fmtRate = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
  const head = `${plan.service} ${fmtRate(serviceRate)} so với giá giữa ${fmtRate(midRate)}: khoảng cách ${fmtPct(gapPct)}`;
  if (gapPct <= plan.maxSpreadPct)
    return {
      midRate,
      serviceRate,
      gapPct,
      verdict: "send",
      text: `${head}, trong ngưỡng ${fmtPct(plan.maxSpreadPct)}: chuyển luôn.`,
    };
  const deadline =
    schedule !== null && (schedule.status === "last_day" || schedule.status === "overdue");
  if (deadline)
    return {
      midRate,
      serviceRate,
      gapPct,
      verdict: "send_deadline",
      text: `${head}, rộng hơn ngưỡng ${fmtPct(plan.maxSpreadPct)} nhưng đã tới ngày cuối khung: vẫn chuyển, chờ chỉ mất thêm lãi.`,
    };
  return {
    midRate,
    serviceRate,
    gapPct,
    verdict: "wait",
    text: `${head}, rộng hơn ngưỡng ${fmtPct(plan.maxSpreadPct)}: chờ 1–2 ngày rồi xem lại${schedule ? ` (muộn nhất ${dm(schedule.windowEnd)} vẫn chuyển)` : ""}.`,
  };
}

/** Số ₫ nhận theo tỷ giá dịch vụ báo (phí bậc trả thêm, không trừ vào số đổi). */
export function receiveAtServiceRate(amountJpy: number, serviceRate: number): number {
  return Math.round(amountJpy * serviceRate);
}
