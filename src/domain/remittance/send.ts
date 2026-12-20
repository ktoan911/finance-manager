/**
 * D53: tóm tắt một lần "Gửi tiền về nhà" trước khi quyết định: lấy từ đâu (Tiết kiệm tự do, rút sổ,
 * rút quỹ mục tiêu), tổng ¥, phí, số ₫ nhận, lãi mất do rút sổ sớm, phần lấn quỹ khẩn cấp, quỹ bị
 * chậm — kèm đánh giá theo luật (AI chỉ diễn giải thêm).
 */
import type { LocalDate } from "@/domain/dates";
import { receiveVnd, remitFee, feePctOf, type RemitAdvice, type RemitPlan } from "./advisor";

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
  /** Nếu chờ tới mức tỷ giá tốt thì nhận thêm khoảng bao nhiêu ₫ (0 khi đang ≥ mức tốt). */
  extraIfGoodRateVnd: number;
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
}): SendSummary {
  const { fmt, plan, advice } = input;
  const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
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
  const rate = advice?.fx?.rate ?? null;
  const feeJpy = remitFee(plan, totalJpy);
  const feePct = feePctOf(plan, totalJpy);
  const sendVnd = rate ? Math.round((totalJpy * rate) / 1_000) * 1_000 : 0;
  const receive = rate ? receiveVnd(plan, totalJpy, rate) : 0;
  const goodRate = advice?.fx?.goodRate ?? null;
  const extraIfGoodRateVnd =
    rate && goodRate && goodRate > rate
      ? Math.round(((goodRate - rate) * Math.max(0, totalJpy - feeJpy)) / 1_000) * 1_000
      : 0;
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

  if (advice?.fx) {
    const p = advice.fx.percentile;
    if (p >= 70) good++;
    if (p < 40) bad++;
    reasons.push({
      tone: p >= 70 ? "good" : p < 40 ? "bad" : "info",
      text: `Tỷ giá hôm nay cao hơn ${p}% số ngày trong 6 tháng.${extraIfGoodRateVnd > 0 ? ` Nếu chờ tới mức tốt (1 ¥ = ${goodRate!.toFixed(2).replace(".", ",")} ₫) nhà nhận thêm khoảng ${vnd(extraIfGoodRateVnd)}.` : ""}`,
    });
  }
  if (advice) {
    if (advice.verdict === "send_now") good++;
    if (
      advice.verdict === "wait" ||
      advice.verdict === "accumulate" ||
      advice.verdict === "no_money"
    )
      bad++;
    reasons.push({ tone: "info", text: `Bộ tính gửi về nhà: ${advice.headline}` });
  }
  if (feePct !== null && (plan.feeFixedJpy > 0 || plan.feePct > 0)) {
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
