/**
 * D53: tóm tắt một lần "Gửi tiền về nhà" trước khi quyết định: lấy từ đâu (Tiết kiệm tự do, rút sổ,
 * rút quỹ mục tiêu), tổng ¥, phí, số ₫ nhận, lãi mất do rút sổ sớm, phần lấn quỹ khẩn cấp, quỹ bị
 * chậm — kèm đánh giá theo luật (AI chỉ diễn giải thêm).
 */
import type { LocalDate } from "@/domain/dates";
import {
  receiveVnd,
  remitFee,
  feePctOf,
  tierFee,
  type RemitAdvice,
  type RemitPlan,
} from "./advisor";
import { bonusMerge, spreadCheck, type MonthSchedule, type SpreadCheck } from "./schedule";

export interface SendBookChoice {
  id: string;
  name: string;
  payout: number;
  /** Lãi mất so với giữ tới đáo hạn (null = không kỳ hạn). */
  lostVsMaturity: number | null;
  /** Lãi mất so với lãi hợp đồng tính tới hôm nay. */
  lostAccrued: number;
  early: boolean;
  termsKnown: boolean;
  maturityDate: LocalDate | null;
}

export interface SendGoalChoice {
  id: string;
  name: string;
  amount: number;
  held: number;
  targetAmount: number | null;
  targetDate: LocalDate | null;
}

export interface SendSummary {
  totalJpy: number;
  fromFree: number;
  fromBooks: number;
  fromGoals: number;
  /** Phần lấy từ ngân sách gửi về nhà còn lại của kỳ (không đụng Tiết kiệm tự do). */
  fromBudget: number;
  feeJpy: number;
  feePct: number | null;
  rate: number | null;
  sendVnd: number;
  receiveVnd: number;
  /** D57: luôn 0 — chiến thuật không chờ tỷ giá (giữ trường cho tương thích). */
  extraIfGoodRateVnd: number;
  /** D57: kiểm khoảng cách tỷ giá dịch vụ so với giá giữa (khi có tỷ giá dịch vụ). */
  spread: SpreadCheck | null;
  bonus: boolean;
  interestLost: number;
  intoReserve: number;
  reserve: number;
  goalsDelayed: string[];
  verdict: "nen_gui" | "can_nhac" | "khong_nen";
  verdictLabel: string;
  reasons: { tone: "good" | "bad" | "info"; text: string }[];
}

export function summarizeSend(input: {
  fromFree: number;
  books: readonly SendBookChoice[];
  goals: readonly SendGoalChoice[];
  /** Ngân sách gửi về nhà còn lại của kỳ (đã dành sẵn). */
  budgetLeft: number;
  free: { available: number; reserve: number; spendable: number };
  plan: RemitPlan;
  advice: RemitAdvice | null;
  fmt: (jpy: number) => string;
  /** D57 */
  serviceRate?: number | null;
  schedule?: MonthSchedule | null;
  bonus?: boolean;
}): SendSummary {
  const { fmt, plan, advice } = input;
  const bonus = input.bonus === true;
  const schedule = input.schedule ?? null;
  const fromBooks = input.books.reduce((s, b) => s + b.payout, 0);
  const fromGoals = input.goals.reduce((s, g) => s + g.amount, 0);
  const fromFree = Math.max(0, input.fromFree);
  const totalJpy = fromFree + fromBooks + fromGoals;
  const fromBudget = Math.min(Math.max(0, input.budgetLeft), totalJpy);
  // Phần thật sự lấy khỏi Tiết kiệm tự do sau khi đã dùng ngân sách gửi về nhà của kỳ; sổ và quỹ rút
  // ra thì cộng vào Tiết kiệm tự do trước rồi mới gửi đi.
  const takeFromFree = Math.max(0, totalJpy - fromBudget - fromBooks - fromGoals);
  const intoReserve = Math.min(
    input.free.reserve,
    Math.max(0, takeFromFree - input.free.spendable),
  );
  const midRate = advice?.fx?.rate ?? null;
  const serviceRate = input.serviceRate ?? null;
  const rate = serviceRate ?? midRate;
  // Có tỷ giá dịch vụ: phần chênh đã nằm trong tỷ giá ⇒ chỉ còn phí bậc trả thêm.
  const effPlan: RemitPlan = serviceRate ? { ...plan, feePct: 0 } : plan;
  const feeJpy = remitFee(effPlan, totalJpy);
  const feePct = feePctOf(effPlan, totalJpy);
  const sendVnd = midRate ? Math.round((totalJpy * midRate) / 1_000) * 1_000 : 0;
  const receive = serviceRate
    ? Math.round(totalJpy * serviceRate)
    : rate
      ? receiveVnd(plan, totalJpy, rate)
      : 0;
  const extraIfGoodRateVnd = 0;
  const spread = serviceRate && midRate ? spreadCheck(midRate, serviceRate, plan, schedule) : null;
  const interestLost = input.books.reduce(
    (s, b) => s + (b.early ? Math.max(b.lostAccrued, b.lostVsMaturity ?? 0) : 0),
    0,
  );
  const goalsDelayed = input.goals
    .filter((g) => g.amount > 0 && g.targetAmount !== null)
    .map((g) => g.name);

  const reasons: SendSummary["reasons"] = [];
  let bad = 0;
  let strongBad = 0;
  let good = 0;

  // D57: theo chiến thuật — đúng lịch, một lệnh, khoảng cách tỷ giá, bậc phí.
  if (bonus) {
    good++;
    reasons.push({
      tone: "good",
      text: "Tiền thưởng: chuyển ngay trong một lệnh riêng, không chờ lịch tháng.",
    });
    // D58: gộp với lệnh tháng (chưa gửi) thì đỡ một lần phí.
    const merge = bonusMerge(plan, schedule, totalJpy);
    if (merge)
      reasons.push({
        tone: "info",
        text: merge.now
          ? `Tháng này còn ${fmt(merge.remainingJpy)} chưa gửi: gộp vào cùng lệnh (${fmt(merge.totalJpy)}) thì phí ${fmt(merge.feeMergedJpy)} thay vì ${fmt(merge.feeSeparateJpy)}, đỡ ${fmt(merge.savingJpy)}.`
          : `Lương tháng này chưa về: nếu chờ gộp với lệnh tháng thì đỡ ${fmt(merge.savingJpy)} phí; chiến thuật là gửi thưởng ngay, bạn chọn.`,
      });
  } else if (schedule) {
    const st = schedule.status;
    if (st === "sent") {
      bad++;
      reasons.push({
        tone: "bad",
        text: `Tháng này đã gửi ${fmt(schedule.sentJpy)}: chiến thuật là một lệnh mỗi tháng. Nếu đây là tiền thưởng, bật "Tiền thưởng".`,
      });
    } else if (st === "before_window" && schedule.payMode) {
      bad++;
      reasons.push({
        tone: "bad",
        text: schedule.payLate
          ? "Chưa bấm Nhận lương tháng này: kiểm tra lương đã về chưa, bấm Nhận lương rồi gửi."
          : "Chưa bấm Nhận lương tháng này: gửi trước khi lương về thì phải lấy tiền đang dành cho việc khác.",
      });
    } else if (st === "before_window") {
      bad++;
      reasons.push({
        tone: "bad",
        text: `Chưa tới khung gửi ${schedule.windowStart.slice(8)}–${schedule.windowEnd.slice(8)} (lương về). Gửi sớm thì phải lấy tiền đang dành cho việc khác.`,
      });
    } else if (st === "partial") {
      reasons.push({
        tone: "info",
        text: `Tháng này đã gửi ${fmt(schedule.sentJpy)} / ${fmt(schedule.target)}; lần này gửi nốt phần còn lại.`,
      });
    } else {
      good++;
      reasons.push({
        tone: "good",
        text:
          st === "in_window"
            ? "Đúng khung gửi trong tháng."
            : st === "last_day"
              ? "Ngày cuối khung gửi: chuyển ngay."
              : "Đã quá khung gửi mà chưa gửi: chuyển ngay, chờ chỉ mất thêm lãi.",
      });
    }
    if (st !== "sent" && st !== "partial" && totalJpy < schedule.target * 0.95)
      reasons.push({
        tone: "info",
        text: `Ít hơn số mỗi tháng ${fmt(schedule.target)}: chiến thuật là gửi cả trong một lệnh, không chia nhỏ.`,
      });
  }
  if (spread) {
    if (spread.verdict === "wait") bad++;
    else good++;
    reasons.push({ tone: spread.verdict === "wait" ? "bad" : "good", text: spread.text });
  } else if (!serviceRate) {
    reasons.push({
      tone: "info",
      text: `Chưa nhập tỷ giá ${plan.service || "dịch vụ"} đang báo: nhập để kiểm khoảng cách và biết chính xác số ₫ nhận.`,
    });
  }
  const tier = tierFee(plan, totalJpy);
  if (tier !== null) {
    const sorted = [...plan.feeTiers].sort((a, b) => a.upToJpy - b.upToJpy);
    const prev = sorted.filter((t) => t.upToJpy < totalJpy).pop();
    reasons.push({
      tone: "info",
      text: `Phí ${plan.service || "dịch vụ"} ${fmt(tier)} cho lệnh này${prev && totalJpy - prev.upToJpy <= prev.upToJpy * 0.04 ? ` (vừa vượt bậc ${fmt(prev.upToJpy)}; gửi ≤ ${fmt(prev.upToJpy)} thì phí ${fmt(prev.feeJpy)})` : ""}.`,
    });
  }
  if (tier === null && feePct !== null && (plan.feeFixedJpy > 0 || plan.feePct > 0)) {
    const tooPricey = feePct > plan.maxFeePct;
    if (tooPricey) bad++;
    reasons.push({
      tone: tooPricey ? "bad" : "good",
      text: `Phí ${fmt(feeJpy)} (${feePct.toFixed(2).replace(".", ",")} %)${tooPricey ? ", cao hơn mức bạn chấp nhận" : ""}.`,
    });
  }
  for (const b of input.books) {
    if (!b.early) continue;
    const lost = Math.max(b.lostAccrued, b.lostVsMaturity ?? 0);
    if (lost > 0) {
      bad++;
      if (lost >= totalJpy * 0.01) strongBad++;
    }
    reasons.push({
      tone: lost > 0 ? "bad" : "info",
      text: `Rút sổ "${b.name}" trước hạn${b.maturityDate ? ` (đáo hạn ${b.maturityDate.slice(8)}/${b.maturityDate.slice(5, 7)}/${b.maturityDate.slice(0, 4)})` : ""}: nhận ${fmt(b.payout)}, mất khoảng ${fmt(lost)} lãi${b.termsKnown ? "" : " (chưa nhập lãi suất rút trước hạn nên tính như 0 %)"}.`,
    });
  }
  if (goalsDelayed.length > 0) {
    bad++;
    reasons.push({
      tone: "bad",
      text: `Rút ${fmt(fromGoals)} từ quỹ ${goalsDelayed.join(", ")}: các mục tiêu này sẽ chậm lại.`,
    });
  }
  if (intoReserve > 0) {
    bad++;
    strongBad++;
    reasons.push({
      tone: "bad",
      text: `Lấn vào quỹ khẩn cấp ${fmt(intoReserve)} (quỹ khẩn cấp = 20% Tiết kiệm tự do = ${fmt(input.free.reserve)}); sẽ phải ghi lý do.`,
    });
  } else if (takeFromFree > 0) {
    reasons.push({
      tone: "good",
      text: `Lấy ${fmt(takeFromFree)} từ phần dùng tự do của Tiết kiệm tự do (${fmt(input.free.spendable)}), không đụng quỹ khẩn cấp.`,
    });
  }
  if (fromBudget > 0) {
    reasons.push({
      tone: "good",
      text: `${fmt(fromBudget)} lấy từ ngân sách gửi về nhà đã dành sẵn trong kỳ.`,
    });
  }
  const urgent =
    advice?.nextEvent !== null &&
    advice?.nextEvent !== undefined &&
    advice.nextEvent.daysLeft <= 21;
  const verdict: SendSummary["verdict"] =
    totalJpy <= 0
      ? "khong_nen"
      : strongBad > 0 && !urgent
        ? "khong_nen"
        : bad === 0 || (good >= 2 && bad <= 1)
          ? "nen_gui"
          : "can_nhac";
  return {
    totalJpy,
    fromFree,
    fromBooks,
    fromGoals,
    fromBudget,
    feeJpy,
    feePct,
    rate,
    sendVnd,
    receiveVnd: receive,
    extraIfGoodRateVnd,
    spread,
    bonus,
    interestLost,
    intoReserve,
    reserve: input.free.reserve,
    goalsDelayed,
    verdict,
    verdictLabel:
      verdict === "nen_gui" ? "Nên gửi" : verdict === "can_nhac" ? "Cân nhắc thêm" : "Chưa nên gửi",
    reasons,
  };
}
