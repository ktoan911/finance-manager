import { addDays, diffDays, formatDateFullVi, type LocalDate } from "../dates";
import { formatYen, yen, type Yen } from "../money";
import { valuationOf, type StrategyComparison, type ValuationMode } from "./compare";
import { bookInterest, simulateStrategy, withdrawableOn } from "./engine";
import { ensure } from "./errors";
import { interestForPeriod, MAX_RATE_PPM, RATE_SCALE, type RatePpm } from "./rate";
import type { RequiredMonthlyResult } from "./solve";
import { taxInterest, type TaxProfile } from "./tax";
import {
  STRATEGY_LABELS,
  type DepositProduct,
  type SavingsInput,
  type StrategyKey,
  type StrategyResult,
  type Valuation,
} from "./types";

/**
 * Luật gợi ý G01–G10, G12–G14 (docs/design/savings-rules.md, D15a). G11 (bảo hiểm tiền gửi) để
 * giai đoạn 2. Mỗi luật là hàm thuần trả `SavingsSuggestion | null`; `evaluateSavingsRules` gom lại
 * theo thứ tự hiển thị: cảnh báo → một gợi ý so sánh (G01 hoặc G02) → thông tin.
 */

export type SuggestionCode =
  | "G01"
  | "G02"
  | "G03"
  | "G04"
  | "G05"
  | "G06"
  | "G07"
  | "G08"
  | "G09"
  | "G10"
  | "G12"
  | "G13"
  | "G14";

export type SuggestionSeverity = "info" | "advice" | "warning";

export interface SavingsSuggestion {
  code: SuggestionCode;
  severity: SuggestionSeverity;
  /** Câu tiếng Việt hiển thị được ngay (copy-vi-savings.md). */
  message: string;
  /** Nhãn giả định đi kèm (ví dụ lãi rút sớm đang tạm dùng lãi không kỳ hạn). */
  note?: string;
  /** Số liệu cho "Vì sao có gợi ý này?". */
  data: Readonly<Record<string, unknown>>;
}

const fmtDate = formatDateFullVi;

/** Ngưỡng so sánh G01/G02/G09: `max(¥200, ceil(P × 0,001))`. */
export function comparisonThreshold(totalPrincipal: Yen): Yen {
  return yen(Math.max(200, Math.ceil(totalPrincipal / 1000)));
}

/** Một hàng so sánh cho G01–G03. `withdrawable` = L(d); `null` nếu chưa tính được. */
export interface RuleRow {
  key: string;
  label: string;
  finalTotal: Yen;
  withdrawable: Yen | null;
}

export interface LiquidityNeed {
  amount: Yen;
  date: LocalDate;
}

/** Dựng hàng G01–G03 từ kết quả so sánh; L(d) tính tại ngày cần tiền hoặc ngày xem. */
export function ruleRowsFromComparison(
  comparison: StrategyComparison,
  need?: LiquidityNeed,
): RuleRow[] {
  const date = need?.date ?? comparison.endDate;
  return comparison.ranked.map((r) => ({
    key: r.strategy,
    label: r.label,
    finalTotal: r.finalTotal,
    withdrawable: withdrawableOn(r.result, date),
  }));
}

const byFinalDesc = (rows: readonly RuleRow[]) =>
  [...rows].sort((a, b) => b.finalTotal - a.finalTotal);

const meets = (row: RuleRow, need?: LiquidityNeed) =>
  need === undefined || (row.withdrawable !== null && row.withdrawable >= need.amount);

/** G01 · Khuyên: dẫn đầu rõ ràng (Δ ≥ ngưỡng) và đủ thanh khoản nếu đã nhập nhu cầu. */
export function ruleG01(
  rows: readonly RuleRow[],
  totalPrincipal: Yen,
  need?: LiquidityNeed,
): SavingsSuggestion | null {
  if (rows.length < 2) return null;
  const [first, second] = byFinalDesc(rows) as [RuleRow, RuleRow];
  const delta = first.finalTotal - second.finalTotal;
  const threshold = comparisonThreshold(totalPrincipal);
  if (delta < threshold || !meets(first, need)) return null;
  return {
    code: "G01",
    severity: "advice",
    message: `${first.label} có tổng sau thuế cao nhất trong lần tính này, hơn ${second.label} ${formatYen(delta)}.`,
    data: { leader: first.key, runnerUp: second.key, delta: yen(delta), threshold },
  };
}

/** G02 · Khuyên: các hàng cách mức cao nhất < ngưỡng → ưu tiên thỏa nhu cầu, rồi L(d) cao nhất. */
export function ruleG02(
  rows: readonly RuleRow[],
  totalPrincipal: Yen,
  date: LocalDate,
  need?: LiquidityNeed,
): SavingsSuggestion | null {
  const sorted = byFinalDesc(rows);
  const top = sorted[0];
  if (!top) return null;
  const threshold = comparisonThreshold(totalPrincipal);
  const group = sorted.filter((r) => top.finalTotal - r.finalTotal < threshold);
  if (group.length < 2) return null;
  const pool = group.some((r) => meets(r, need) && need)
    ? group.filter((r) => meets(r, need))
    : group;
  const L = (r: RuleRow) => r.withdrawable ?? -1;
  const note =
    need && !group.some((r) => meets(r, need))
      ? `Các phương án trong nhóm chưa đáp ứng nhu cầu rút ${formatYen(need.amount)}.`
      : undefined;
  const allEqual = group.every((r) => L(r) === L(group[0]!));
  if (allEqual) {
    return {
      code: "G02",
      severity: "advice",
      message: "Các phương án đang ngang nhau về tổng cuối và số rút được.",
      note,
      data: { tie: true, group: group.map((r) => r.key), threshold },
    };
  }
  const chosen = pool.reduce((best, r) => (L(r) > L(best) ? r : best), pool[0]!);
  const other = chosen === top ? group[1]! : top;
  const delta = Math.abs(top.finalTotal - (chosen === top ? other : chosen).finalTotal);
  return {
    code: "G02",
    severity: "advice",
    message: `Chênh ${formatYen(delta)}. ${chosen.label} cho rút được ${formatYen(L(chosen))} vào ${fmtDate(date)} mà không giảm lãi.`,
    note,
    data: {
      tie: false,
      chosen: chosen.key,
      delta: yen(delta),
      withdrawable: chosen.withdrawable,
      date,
      threshold,
    },
  };
}

/** G03 · Cảnh báo: phương án đang chọn có L(d) < A (hoặc chưa tính được L(d)). */
export function ruleG03(
  selected: RuleRow,
  rows: readonly RuleRow[],
  need: LiquidityNeed,
  range: { start: LocalDate; end: LocalDate },
): SavingsSuggestion | null {
  if (need.amount <= 0 || need.date < range.start || need.date > range.end) return null;
  if (selected.withdrawable === null) {
    return {
      code: "G03",
      severity: "warning",
      message: `Chưa đủ dữ liệu để tính số rút được vào ${fmtDate(need.date)}.`,
      data: { missing: true, date: need.date },
    };
  }
  if (selected.withdrawable >= need.amount) return null;
  const shortfall = yen(need.amount - selected.withdrawable);
  const alternative = rows.find((r) => r.withdrawable !== null && r.withdrawable >= need.amount);
  return {
    code: "G03",
    severity: "warning",
    message: `Ngày ${fmtDate(need.date)}, ${selected.label} thiếu ${formatYen(shortfall)} so với số bạn cần rút.`,
    data: {
      missing: false,
      shortfall,
      withdrawable: selected.withdrawable,
      alternative: alternative?.key ?? null,
      allShort: alternative === undefined,
    },
  };
}

/** G04 · Cảnh báo: số khoản đáo hạn **sau** ngày xem (đáo hạn đúng ngày xem không tính). */
export function ruleG04(result: StrategyResult): SavingsSuggestion | null {
  const locked = result.books.filter((b) => b.maturityDate > result.endDate);
  if (locked.length === 0) return null;
  return {
    code: "G04",
    severity: "warning",
    message: `${locked.length} khoản đáo hạn sau ${fmtDate(result.endDate)}. Xem phần phải chờ hoặc ước tính nếu rút trước hạn.`,
    data: {
      count: locked.length,
      lockedPrincipal: result.lockedPrincipal,
      maturities: locked.map((b) => b.maturityDate),
    },
  };
}

export interface EarlyWithdrawalEstimate {
  heldNet: Yen;
  earlyNet: Yen | null;
  ratePpm: RatePpm | null;
  rateSource: "early" | "ordinary_fallback" | "missing";
  /** `heldNet − earlyNet`; `null` khi chưa tính được. */
  diff: Yen | null;
}

/**
 * So lãi ròng giữ đến đáo hạn với rút trước hạn vào `withdrawDate` (D15a-C): lãi rút sớm là lãi đơn
 * theo `earlyWithdrawalRatePpm`, không có thì tạm dùng lãi không kỳ hạn (có nhãn).
 */
export function estimateEarlyWithdrawal(args: {
  principal: Yen;
  ratePpm: RatePpm;
  openDate: LocalDate;
  maturityDate: LocalDate;
  withdrawDate: LocalDate;
  product: DepositProduct;
  tax: TaxProfile;
}): EarlyWithdrawalEstimate {
  ensure(
    args.openDate <= args.withdrawDate && args.withdrawDate <= args.maturityDate,
    "withdrawDate phải nằm trong kỳ của khoản",
  );
  const held = bookInterest(
    args.principal,
    args.ratePpm,
    args.openDate,
    args.maturityDate,
    args.product,
    args.tax,
  );
  const early = args.product.earlyWithdrawalRatePpm ?? null;
  const rate = early ?? args.product.ordinaryRatePpm;
  if (rate === null) {
    return { heldNet: held.net, earlyNet: null, ratePpm: null, rateSource: "missing", diff: null };
  }
  const gross = interestForPeriod(args.principal, rate, args.openDate, args.withdrawDate);
  const earlyNet = taxInterest(gross, args.tax).net;
  return {
    heldNet: held.net,
    earlyNet,
    ratePpm: rate,
    rateSource: early === null ? "ordinary_fallback" : "early",
    diff: yen(held.net - earlyNet),
  };
}

const EARLY_FALLBACK_NOTE =
  "Chưa có điều kiện rút trước hạn. Kết quả này tạm dùng lãi không kỳ hạn do bạn nhập.";

/** G05 · Cảnh báo: rút trước hạn làm lãi ròng thấp hơn chờ đáo hạn ≥ ¥1. */
export function ruleG05(
  estimate: EarlyWithdrawalEstimate,
  withdrawDate: LocalDate,
): SavingsSuggestion | null {
  if (estimate.rateSource === "missing") {
    return {
      code: "G05",
      severity: "warning",
      message: "Chưa tính được số rút sớm vì thiếu điều kiện rút và lãi không kỳ hạn.",
      data: { missing: true, heldNet: estimate.heldNet },
    };
  }
  if (estimate.diff === null || estimate.diff < 1) return null;
  return {
    code: "G05",
    severity: "warning",
    message: `Nếu rút vào ${fmtDate(withdrawDate)}, lãi ròng ước tính thấp hơn ${formatYen(estimate.diff)} so với chờ đáo hạn.`,
    ...(estimate.rateSource === "ordinary_fallback" ? { note: EARLY_FALLBACK_NOTE } : {}),
    data: { ...estimate, withdrawDate },
  };
}

/**
 * G06 · Cảnh báo (hành động của G03): số tiền nhỏ nhất cần giữ ở không kỳ hạn (lấy từ khoản gửi
 * ngày đầu) để L(d) ≥ A, tìm bằng mô phỏng. Không gợi ý nếu giữ tối đa vẫn không đủ.
 */
export function ruleG06(
  input: SavingsInput,
  strategy: StrategyKey,
  need: LiquidityNeed,
  valuation: ValuationMode = "at_end",
): SavingsSuggestion | null {
  if (strategy === "ordinary_only") return null;
  const run = (reserve: number) =>
    simulateStrategy(strategy, { ...input, ordinaryReserve: yen(reserve) });
  const current = input.ordinaryReserve ?? 0;
  const base = run(current);
  if (withdrawableOn(base, need.date) >= need.amount) return null;
  const first = base.deposits[0];
  const firstDeposit = first?.date === input.startDate ? first.amount : 0;
  if (firstDeposit <= current) return null;
  const ok = (r: number) => withdrawableOn(run(r), need.date) >= need.amount;
  if (!ok(firstDeposit)) return null;
  let lo = current;
  let hi = firstDeposit;
  while (hi - lo > 1) {
    const mid = lo + Math.floor((hi - lo) / 2);
    if (ok(mid)) hi = mid;
    else lo = mid;
  }
  const after = run(hi);
  const before = valuationOf(base, valuation)?.finalTotal ?? null;
  const later = valuationOf(after, valuation)?.finalTotal ?? null;
  const shift = yen(hi - current);
  return {
    code: "G06",
    severity: "warning",
    message: `Thử giữ ${formatYen(shift)} ở không kỳ hạn để có đủ ${formatYen(need.amount)} vào ${fmtDate(need.date)}. Xem chênh lệch lãi.`,
    data: {
      shift,
      reserveTotal: yen(hi),
      withdrawableAfter: withdrawableOn(after, need.date),
      interestCost: before !== null && later !== null ? yen(before - later) : null,
    },
  };
}

/** G07 · Thông tin: hai mốc đáo hạn liền nhau cách ≥ 90 ngày (cần ≥ 2 khoản). */
export function ruleG07(result: StrategyResult): SavingsSuggestion | null {
  if (result.books.length < 2) return null;
  const dates = [...new Set(result.books.map((b) => b.maturityDate))].sort();
  let gap = 0;
  let from: LocalDate | null = null;
  for (let i = 1; i < dates.length; i++) {
    const g = diffDays(dates[i - 1]!, dates[i]!);
    if (g > gap) {
      gap = g;
      from = dates[i - 1]!;
    }
  }
  if (gap < 90) return null;
  return {
    code: "G07",
    severity: "info",
    message: `Có ${gap} ngày giữa hai lần đáo hạn. Xem phương án chia kỳ hạn để tiền về nhiều đợt.`,
    data: { gapDays: gap, from, to: from ? addDays(from, gap) : null },
  };
}

/** G08 · Thông tin: khoản sắp đáo hạn gần nhất trong 0–14 ngày; đề xuất nhắc trước 7 ngày. */
export function ruleG08(
  items: readonly { label: string; maturityDate: LocalDate }[],
  today: LocalDate,
  remindDaysBefore = 7,
): SavingsSuggestion | null {
  const upcoming = items
    .map((it) => ({ ...it, days: diffDays(today, it.maturityDate) }))
    .filter((it) => it.days >= 0 && it.days <= 14)
    .sort((a, b) => a.days - b.days);
  const next = upcoming[0];
  if (!next) return null;
  const remind = addDays(next.maturityDate, -remindDaysBefore);
  const passed = remind < today;
  return {
    code: "G08",
    severity: "info",
    message: `${next.label} dự kiến đáo hạn ngày ${fmtDate(next.maturityDate)}. Xem cách xử lý khi đáo hạn.`,
    data: {
      daysLeft: next.days,
      maturityDate: next.maturityDate,
      reminderDate: passed ? null : remind,
      reminderPassed: passed,
    },
  };
}

/** Các mốc đáo hạn của một kết quả, dạng đầu vào cho G08. */
export function maturityItems(
  result: StrategyResult,
): { label: string; maturityDate: LocalDate }[] {
  return result.books.map((b) => ({
    label: `Khoản ${formatYen(b.principal)} mở ${fmtDate(b.openDate)}`,
    maturityDate: b.maturityDate,
  }));
}

/** G09 · Thông tin: tổng cuối ở kịch bản lãi thấp/cao lệch ≥ ngưỡng. */
export function ruleG09(low: Yen, high: Yen, totalPrincipal: Yen): SavingsSuggestion | null {
  const [a, b] = low <= high ? [low, high] : [high, low];
  const threshold = comparisonThreshold(totalPrincipal);
  if (b - a < threshold) return null;
  return {
    code: "G09",
    severity: "info",
    message: `Trong các giả định đã nhập, tổng cuối dao động từ ${formatYen(a)} đến ${formatYen(b)}.`,
    data: { low: a, high: b, spread: yen(b - a), threshold },
  };
}

function formatSignedRate(ratePpm: number): string {
  const abs = Math.abs(ratePpm);
  const body = `${Math.floor(abs / 1000)},${String(abs % 1000).padStart(3, "0")}%`;
  return ratePpm < 0 ? `−${body}` : body;
}

/**
 * G10 · Thông tin: sức mua cuối kỳ (quy về ngày đầu) thấp hơn sức mua của các khoản góp ≥ ¥1.
 * Mỗi khoản góp quy về ngày đầu theo thời gian riêng của nó. Đây là ước tính hiển thị: dùng lũy thừa
 * số thực rồi làm tròn tới yên gần nhất (như savings-rules.md), không phải phép tính tiền lưu trữ.
 */
export function ruleG10(
  deposits: readonly { date: LocalDate; amount: Yen }[],
  finalTotal: Yen,
  startDate: LocalDate,
  endDate: LocalDate,
  inflationPpm: number,
): SavingsSuggestion | null {
  ensure(
    Number.isSafeInteger(inflationPpm) &&
      inflationPpm > -RATE_SCALE &&
      inflationPpm <= MAX_RATE_PPM,
    "inflationPpm phải là số nguyên trong (−100.000, 100.000]",
  );
  const g = 1 + inflationPpm / RATE_SCALE;
  const deflate = (amount: number, date: LocalDate) =>
    amount / Math.pow(g, diffDays(startDate, date) / 365);
  const depositsReal = Math.round(deposits.reduce((s, d) => s + deflate(d.amount, d.date), 0));
  const finalReal = Math.round(deflate(finalTotal, endDate));
  const loss = depositsReal - finalReal;
  if (loss < 1) return null;
  return {
    code: "G10",
    severity: "info",
    message: `Theo lạm phát giả định ${formatSignedRate(inflationPpm)}, sức mua cuối kỳ giảm ${formatYen(loss)} so với sức mua của các khoản góp.`,
    data: { depositsReal: yen(depositsReal), finalReal: yen(finalReal), loss: yen(loss) },
  };
}

/** G12 · Thông tin: lãi suất 0, hoặc lãi trước thuế làm tròn bằng ¥0. */
export function ruleG12(result: StrategyResult): SavingsSuggestion | null {
  if (result.totalPrincipal === 0) return null;
  if (result.allRatesZero) {
    return {
      code: "G12",
      severity: "info",
      message: "Lãi suất 0%. Tổng cuối bằng tổng tiền góp.",
      data: { zeroRate: true },
    };
  }
  if (result.holdToMaturity.grossInterest === 0) {
    return {
      code: "G12",
      severity: "info",
      message: "Lãi trước thuế chưa đủ ¥1 ở các lần tính lãi.",
      data: { zeroRate: false },
    };
  }
  return null;
}

/** G13 · Cảnh báo: mức góp hiện tại chưa đạt mục tiêu trong tầm nhìn, hoặc mức cần góp vượt D3. */
export function ruleG13(args: {
  target: Yen;
  horizonMonths: number;
  /** Tổng cuối với mức góp hiện tại. */
  finalTotal: Yen;
  required?: RequiredMonthlyResult;
}): SavingsSuggestion | null {
  if (args.required?.status === "out_of_range") {
    return {
      code: "G13",
      severity: "warning",
      message: "Mức cần góp vượt giới hạn tính. Thử điều chỉnh mục tiêu hoặc kéo dài thời gian.",
      data: { outOfRange: true },
    };
  }
  if (args.finalTotal >= args.target) return null;
  return {
    code: "G13",
    severity: "warning",
    message: `Chưa đạt ${formatYen(args.target)} trong ${args.horizonMonths} tháng với mức góp này.`,
    data: {
      outOfRange: false,
      shortfall: yen(args.target - args.finalTotal),
      requiredMonthly: args.required?.monthlyDeposit ?? null,
    },
  };
}

/** G14 · Thông tin: thuế ≥ ¥1, kèm chi tiết theo thành phần. */
export function ruleG14(
  valuation: Valuation,
  taxByComponent: StrategyResult["taxByComponent"],
): SavingsSuggestion | null {
  if (valuation.tax < 1) return null;
  return {
    code: "G14",
    severity: "info",
    message: `Thuế ước tính ${formatYen(valuation.tax)}. Bạn nhận ${formatYen(valuation.netInterest)} tiền lãi sau thuế.`,
    data: { tax: valuation.tax, netInterest: valuation.netInterest, components: taxByComponent },
  };
}

// ---------------------------------------------------------------------------
// Gom luật
// ---------------------------------------------------------------------------

export interface SavingsRuleContext {
  input: SavingsInput;
  comparison: StrategyComparison;
  /** Phương án đang chọn; mặc định phương án dẫn đầu. */
  selected?: StrategyKey;
  need?: LiquidityNeed;
  /** Hôm nay (Tokyo) cho G08. */
  today?: LocalDate;
  /** Ngày người dùng xem rút trước hạn (G05), áp cho khoản đầu tiên đang mở vào ngày đó. */
  earlyWithdrawalDate?: LocalDate;
  /** Tổng cuối ở kịch bản lãi thấp/cao (G09). */
  scenarios?: { low: Yen; high: Yen };
  /** Lạm phát giả định, đơn vị RatePpm (G10). */
  inflationPpm?: number;
  /** Tính ngược (G13). */
  goal?: { target: Yen; required?: RequiredMonthlyResult };
}

/**
 * Chạy mọi luật theo thứ tự hiển thị của savings-rules.md: cảnh báo (G03 + G06, G04, G05, G13) →
 * một gợi ý so sánh (G01 hoặc G02) → thông tin (G07, G08, G09, G10, G12, G14).
 */
export function evaluateSavingsRules(ctx: SavingsRuleContext): SavingsSuggestion[] {
  const { comparison, input, need } = ctx;
  const selectedKey = ctx.selected ?? comparison.best ?? "ordinary_only";
  const result = comparison.results[selectedKey];
  const valuation = valuationOf(result, comparison.valuation) ?? result.holdToMaturity;
  const rows = ruleRowsFromComparison(comparison, need);
  const selectedRow: RuleRow = rows.find((r) => r.key === selectedKey) ?? {
    key: selectedKey,
    label: STRATEGY_LABELS[selectedKey],
    finalTotal: valuation.finalTotal,
    withdrawable: withdrawableOn(result, need?.date ?? result.endDate),
  };
  const out: (SavingsSuggestion | null)[] = [];

  if (need) {
    const g03 = ruleG03(selectedRow, rows, need, { start: result.startDate, end: result.endDate });
    out.push(g03);
    if (g03 && g03.data.missing === false)
      out.push(ruleG06(input, selectedKey, need, comparison.valuation));
  }
  out.push(ruleG04(result));
  if (ctx.earlyWithdrawalDate) {
    const d = ctx.earlyWithdrawalDate;
    const book = result.books.find((b) => b.openDate <= d && d < b.maturityDate);
    if (book) {
      out.push(
        ruleG05(
          estimateEarlyWithdrawal({
            principal: book.principal,
            ratePpm: book.ratePpm,
            openDate: book.openDate,
            maturityDate: book.maturityDate,
            withdrawDate: d,
            product: input.product,
            tax: input.tax,
          }),
          d,
        ),
      );
    }
  }
  if (ctx.goal) {
    out.push(
      ruleG13({
        target: ctx.goal.target,
        horizonMonths: input.horizonMonths,
        finalTotal: valuation.finalTotal,
        required: ctx.goal.required,
      }),
    );
  }
  out.push(
    ruleG01(rows, comparison.totalPrincipal, need) ??
      ruleG02(rows, comparison.totalPrincipal, need?.date ?? comparison.endDate, need),
  );
  out.push(ruleG07(result));
  if (ctx.today) out.push(ruleG08(maturityItems(result), ctx.today));
  if (ctx.scenarios)
    out.push(ruleG09(ctx.scenarios.low, ctx.scenarios.high, comparison.totalPrincipal));
  if (ctx.inflationPpm !== undefined) {
    out.push(
      ruleG10(
        result.deposits,
        valuation.finalTotal,
        result.startDate,
        result.endDate,
        ctx.inflationPpm,
      ),
    );
  }
  out.push(ruleG12(result));
  out.push(ruleG14(valuation, result.taxByComponent));
  return out.filter((s): s is SavingsSuggestion => s !== null);
}
