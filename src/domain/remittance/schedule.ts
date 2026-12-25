/**
 * D57: chiến thuật gửi hằng tháng — hàm thuần.
 *
 * Lương về thì gửi cả số mỗi tháng (mặc định 15 man) trong MỘT lệnh, trong khung ngày 15–18; không
 * chia nhỏ, không gom tháng, không chờ tỷ giá. Trước khi bấm chỉ so tỷ giá dịch vụ với giá giữa thị
 * trường: khoảng cách trong ngưỡng thì chuyển luôn; rộng hơn hẳn thì chờ 1–2 ngày, nhưng tới ngày
 * cuối khung vẫn chuyển.
 */
import {
  addDays,
  daysInMonth,
  diffDays,
  makeLocalDate,
  parseLocalDate,
  type LocalDate,
} from "@/domain/dates";
import { tierFee, type RemitPlan } from "./advisor";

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
  /** D58: khung tính từ ngày bấm Nhận lương (thay cho ngày cố định). */
  payMode: boolean;
  /** D58: ngày bấm Nhận lương trong tháng này (null = chưa). */
  payReceivedOn: LocalDate | null;
  /** D58: đã qua ngày cuối khung dự kiến mà chưa bấm Nhận lương. */
  payLate: boolean;
}

const dm = (d: LocalDate) => `${d.slice(8)}/${d.slice(5, 7)}`;

function clampDay(year: number, month: number, day: number): LocalDate {
  return makeLocalDate(year, month, Math.min(Math.max(1, day), daysInMonth(year, month)));
}

/** Coi là "đã gửi đủ" khi đạt ≥ 95 % số mỗi tháng (lệch do làm tròn, phí). */
export const SENT_RATIO = 0.95;

/**
 * `pay` (D58): có thì khung gửi bắt đầu từ ngày bấm Nhận lương của tháng này và dài bằng khung
 * trong kế hoạch (15–18 ⇒ 4 ngày); chưa bấm thì chờ lương, không nhắc gửi. Không truyền = khung cố
 * định theo ngày trong tháng (chưa từng dùng Nhận lương).
 */
export function monthSchedule(
  today: LocalDate,
  sendsThisMonth: readonly { date: LocalDate; amount: number }[],
  plan: Pick<RemitPlan, "monthlyTargetJpy" | "windowStartDay" | "windowEndDay">,
  fmt: (jpy: number) => string,
  pay?: { lastReceivedOn: LocalDate | null },
): MonthSchedule {
  const t = parseLocalDate(today);
  const month = today.slice(0, 7);
  const span = Math.max(0, plan.windowEndDay - plan.windowStartDay);
  const payMode = pay !== undefined;
  const received =
    pay?.lastReceivedOn && pay.lastReceivedOn.slice(0, 7) === month && pay.lastReceivedOn <= today
      ? pay.lastReceivedOn
      : null;
  const windowStart = received ?? clampDay(t.year, t.month, plan.windowStartDay);
  const windowEnd = received
    ? addDays(received, span)
    : clampDay(t.year, t.month, Math.max(plan.windowStartDay, plan.windowEndDay));
  const awaitingPay = payMode && received === null;
  const payLate = awaitingPay && today > windowEnd;
  const target = plan.monthlyTargetJpy ?? 150_000;
  const sends = sendsThisMonth.filter((s) => s.date.slice(0, 7) === month);
  const sentJpy = sends.reduce((a, s) => a + s.amount, 0);
  const daysToWindow = Math.max(0, diffDays(today, windowStart));
  const daysLeftInWindow =
    today > windowEnd ? 0 : diffDays(today < windowStart ? windowStart : today, windowEnd) + 1;
  let status: ScheduleStatus;
  if (sentJpy >= target * SENT_RATIO) status = "sent";
  else if (sentJpy > 0) status = "partial";
  else if (awaitingPay || today < windowStart) status = "before_window";
  else if (today < windowEnd) status = "in_window";
  else if (today === windowEnd) status = "last_day";
  else status = "overdue";
  const range = `${dm(windowStart)}–${dm(windowEnd)}`;
  const last = sends[sends.length - 1];
  const headline =
    status === "sent"
      ? `Tháng này đã gửi ${fmt(sentJpy)}${last ? ` (ngày ${dm(last.date)})` : ""}. Lần tới: ${payMode ? "bấm Nhận lương tháng sau là tới lịch" : `${plan.windowStartDay}–${plan.windowEndDay} tháng sau`}.`
      : status === "before_window" && payLate
        ? `Đã qua ${dm(windowEnd)} mà chưa bấm Nhận lương: lương về chưa? Bấm Nhận lương rồi gửi ${fmt(target)} trong một lệnh.`
        : status === "before_window" && awaitingPay
          ? `Chờ lương: bấm Nhận lương là tới lịch gửi ${fmt(target)} trong một lệnh (thường ngày ${plan.windowStartDay}).`
          : status === "in_window" && received
            ? `Lương đã về (${dm(received)}): gửi cả ${fmt(target)} trong một lệnh, muộn nhất ${dm(windowEnd)}. Kiểm tra khoảng cách tỷ giá rồi bấm.`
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
    payMode,
    payReceivedOn: received,
    payLate,
  };
}

/** D58: tỷ giá dịch vụ thấp nhất vẫn "chuyển luôn" (giá giữa trừ ngưỡng khoảng cách, làm tròn lên). */
export function sendThreshold(midRate: number, plan: Pick<RemitPlan, "maxSpreadPct">): number {
  return Math.ceil(midRate * (1 - plan.maxSpreadPct / 100) * 100 - 1e-9) / 100;
}

export interface BonusMerge {
  /** true = lương tháng này đã về, gộp được ngay; false = phải chờ lương mới gộp được. */
  now: boolean;
  /** Số tháng này chưa gửi. */
  remainingJpy: number;
  totalJpy: number;
  feeSeparateJpy: number;
  feeMergedJpy: number;
  savingJpy: number;
}

/**
 * D58: tiền thưởng gộp vào lệnh tháng (chưa gửi) thành một lệnh có đỡ phí không. Chỉ khi có phí bậc
 * và tháng này còn phần chưa gửi.
 */
export function bonusMerge(
  plan: RemitPlan,
  schedule: Pick<MonthSchedule, "status" | "target" | "sentJpy"> | null,
  bonusJpy: number,
): BonusMerge | null {
  if (!schedule || schedule.status === "sent" || bonusJpy <= 0) return null;
  const remainingJpy = Math.max(0, schedule.target - schedule.sentJpy);
  if (remainingJpy <= 0) return null;
  const sep = tierFee(plan, remainingJpy);
  const bon = tierFee(plan, bonusJpy);
  const merged = tierFee(plan, remainingJpy + bonusJpy);
  if (sep === null || bon === null || merged === null) return null;
  const savingJpy = sep + bon - merged;
  if (savingJpy <= 0) return null;
  return {
    now: schedule.status !== "before_window",
    remainingJpy,
    totalJpy: remainingJpy + bonusJpy,
    feeSeparateJpy: sep + bon,
    feeMergedJpy: merged,
    savingJpy,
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
  const rawGap = ((midRate - serviceRate) / midRate) * 100;
  const gapPct = Math.round(rawGap * 100) / 100;
  const fmtPct = (n: number) => `${n.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
  const fmtRate = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
  const head = `${plan.service} ${fmtRate(serviceRate)} so với giá giữa ${fmtRate(midRate)}: khoảng cách ${fmtPct(gapPct)}`;
  // So bằng số chưa làm tròn để khớp với ngưỡng `sendThreshold`.
  if (rawGap <= plan.maxSpreadPct + 1e-9)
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
