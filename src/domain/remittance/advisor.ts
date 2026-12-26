/**
 * D52: "Khi nào nên gửi tiền về nhà, gửi bao nhiêu" — hàm thuần. Gộp:
 * 1. Tỷ giá 6 tháng: phân vị của hôm nay trong 180 ngày, trung bình 30/90/180, xu hướng (trung bình
 *    7 ngày so với 30 ngày), độ dao động.
 * 2. Lịch sử gửi 6 tháng: mỗi tháng gửi bao nhiêu, tỷ giá đã được so với trung bình, ngày hay gửi.
 * 3. Năng lực: thu, chi (không tính tiền gửi) trung bình 6 tháng ⇒ mức gửi bền vững mỗi tháng.
 * 4. Hiện tại: tiền khả dụng đến kỳ lương − ngân sách còn phải tiêu − quỹ khẩn cấp muốn giữ.
 * 5. Mục tiêu tháng, dịp sắp tới (Tết, dịp người dùng thêm) và phí dịch vụ gửi.
 * App KHÔNG dự đoán tỷ giá; chỉ so với 6 tháng qua và nói rõ điều đó.
 */
import type { RemitRecipient } from "./dependents";
import { addDays, diffDays, parseLocalDate, type LocalDate } from "@/domain/dates";
import type { FxPoint } from "./index";
import { EMERGENCY_RESERVE_PCT, emergencyReserve } from "@/domain/savings-pool";

// ---------------------------------------------------------------------------
// Kiểu
// ---------------------------------------------------------------------------

export interface RemitEvent {
  name: string;
  date: LocalDate;
  /** Số ₫ cần gửi cho dịp này; null = không đặt. */
  amountVnd: number | null;
}

export interface RemitPlan {
  /** Mục tiêu gửi mỗi tháng (¥); null = dùng mức bền vững tính từ 6 tháng. */
  monthlyTargetJpy: number | null;
  /** Phí cố định mỗi lần gửi (¥). */
  feeFixedJpy: number;
  /** Chênh tỷ giá/phí theo % của dịch vụ (0,5 = 0,5 %). */
  feePct: number;
  /** Phí tối đa chấp nhận cho một lần gửi (% số gửi); quá mức này thì khuyên gom lại gửi một lần. */
  maxFeePct: number;
  /** Dịp cần gửi do người dùng thêm (Tết được tự thêm). */
  events: RemitEvent[];
  // --- D57: chiến thuật gửi hằng tháng ---
  /** Khung ngày gửi trong tháng (lương về). */
  windowStartDay: number;
  windowEndDay: number;
  /** Khoảng cách tỷ giá dịch vụ so với giá giữa thị trường tối đa để "chuyển luôn" (%). */
  maxSpreadPct: number;
  /** Dịch vụ gửi chính. */
  service: string;
  /** Phí theo bậc số gửi (trả thêm, không trừ vào số đổi); rỗng = dùng phí cố định + %. */
  feeTiers: FeeTier[];
  /** Ngày cần dùng tiền ở Việt Nam (6 tháng trước ngày này thì không tái tục). */
  usageDate: LocalDate | null;
  /** Tiền ở quê: lãi suất %/năm và kỳ hạn sổ (tháng). */
  vnRatePct: number;
  vnTermMonths: number;
  /** Số ₫ đã có ở quê trước khi ghi trong app, và tính từ ngày nào. */
  vnOpeningVnd: number;
  vnOpeningDate: LocalDate | null;
  // --- D58: người nhận (扶養控除) ---
  recipients: RemitRecipient[];
  defaultRecipientId: string | null;
  // --- D59 ---
  dependentBufferJpy: number;
  dependentRule2028: boolean;
}

export interface FeeTier {
  /** Áp cho lệnh có số gửi ≤ mức này (¥). */
  upToJpy: number;
  feeJpy: number;
}

/** DCOM: ≤ 25 man ¥1.000, ≤ 100 man ¥1.750. */
export const DCOM_FEE_TIERS: FeeTier[] = [
  { upToJpy: 250_000, feeJpy: 1_000 },
  { upToJpy: 1_000_000, feeJpy: 1_750 },
];

export const DEFAULT_REMIT_PLAN: RemitPlan = {
  monthlyTargetJpy: null,
  feeFixedJpy: 0,
  feePct: 0,
  maxFeePct: 1,
  events: [],
  windowStartDay: 15,
  windowEndDay: 18,
  maxSpreadPct: 0.35,
  service: "DCOM",
  feeTiers: [],
  usageDate: null,
  vnRatePct: 6.65,
  vnTermMonths: 6,
  vnOpeningVnd: 0,
  vnOpeningDate: null,
  recipients: [],
  defaultRecipientId: null,
  dependentBufferJpy: 5_000,
  dependentRule2028: false,
};

/**
 * D57: kế hoạch đã lưu trước khi có chiến thuật (thiếu các trường mới) ⇒ áp mặc định của chiến
 * thuật: 15 man/tháng qua DCOM, phí theo bậc DCOM.
 */
export function withStrategyDefaults(stored: Partial<RemitPlan> | null | undefined): RemitPlan {
  const legacy = !stored || stored.windowStartDay === undefined;
  return {
    ...DEFAULT_REMIT_PLAN,
    ...(legacy ? { monthlyTargetJpy: 150_000, feeTiers: DCOM_FEE_TIERS } : {}),
    ...(stored ?? {}),
    ...(legacy && (stored?.monthlyTargetJpy ?? null) === null ? { monthlyTargetJpy: 150_000 } : {}),
    ...(legacy ? { feeTiers: DCOM_FEE_TIERS } : {}),
  };
}

/** Phí bậc cho số gửi; null khi không dùng bậc hoặc vượt bậc cao nhất. */
export function tierFee(plan: RemitPlan, amountJpy: number): number | null {
  if (plan.feeTiers.length === 0 || amountJpy <= 0) return null;
  const sorted = [...plan.feeTiers].sort((a, b) => a.upToJpy - b.upToJpy);
  return (sorted.find((t) => amountJpy <= t.upToJpy) ?? sorted[sorted.length - 1]!).feeJpy;
}

export interface MonthFlow {
  /** "YYYY-MM". */
  month: string;
  income: number;
  /** Chi tiêu không tính tiền gửi về nhà (chi − hoàn). */
  expense: number;
  remit: number;
}

export interface RemitAdvisorInput {
  today: LocalDate;
  fx: readonly FxPoint[];
  /** Các lần gửi (khoản chi danh mục gửi tiền) trong ~13 tháng. */
  sends: readonly { date: LocalDate; amount: number }[];
  /** Thu/chi/gửi theo tháng, gồm 6 tháng trọn trước và tháng hiện tại. */
  months: readonly MonthFlow[];
  availableUntilPayday: number;
  budgetRemaining: number;
  /** D53: Tiết kiệm tự do hiện tại; quỹ khẩn cấp = 20 % số này, không đem gửi. */
  freeSavings: number;
  nextPayday: LocalDate;
  /** Khoản phải trả từ nay tới hết tầm dự báo (¥ dương). */
  upcoming: readonly { date: LocalDate; label: string; amount: number }[];
  plan: RemitPlan;
  /** Mức báo tỷ giá người dùng đã đặt. */
  alertRate: number | null;
}

export type RemitVerdict =
  | "send_now"
  | "send_part"
  | "wait"
  /** Số gửi được bây giờ nhỏ, phí tính ra quá cao: gom tới sau ngày lương rồi gửi một lần. */
  | "accumulate"
  | "no_money"
  | "no_data";

export interface RemitAdvice {
  verdict: RemitVerdict;
  /** Một câu kết luận. */
  headline: string;
  /** 0–100: càng cao càng nên gửi bây giờ. */
  score: number;
  /** Số nên gửi lần này (¥, đã làm tròn); 0 khi chờ. */
  suggestedJpy: number;
  suggestedVnd: number;
  /** Số nhận được sau phí (₫). */
  receiveVnd: number;
  feeJpy: number;
  /** Phần để gửi sau (send_part / wait), và mức tỷ giá nên chờ. */
  later: { amountJpy: number; atRate: number; deadline: LocalDate | null } | null;
  /** Tối đa gửi được mà vẫn đủ trả, tiêu và giữ quỹ khẩn cấp. */
  maxSendJpy: number;
  reasons: { tone: "good" | "bad" | "info"; text: string }[];
  fx: {
    rate: number;
    date: LocalDate;
    avg30: number;
    avg90: number;
    avg180: number;
    high180: number;
    low180: number;
    /** Hôm nay cao hơn bao nhiêu % số ngày trong khoảng có dữ liệu (tối đa 180 ngày). */
    percentile: number;
    /** Trung bình 7 ngày so với 30 ngày (%). */
    trendPct: number;
    /** Độ lệch chuẩn biến động ngày (%) trong 30 ngày. */
    volatilityPct: number;
    coverageDays: number;
    /** Mức tỷ giá "tốt" để đặt báo: phân vị 75 của 180 ngày. */
    goodRate: number;
  } | null;
  history: {
    months: { month: string; jpy: number; vnd: number; avgRate: number | null }[];
    total6: number;
    avgPerMonth6: number;
    sends6: number;
    /** Tỷ giá trung bình bạn đã được (theo số tiền) và trung bình thị trường cùng khoảng. */
    achievedRate: number | null;
    marketRate: number | null;
    /** (achieved − market) × tổng gửi: lời (+) / lỗ (−) ₫ do chọn thời điểm. */
    timingGainVnd: number | null;
    /** Ngày trong tháng hay gửi (trung vị). */
    typicalDay: number | null;
  };
  capacity: {
    monthsWithData: number;
    avgIncome: number;
    avgExpense: number;
    /** Thu − chi trung bình: mức có thể gửi + để dành mỗi tháng. */
    avgSurplus: number;
    /** Mức gửi bền vững: 80 % phần dư (giữ 20 % làm đệm). */
    sustainableMonthly: number;
    /** Gửi trung bình đang vượt mức dư? */
    overSending: boolean;
  };
  month: {
    sentJpy: number;
    targetJpy: number;
    leftJpy: number;
    targetSource: "plan" | "sustainable";
  };
  nextEvent: {
    name: string;
    date: LocalDate;
    daysLeft: number;
    needVnd: number | null;
    needJpy: number | null;
  } | null;
  money: {
    availableUntilPayday: number;
    budgetRemaining: number;
    keepJpy: number;
    upcomingTotal: number;
    nextPayday: LocalDate;
  };
  /** Lần gửi ít nhất để phí ≤ `maxFeePct` (null khi không có phí cố định). */
  minEfficientJpy: number | null;
  /**
   * Gửi một lần cho đáng: gửi ngay hết số an toàn, hay gom tới sau ngày lương (ước tính bằng số
   * an toàn hiện tại + phần dư trung bình một tháng).
   */
  batch: {
    nowJpy: number;
    nowFeeJpy: number;
    nowFeePct: number | null;
    nowReceiveVnd: number;
    afterPaydayJpy: number;
    afterPaydayFeeJpy: number;
    afterPaydayFeePct: number | null;
    afterPaydayReceiveVnd: number;
    /** Phí tiết kiệm được nếu gom thay vì gửi bây giờ rồi gửi thêm lần nữa sau lương. */
    savedFeeJpy: number;
  };
}

// ---------------------------------------------------------------------------
// Tiện ích
// ---------------------------------------------------------------------------

/** Mùng 1 Tết Nguyên đán (âm lịch Việt Nam). */
export const TET_DATES: readonly LocalDate[] = [
  "2027-02-06",
  "2028-01-26",
  "2029-02-13",
  "2030-02-03",
] as LocalDate[];

const r2 = (n: number) => Math.round(n * 100) / 100;
const floorTo = (n: number, step: number) => (n <= 0 ? 0 : Math.floor(n / step) * step);
const mean = (xs: readonly number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

function median(xs: readonly number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function quantile(xs: readonly number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** Tỷ giá ngày gần nhất ≤ `date` (điểm sắp theo ngày tăng dần). */
export function rateOn(fx: readonly FxPoint[], date: LocalDate): number | null {
  let found: number | null = null;
  for (const p of fx) {
    if (p.date > date) break;
    found = p.rate;
  }
  return found ?? fx[0]?.rate ?? null;
}

/** Phí của một lần gửi tính theo % số gửi (null khi số gửi = 0). */
export function feePctOf(plan: RemitPlan, amountJpy: number): number | null {
  if (amountJpy <= 0) return null;
  return r2((remitFee(plan, amountJpy) / amountJpy) * 100);
}

export function remitFee(plan: RemitPlan, amountJpy: number): number {
  if (amountJpy <= 0) return 0;
  const tier = tierFee(plan, amountJpy);
  if (tier !== null) return Math.round(tier + (amountJpy * plan.feePct) / 100);
  return Math.round(plan.feeFixedJpy + (amountJpy * plan.feePct) / 100);
}

/**
 * Số ₫ nhận được. Phí bậc (DCOM) trả thêm ngoài số gửi nên không trừ vào số đổi; phí cố định kiểu
 * cũ thì trừ vào số gửi. Phí % (chênh tỷ giá) luôn trừ vào số đổi.
 */
export function receiveVnd(plan: RemitPlan, amountJpy: number, rate: number): number {
  const net =
    tierFee(plan, amountJpy) !== null
      ? Math.max(0, amountJpy * (1 - plan.feePct / 100))
      : Math.max(0, amountJpy - remitFee(plan, amountJpy));
  return Math.round((net * rate) / 1_000) * 1_000;
}

/** Thống kê tỷ giá 180 ngày tới `today`. */
export function fxWindowStats(fx: readonly FxPoint[], today: LocalDate) {
  const from = addDays(today, -180);
  const win = fx.filter((p) => p.date >= from && p.date <= today);
  if (win.length === 0) return null;
  const latest = win[win.length - 1]!;
  const rates = win.map((p) => p.rate);
  const within = (days: number) =>
    win.filter((p) => p.date >= addDays(latest.date, -(days - 1))).map((p) => p.rate);
  const r30 = within(30);
  const r7 = within(7);
  const below = rates.filter((r) => r < latest.rate).length;
  const equal = rates.filter((r) => r === latest.rate).length;
  const daily: number[] = [];
  const last30 = win.filter((p) => p.date >= addDays(latest.date, -30));
  for (let i = 1; i < last30.length; i++)
    daily.push(((last30[i]!.rate - last30[i - 1]!.rate) / last30[i - 1]!.rate) * 100);
  const sd = Math.sqrt(mean(daily.map((d) => (d - mean(daily)) ** 2)));
  const avg30 = mean(r30);
  return {
    rate: latest.rate,
    date: latest.date,
    avg30: r2(avg30),
    avg90: r2(mean(within(90))),
    avg180: r2(mean(rates)),
    high180: Math.max(...rates),
    low180: Math.min(...rates),
    percentile: Math.round(((below + equal / 2) / rates.length) * 100),
    trendPct: r2(((mean(r7) - avg30) / avg30) * 100),
    volatilityPct: r2(sd),
    coverageDays: diffDays(win[0]!.date, latest.date) + 1,
    goodRate: r2(quantile(rates, 0.75)),
  };
}

const monthKey = (d: LocalDate) => d.slice(0, 7);

function lastMonthKeys(today: LocalDate, n: number): string[] {
  const p = parseLocalDate(today);
  const out: string[] = [];
  for (let i = n; i >= 1; i--) {
    const m = p.month - i;
    const y = p.year + Math.floor((m - 1) / 12);
    const mm = ((((m - 1) % 12) + 12) % 12) + 1;
    out.push(`${y}-${String(mm).padStart(2, "0")}`);
  }
  return out;
}

function endOfMonth(today: LocalDate): LocalDate {
  const p = parseLocalDate(today);
  const next =
    p.month === 12 ? `${p.year + 1}-01-01` : `${p.year}-${String(p.month + 1).padStart(2, "0")}-01`;
  return addDays(next as LocalDate, -1);
}

// ---------------------------------------------------------------------------
// Bộ tính
// ---------------------------------------------------------------------------

export function adviseRemittance(
  input: RemitAdvisorInput,
  fmt: (jpy: number) => string,
): RemitAdvice {
  const { today, plan } = input;
  const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(Math.round(n))} ₫`;
  const rateText = (r: number) => r.toFixed(2).replace(".", ",");
  const fx = fxWindowStats(input.fx, today);
  const rate = fx?.rate ?? null;

  // 2. Lịch sử 6 tháng trọn + tháng này.
  const keys6 = lastMonthKeys(today, 6);
  const thisMonth = monthKey(today);
  const from6 = `${keys6[0]}-01`;
  const sends6 = input.sends.filter((s) => s.date >= from6 && s.date <= today && s.amount > 0);
  const histMonths = [...keys6, thisMonth].map((m) => {
    const list = sends6.filter((s) => monthKey(s.date) === m);
    const jpy = list.reduce((a, s) => a + s.amount, 0);
    let vndSum = 0;
    let rated = 0;
    for (const s of list) {
      const r = rateOn(input.fx, s.date);
      if (r !== null) {
        vndSum += s.amount * r;
        rated += s.amount;
      }
    }
    return {
      month: m,
      jpy,
      vnd: Math.round(vndSum / 1_000) * 1_000,
      avgRate: rated > 0 ? r2(vndSum / rated) : null,
    };
  });
  const full6 = histMonths.slice(0, 6);
  const total6 = full6.reduce((a, m) => a + m.jpy, 0);
  let achievedNum = 0;
  let achievedDen = 0;
  for (const s of sends6) {
    const r = rateOn(input.fx, s.date);
    if (r !== null) {
      achievedNum += s.amount * r;
      achievedDen += s.amount;
    }
  }
  const marketWin = input.fx.filter((p) => p.date >= from6 && p.date <= today).map((p) => p.rate);
  const achievedRate = achievedDen > 0 ? r2(achievedNum / achievedDen) : null;
  const marketRate = marketWin.length ? r2(mean(marketWin)) : null;
  const history: RemitAdvice["history"] = {
    months: histMonths,
    total6,
    avgPerMonth6: Math.round(total6 / 6),
    sends6: sends6.filter((s) => s.date < `${thisMonth}-01`).length,
    achievedRate,
    marketRate,
    timingGainVnd:
      achievedRate !== null && marketRate !== null
        ? Math.round(((achievedRate - marketRate) * achievedDen) / 1_000) * 1_000
        : null,
    typicalDay: median(sends6.map((s) => parseLocalDate(s.date).day)),
  };

  // 3. Năng lực (6 tháng trọn có thu nhập).
  const flows6 = input.months.filter((m) => keys6.includes(m.month));
  const withData = flows6.filter((m) => m.income > 0 || m.expense > 0);
  const avgIncome = Math.round(mean(withData.map((m) => m.income)));
  const avgExpense = Math.round(mean(withData.map((m) => m.expense)));
  const avgSurplus = avgIncome - avgExpense;
  const sustainableMonthly = floorTo(avgSurplus * 0.8, 1_000);
  const capacity: RemitAdvice["capacity"] = {
    monthsWithData: withData.length,
    avgIncome,
    avgExpense,
    avgSurplus,
    sustainableMonthly,
    overSending: withData.length >= 3 && history.avgPerMonth6 > Math.max(0, avgSurplus),
  };

  // 4. Tiền hiện có: không quá phần dùng tự do của Tiết kiệm tự do (giữ quỹ khẩn cấp 20 %) và
  // không quá tiền dư tới kỳ lương sau ngân sách còn phải tiêu.
  const keepJpy = emergencyReserve(input.freeSavings);
  const spendable = Math.max(0, input.freeSavings - keepJpy);
  const room = input.availableUntilPayday - Math.max(0, input.budgetRemaining);
  const maxSendJpy = floorTo(Math.min(room, spendable), 1_000);
  const money: RemitAdvice["money"] = {
    availableUntilPayday: input.availableUntilPayday,
    budgetRemaining: input.budgetRemaining,
    keepJpy,
    upcomingTotal: input.upcoming.reduce((a, u) => a + u.amount, 0),
    nextPayday: input.nextPayday,
  };

  // 5. Mục tiêu tháng, dịp, phí.
  const sentThisMonth = histMonths[histMonths.length - 1]!.jpy;
  const targetJpy = plan.monthlyTargetJpy ?? sustainableMonthly;
  const month: RemitAdvice["month"] = {
    sentJpy: sentThisMonth,
    targetJpy,
    leftJpy: Math.max(0, targetJpy - sentThisMonth),
    targetSource: plan.monthlyTargetJpy !== null ? "plan" : "sustainable",
  };
  const events: RemitEvent[] = [
    ...plan.events,
    ...TET_DATES.filter((d) => !plan.events.some((e) => e.date === d)).map((d) => ({
      name: "Tết Nguyên đán",
      date: d,
      amountVnd: null,
    })),
  ]
    .filter((e) => e.date >= today && diffDays(today, e.date) <= 120)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  const ev = events[0];
  const nextEvent: RemitAdvice["nextEvent"] = ev
    ? {
        name: ev.name,
        date: ev.date,
        daysLeft: diffDays(today, ev.date),
        needVnd: ev.amountVnd,
        needJpy: ev.amountVnd && rate ? Math.ceil(ev.amountVnd / rate / 1_000) * 1_000 : null,
      }
    : null;
  const maxFeePct = plan.maxFeePct > 0 ? plan.maxFeePct : 1;
  const minEfficientJpy =
    plan.feeFixedJpy > 0 && plan.feePct < maxFeePct
      ? Math.ceil(plan.feeFixedJpy / ((maxFeePct - plan.feePct) / 100) / 1_000) * 1_000
      : null;
  const afterPaydayJpy = floorTo(maxSendJpy + Math.max(0, avgSurplus), 1_000);
  const rateNow = fx?.rate ?? 0;
  const batch: RemitAdvice["batch"] = {
    nowJpy: maxSendJpy,
    nowFeeJpy: remitFee(plan, maxSendJpy),
    nowFeePct: feePctOf(plan, maxSendJpy),
    nowReceiveVnd: rateNow ? receiveVnd(plan, maxSendJpy, rateNow) : 0,
    afterPaydayJpy,
    afterPaydayFeeJpy: remitFee(plan, afterPaydayJpy),
    afterPaydayFeePct: feePctOf(plan, afterPaydayJpy),
    afterPaydayReceiveVnd: rateNow ? receiveVnd(plan, afterPaydayJpy, rateNow) : 0,
    savedFeeJpy: maxSendJpy > 0 && afterPaydayJpy > maxSendJpy ? plan.feeFixedJpy : 0,
  };

  const base = { maxSendJpy, history, capacity, month, nextEvent, money, minEfficientJpy, batch };
  const reasons: RemitAdvice["reasons"] = [];

  if (!fx || rate === null) {
    return {
      ...base,
      verdict: "no_data",
      headline: "Chưa có tỷ giá để phân tích. Bấm Cập nhật tỷ giá rồi thử lại.",
      score: 0,
      suggestedJpy: 0,
      suggestedVnd: 0,
      receiveVnd: 0,
      feeJpy: 0,
      later: null,
      reasons,
      fx: null,
    };
  }

  // Lý do về tỷ giá.
  const p = fx.percentile;
  reasons.push({
    tone: p >= 70 ? "good" : p < 40 ? "bad" : "info",
    text: `Tỷ giá hôm nay 1 ¥ = ${rateText(fx.rate)} ₫, cao hơn ${p}% số ngày trong ${Math.min(180, fx.coverageDays)} ngày qua (thấp nhất ${rateText(fx.low180)}, cao nhất ${rateText(fx.high180)}).`,
  });
  reasons.push({
    tone: fx.rate >= fx.avg180 ? "good" : "bad",
    text: `So với trung bình: 30 ngày ${rateText(fx.avg30)}, 90 ngày ${rateText(fx.avg90)}, 180 ngày ${rateText(fx.avg180)}.`,
  });
  if (Math.abs(fx.trendPct) >= 0.3) {
    reasons.push({
      tone: "info",
      text:
        fx.trendPct > 0
          ? `Tuần này yên đang lên (+${rateText(fx.trendPct)}% so với trung bình 30 ngày). Xu hướng ngắn hạn không chắc kéo dài.`
          : `Tuần này yên đang xuống (${rateText(fx.trendPct)}% so với trung bình 30 ngày). Chờ có thể được thêm, cũng có thể giảm tiếp.`,
    });
  }
  if (fx.coverageDays < 90) {
    reasons.push({
      tone: "info",
      text: `Mới có tỷ giá ${fx.coverageDays} ngày nên đánh giá còn thô; app đang tải thêm lịch sử 6 tháng.`,
    });
  }

  // Lý do về tiền.
  if (capacity.monthsWithData >= 2) {
    reasons.push({
      tone: capacity.overSending ? "bad" : "info",
      text: capacity.overSending
        ? `6 tháng qua bạn gửi trung bình ${fmt(history.avgPerMonth6)}/tháng, nhiều hơn phần dư trung bình ${fmt(Math.max(0, avgSurplus))}/tháng (thu ${fmt(avgIncome)} − chi ${fmt(avgExpense)}): tiền để dành đang hụt dần.`
        : `Thu trung bình ${fmt(avgIncome)}, chi ${fmt(avgExpense)}/tháng ⇒ dư ${fmt(avgSurplus)}; gửi đều khoảng ${fmt(sustainableMonthly)}/tháng là bền.`,
    });
  }
  reasons.push({
    tone: maxSendJpy > 0 ? "good" : "bad",
    text:
      maxSendJpy > 0
        ? `Gửi tối đa ${fmt(maxSendJpy)} mà vẫn đủ trả các khoản tới ngày lương ${input.nextPayday.slice(8)}/${input.nextPayday.slice(5, 7)}, tiêu theo ngân sách (${fmt(Math.max(0, input.budgetRemaining))}) và giữ quỹ khẩn cấp ${EMERGENCY_RESERVE_PCT}% Tiết kiệm tự do (${fmt(keepJpy)}).`
        : input.freeSavings <= 0
          ? `Lúc này Tiết kiệm tự do đang hết (${fmt(input.freeSavings)}), chưa có tiền dư để gửi.`
          : `Lúc này chưa dư: tiền khả dụng tới ngày lương ${fmt(input.availableUntilPayday)} chưa đủ cho ngân sách còn lại ${fmt(Math.max(0, input.budgetRemaining))}, hoặc chỉ còn quỹ khẩn cấp ${fmt(keepJpy)}.`,
  });
  if (targetJpy > 0) {
    reasons.push({
      tone: month.leftJpy > 0 ? "info" : "good",
      text:
        month.leftJpy > 0
          ? `Tháng này đã gửi ${fmt(sentThisMonth)} / ${month.targetSource === "plan" ? "mục tiêu" : "mức bền vững"} ${fmt(targetJpy)}, còn ${fmt(month.leftJpy)}.`
          : `Tháng này đã gửi ${fmt(sentThisMonth)}, đủ ${month.targetSource === "plan" ? "mục tiêu" : "mức bền vững"} ${fmt(targetJpy)}.`,
    });
  }
  if (nextEvent) {
    reasons.push({
      tone: nextEvent.daysLeft <= 21 ? "bad" : "info",
      text: `${nextEvent.name} ${nextEvent.date.slice(8)}/${nextEvent.date.slice(5, 7)}, còn ${nextEvent.daysLeft} ngày${nextEvent.needVnd ? `: cần ${vnd(nextEvent.needVnd)} ≈ ${fmt(nextEvent.needJpy ?? 0)} theo tỷ giá hôm nay` : "; thường cần gửi trước khoảng 1–2 tuần"}.`,
    });
  }
  if (
    history.achievedRate !== null &&
    history.marketRate !== null &&
    history.timingGainVnd !== null
  ) {
    reasons.push({
      tone: history.timingGainVnd >= 0 ? "good" : "info",
      text: `6 tháng qua bạn gửi ở tỷ giá trung bình ${rateText(history.achievedRate)}, thị trường trung bình ${rateText(history.marketRate)} ⇒ ${history.timingGainVnd >= 0 ? "được thêm" : "hụt"} khoảng ${vnd(Math.abs(history.timingGainVnd))} nhờ chọn thời điểm.`,
    });
  }

  // Quyết định.
  const eventNeedJpy = nextEvent?.needJpy ?? 0;
  const eventUrgent = nextEvent !== null && nextEvent.daysLeft <= 21;
  const monthEndSoon = diffDays(today, endOfMonth(today)) <= 5;
  const need = Math.max(month.leftJpy, eventUrgent ? eventNeedJpy : 0);
  const urgent =
    (monthEndSoon && month.leftJpy > 0) || (eventUrgent && (eventNeedJpy > 0 || need > 0));
  const roundSend = (n: number) => floorTo(Math.min(n, maxSendJpy), 1_000);
  const deadline = eventUrgent ? addDays(nextEvent!.date, -7) : endOfMonth(today);

  // Số cần gửi "bình thường": phần còn thiếu của tháng/dịp; chưa có mục tiêu thì nửa số dư.
  const planned = need > 0 ? need : targetJpy > 0 ? 0 : floorTo(maxSendJpy / 2, 1_000);
  let verdict: RemitVerdict;
  let suggestedJpy = 0;
  let later: RemitAdvice["later"] = null;
  if (maxSendJpy <= 0) {
    verdict = "no_money";
  } else if (p >= 75) {
    // Tỷ giá cao: gửi phần cần, cộng gửi trước nửa phần của tháng sau (nếu có mục tiêu).
    verdict = "send_now";
    suggestedJpy = roundSend(planned + (targetJpy > 0 ? targetJpy / 2 : 0));
  } else if (urgent && need > 0) {
    verdict = "send_now";
    suggestedJpy = roundSend(need);
  } else if (p >= 45 && planned > 0) {
    verdict = "send_part";
    const total = roundSend(planned);
    suggestedJpy = floorTo(total / 2, 1_000);
    later = { amountJpy: total - suggestedJpy, atRate: fx.goodRate, deadline };
  } else {
    verdict = "wait";
    later = {
      amountJpy: roundSend(planned),
      atRate: Math.max(fx.goodRate, fx.avg30),
      deadline: planned > 0 ? deadline : null,
    };
  }
  if ((verdict === "send_now" || verdict === "send_part") && suggestedJpy <= 0) {
    verdict = "wait";
    later = { amountJpy: roundSend(planned), atRate: fx.goodRate, deadline: null };
  }
  // Gửi một lần cho đáng: phí của lần gửi không được vượt `maxFeePct` (trừ khi đang gấp).
  const tooPricey = (n: number) => (feePctOf(plan, n) ?? 0) > maxFeePct;
  if (verdict === "send_part" && later && plan.feeFixedJpy > 0 && tooPricey(suggestedJpy)) {
    // Chia đôi thì mất phí cố định hai lần: gửi gộp một lần nếu tổng đã đáng.
    const total = suggestedJpy + later.amountJpy;
    if (!tooPricey(total)) {
      verdict = "send_now";
      suggestedJpy = total;
      later = null;
    }
  }
  if ((verdict === "send_now" || verdict === "send_part") && tooPricey(suggestedJpy) && !urgent) {
    if (minEfficientJpy !== null && maxSendJpy >= minEfficientJpy) {
      // Nâng lên mức đáng gửi (vẫn trong giới hạn an toàn).
      suggestedJpy = roundSend(Math.max(suggestedJpy, minEfficientJpy));
      if (later) later = { ...later, amountJpy: Math.max(0, later.amountJpy - suggestedJpy) };
    } else {
      verdict = "accumulate";
      suggestedJpy = 0;
      later = { amountJpy: afterPaydayJpy, atRate: fx.goodRate, deadline: input.nextPayday };
    }
  }
  if (plan.feeFixedJpy > 0 || plan.feePct > 0) {
    const pctNow = feePctOf(plan, maxSendJpy);
    const pctAfter = feePctOf(plan, afterPaydayJpy);
    if (pctNow !== null) {
      reasons.push({
        tone: pctNow > maxFeePct ? "bad" : "good",
        text: `Gửi ngay hết số an toàn ${fmt(maxSendJpy)} thì phí ${fmt(remitFee(plan, maxSendJpy))} (${rateText(pctNow)} %)${pctAfter !== null && afterPaydayJpy > maxSendJpy ? `; gom tới sau ngày lương khoảng ${fmt(afterPaydayJpy)} thì phí ${fmt(remitFee(plan, afterPaydayJpy))} (${rateText(pctAfter)} %)` : ""}.`,
      });
    }
    if (minEfficientJpy !== null) {
      reasons.push({
        tone: "info",
        text: `Phí cố định ${fmt(plan.feeFixedJpy)} mỗi lần: gửi từ ${fmt(minEfficientJpy)} trở lên thì phí không quá ${rateText(maxFeePct)} %. Ít lần, mỗi lần nhiều sẽ đỡ phí.`,
      });
    }
  }

  const feeJpy = remitFee(plan, suggestedJpy);
  const suggestedVnd = Math.round((suggestedJpy * rate) / 1_000) * 1_000;
  const urgency = urgent ? 1 : monthEndSoon ? 0.5 : 0;
  const readiness =
    maxSendJpy > 0 ? Math.min(1, maxSendJpy / Math.max(1, targetJpy || maxSendJpy)) : 0;
  const trendFactor = Math.max(-1, Math.min(1, fx.trendPct / 1));
  const score = Math.max(
    0,
    Math.min(
      100,
      Math.round(0.5 * p + 25 * urgency + 15 * readiness + (10 * (trendFactor + 1)) / 2),
    ),
  );
  const atRateText = later ? rateText(later.atRate) : "";
  const deadlineText = later?.deadline
    ? `${later.deadline.slice(8)}/${later.deadline.slice(5, 7)}`
    : "";
  const headline =
    verdict === "send_now"
      ? urgent && p < 75
        ? `Nên gửi ${fmt(suggestedJpy)} ngay vì ${eventUrgent ? `sắp ${nextEvent!.name}` : "sắp hết tháng"}, dù tỷ giá chỉ ở mức trung bình.`
        : `Tỷ giá đang cao (hơn ${p}% số ngày gần đây): nên gửi ${fmt(suggestedJpy)} bây giờ.`
      : verdict === "send_part"
        ? `Tỷ giá ở mức khá: gửi trước ${fmt(suggestedJpy)}, phần ${fmt(later!.amountJpy)} còn lại chờ 1 ¥ ≥ ${atRateText} ₫ (muộn nhất ${deadlineText}).`
        : verdict === "wait"
          ? later && later.amountJpy === 0
            ? `${targetJpy > 0 && month.leftJpy === 0 ? "Tháng này đã gửi đủ. " : ""}Muốn gửi thêm thì chờ 1 ¥ ≥ ${atRateText} ₫ (cao hơn 75% số ngày gần đây).`
            : `Tỷ giá đang thấp (chỉ hơn ${p}% số ngày gần đây): nên chờ tới khi 1 ¥ ≥ ${atRateText} ₫${deadlineText ? `, muộn nhất ${deadlineText} thì vẫn gửi ${fmt(later?.amountJpy ?? 0)}` : ""}.`
          : verdict === "accumulate"
            ? `Bây giờ gửi được ${fmt(maxSendJpy)} nhưng phí tới ${rateText(feePctOf(plan, maxSendJpy) ?? 0)} %: nên gom tới sau ngày lương ${input.nextPayday.slice(8)}/${input.nextPayday.slice(5, 7)} (khoảng ${fmt(afterPaydayJpy)}) rồi gửi một lần.`
            : `Lúc này chưa có tiền dư để gửi an toàn; xem lại sau ngày lương ${input.nextPayday.slice(8)}/${input.nextPayday.slice(5, 7)}.`;

  return {
    ...base,
    verdict,
    headline,
    score,
    suggestedJpy,
    suggestedVnd,
    receiveVnd: receiveVnd(plan, suggestedJpy, rate),
    feeJpy,
    later,
    reasons,
    fx,
  };
}
