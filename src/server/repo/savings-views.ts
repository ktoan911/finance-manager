import { contributionDates, savingsEndDate } from "@/domain/savings/schedule";
/**
 * Dựng view-model máy tính tiết kiệm từ domain thuần `@/domain/savings` (D15, D15a).
 * Không IO: nhận dữ liệu đã kiểm bằng Zod và "hôm nay", trả VM JSON được.
 * D18: tiền định dạng bằng `formatMoney(…, currency)`; câu từ domain (định dạng ¥) được đổi đơn vị
 * bằng `localizeMoneyText`.
 */
import {
  SAVINGS_MODEL_VERSION,
  type SavingsBookVM,
  type SavingsCalcInput,
  type SavingsRateTableVM,
  type SavingsReminderVM,
  type SavingsScenarioSummaryVM,
  type SavingsCalcData,
  type SavingsCalcVM,
  type SavingsSolveData,
  type SavingsSolveRowVM,
  type SavingsSolveVM,
  type SavingsStrategyVM,
  type SavingsSuggestionVM,
  type SavingsValuationVM,
  type SavingsWhyItem,
  type StrategyValue,
} from "@/contracts/savings";
import {
  COMPOUNDING_LABEL,
  formatRatePercent,
  formatTerm,
  MATURITY_SHORT,
  SEVERITY_LABEL,
  STRATEGY_DESCRIPTION,
  STRATEGY_LABEL,
  TAX_KIND_LABEL,
  VALUATION_LABEL,
} from "@/contracts/savings/labels";
import {
  addDays,
  addMonths,
  diffDays,
  formatDateFullVi,
  isLocalDate,
  type LocalDate,
} from "@/domain/dates";
import type {
  SavingsRateRowRow,
  SavingsRateTableRow,
  SavingsReminderRow,
  SavingsScenarioRow,
} from "@/db/savings-schema";
import { DomainError } from "@/domain/errors";
import { formatMoney, NBSP, yen, YenRangeError, type Currency, type Yen } from "@/domain/money";
import {
  assertSavingsInput,
  compareStrategies,
  customTaxProfile,
  depositSchedule,
  evaluateSavingsRules,
  JAPAN_TAX_PROFILE,
  monthsToReach,
  requiredMonthlyDeposit,
  ruleG13,
  SavingsInputError,
  simulateStrategy,
  STRATEGY_KEYS,
  TAX_EXEMPT_PROFILE,
  valuationOf,
  withdrawableOn,
  type SavingsInput,
  type SavingsSuggestion,
  type StrategyComparison,
  type StrategyKey,
  type StrategyResult,
  type TaxProfile,
  type Valuation,
} from "@/domain/savings";

// ---------------------------------------------------------------------------
// Đầu vào
// ---------------------------------------------------------------------------

export function taxProfileOf(tax: SavingsCalcData["tax"]): TaxProfile {
  if (tax.kind === "japan") return JAPAN_TAX_PROFILE;
  if (tax.kind === "exempt") return TAX_EXEMPT_PROFILE;
  return customTaxProfile(tax.customRatePpm ?? 0, "Thuế tùy chỉnh");
}

export function taxLabelOf(tax: SavingsCalcData["tax"]): string {
  return tax.kind === "custom"
    ? `Tỷ lệ tùy chỉnh · ${formatRatePercent(tax.customRatePpm ?? 0)}`
    : TAX_KIND_LABEL[tax.kind];
}

type BaseData = Omit<SavingsCalcData, "monthlyDeposit" | "horizonMonths">;

function toDomainBase(d: BaseData): Omit<SavingsInput, "monthlyDeposit" | "horizonMonths"> {
  const p = d.product;
  return {
    startDate: d.startDate,
    endDate: d.endDate,
    firstContributionDate: d.firstContributionDate,
    contributionDay: d.contributionDay,
    initialDeposit: d.initialDeposit,
    product: {
      termMonths: p.termMonths,
      ratePpm: p.ratePpm,
      compounding: p.compounding,
      interimPayoutMonths: p.interimPayoutMonths ?? null,
      onMaturity: p.onMaturity,
      ordinaryRatePpm: p.ordinaryRatePpm,
      earlyWithdrawalRatePpm: p.earlyWithdrawalRatePpm ?? null,
      interestBaseUnit: p.interestBaseUnit,
      termRates: p.termRates,
    },
    tax: taxProfileOf(d.tax),
    autoFitTerm: d.autoFitTerm,
    singleBookMode: d.singleBookMode,
  };
}

export function toDomainInput(d: SavingsCalcData): SavingsInput {
  return {
    ...toDomainBase(d),
    horizonMonths: d.horizonMonths,
    monthlyDeposit: d.monthlyDeposit,
  };
}

/** Lỗi domain → VALIDATION hiển thị được; tràn D3 → lỗi phạm vi (giữ nguyên bản nhập). */
export function translateDomainError(error: unknown): never {
  if (error instanceof YenRangeError) {
    throw new DomainError(
      "VALIDATION",
      "Tổng vượt giới hạn tính. Thử giảm số tiền hoặc rút ngắn thời gian.",
    );
  }
  if (error instanceof SavingsInputError) {
    const field = /ordinaryReserve|Tổng tiền góp/.test(error.message)
      ? "monthlyDeposit"
      : /interim/.test(error.message)
        ? "product.interimPayoutMonths"
        : /Kỳ hạn|termRates/.test(error.message)
          ? "product.termRates"
          : "form";
    const message = /Tổng tiền góp/.test(error.message)
      ? "Tổng vượt giới hạn tính. Thử giảm số tiền hoặc rút ngắn thời gian."
      : error.message;
    throw new DomainError("VALIDATION", message, { [field]: [message] });
  }
  throw error;
}

/**
 * D18: câu từ domain tiết kiệm định dạng tiền bằng `formatYen` (`¥36.000`, `−¥4.000`). Đổi sang
 * đơn vị hiện tại (`36.000 ₫`). Không đổi số, chỉ đổi ký hiệu.
 */
export function localizeMoneyText(text: string, currency: Currency): string {
  if (currency === "JPY") return text;
  return text.replace(
    /(−?)¥(\d{1,3}(?:\.\d{3})*)/g,
    (_m, sign: string, digits: string) => `${sign}${digits}${NBSP}₫`,
  );
}

// ---------------------------------------------------------------------------
// Gợi ý: "Vì sao có gợi ý này?"
// ---------------------------------------------------------------------------

const CONDITIONS: Record<string, string> = {
  G01: "Có từ hai phương án cùng dòng tiền, và phương án đầu hơn phương án thứ hai ít nhất max(¥200, 0,1% tổng gốc). Nếu bạn đã nhập nhu cầu rút, phương án đầu phải đáp ứng được.",
  G02: "Các phương án cách mức cao nhất ít hơn ngưỡng G01 được xem là gần bằng nhau. Trong nhóm này, ưu tiên phương án đáp ứng nhu cầu rút, rồi chọn phương án rút được nhiều nhất vào ngày cần.",
  G03: "Bạn đã nhập số tiền và ngày cần rút trong tầm nhìn, nhưng phương án đang chọn rút được ít hơn số cần mà không giảm lãi.",
  G04: "Có khoản đáo hạn sau ngày xem kết quả. Khoản đáo hạn đúng ngày xem không tính.",
  G05: "So lãi ròng giữ đến đáo hạn với lãi ròng nếu rút vào ngày bạn chọn, theo lãi rút trước hạn (hoặc tạm dùng lãi không kỳ hạn, có nhãn).",
  G06: "Số tiền nhỏ nhất cần giữ ở không kỳ hạn (lấy từ khoản gửi ngày đầu) để rút đủ vào ngày cần, tìm bằng mô phỏng.",
  G07: "Hai mốc đáo hạn liền nhau cách từ 90 ngày trở lên và có ít nhất hai khoản.",
  G08: "Khoản sắp đáo hạn gần nhất còn 0–14 ngày (lịch Tokyo). Ngày nhắc đề xuất là 7 ngày trước đáo hạn.",
  G09: "Tổng cuối ở kịch bản lãi thấp và cao chênh nhau ít nhất max(¥200, 0,1% tổng gốc). Không gán xác suất cho kết quả.",
  G10: "Mỗi khoản góp và tổng cuối được quy về sức mua ngày bắt đầu theo lạm phát giả định, rồi so với nhau.",
  G12: "Mọi lãi suất áp dụng bằng 0, hoặc lãi trước thuế sau khi làm tròn xuống bằng ¥0.",
  G13: "Tổng cuối với mức góp hiện tại thấp hơn mục tiêu trong tầm nhìn, hoặc mức cần góp vượt giới hạn tính (D3).",
  G14: "Thuế mô phỏng từ ¥1 trở lên. Mỗi thành phần thuế được làm tròn xuống riêng trên từng lần trả lãi.",
};

const DATA_LABELS: Record<string, string> = {
  leader: "Phương án dẫn đầu",
  runnerUp: "Phương án đối chiếu",
  delta: "Chênh lệch",
  threshold: "Ngưỡng",
  chosen: "Phương án được nêu",
  withdrawable: "Rút được",
  date: "Ngày",
  group: "Nhóm gần bằng nhau",
  shortfall: "Còn thiếu",
  alternative: "Phương án đáp ứng được",
  allShort: "Mọi phương án đều thiếu",
  count: "Số khoản",
  lockedPrincipal: "Gốc còn khóa",
  maturities: "Ngày đáo hạn",
  heldNet: "Lãi ròng nếu giữ đến đáo hạn",
  earlyNet: "Lãi ròng nếu rút sớm",
  ratePpm: "Lãi suất rút sớm áp dụng",
  diff: "Chênh lệch lãi ròng",
  withdrawDate: "Ngày rút",
  shift: "Số tiền cần giữ thêm",
  reserveTotal: "Tổng giữ ở không kỳ hạn",
  withdrawableAfter: "Rút được sau khi giữ",
  interestCost: "Lãi giảm đi",
  gapDays: "Số ngày giữa hai mốc",
  from: "Từ ngày",
  to: "Đến ngày",
  daysLeft: "Số ngày còn lại",
  maturityDate: "Ngày đáo hạn",
  reminderDate: "Ngày nhắc đề xuất",
  low: "Tổng cuối kịch bản thấp",
  high: "Tổng cuối kịch bản cao",
  spread: "Độ chênh",
  depositsReal: "Sức mua của các khoản góp",
  finalReal: "Sức mua cuối kỳ",
  loss: "Sức mua giảm",
  requiredMonthly: "Mức góp tối thiểu",
  tax: "Thuế",
  netInterest: "Lãi ròng",
};
const MONEY_KEYS = new Set([
  "delta",
  "threshold",
  "withdrawable",
  "shortfall",
  "lockedPrincipal",
  "heldNet",
  "earlyNet",
  "diff",
  "shift",
  "reserveTotal",
  "withdrawableAfter",
  "interestCost",
  "low",
  "high",
  "spread",
  "depositsReal",
  "finalReal",
  "loss",
  "requiredMonthly",
  "tax",
  "netInterest",
]);
const SKIP_KEYS = new Set([
  "tie",
  "missing",
  "zeroRate",
  "outOfRange",
  "reminderPassed",
  "rateSource",
]);

function formatValue(key: string, value: unknown, currency: Currency): string | null {
  if (value === null || value === undefined) return null;
  if (key === "ratePpm" && typeof value === "number") return formatRatePercent(value);
  if (MONEY_KEYS.has(key) && typeof value === "number") return formatMoney(value, currency);
  if (typeof value === "string" && isLocalDate(value)) return formatDateFullVi(value);
  if (typeof value === "string" && value in STRATEGY_LABEL) {
    return STRATEGY_LABEL[value as StrategyValue];
  }
  if (typeof value === "boolean") return value ? "Có" : "Không";
  if (Array.isArray(value)) {
    const parts = value
      .map((v) =>
        typeof v === "object"
          ? null
          : formatValue(key === "maturities" ? "date" : key, v, currency),
      )
      .filter((v): v is string => v !== null);
    return parts.length > 0 ? parts.slice(0, 8).join(", ") + (parts.length > 8 ? "…" : "") : null;
  }
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return value;
  return null;
}

function explain(
  s: SavingsSuggestion,
  extra: SavingsWhyItem[],
  currency: Currency,
): SavingsSuggestionVM {
  const why: SavingsWhyItem[] = [];
  for (const [key, value] of Object.entries(s.data)) {
    if (SKIP_KEYS.has(key) || key === "components") continue;
    const label = DATA_LABELS[key];
    const text = formatValue(key, value, currency);
    if (label && text !== null) why.push({ label, value: text });
  }
  if (s.code === "G14" && Array.isArray(s.data.components)) {
    for (const c of s.data.components as { label: string; amount: number }[]) {
      why.push({ label: c.label, value: formatMoney(c.amount, currency) });
    }
  }
  return {
    code: s.code,
    severity: s.severity,
    severityLabel: SEVERITY_LABEL[s.severity],
    message: localizeMoneyText(s.message, currency),
    note: s.note ? localizeMoneyText(s.note, currency) : null,
    condition: localizeMoneyText(CONDITIONS[s.code] ?? "", currency),
    why: [...why, ...extra],
  };
}

// ---------------------------------------------------------------------------
// Máy tính / So sánh
// ---------------------------------------------------------------------------

function valuationVM(v: Valuation | null): SavingsValuationVM | null {
  return v
    ? {
        grossInterest: v.grossInterest,
        tax: v.tax,
        netInterest: v.netInterest,
        finalTotal: v.finalTotal,
        yieldPpm: v.yieldPpm,
      }
    : null;
}

function booksVM(result: StrategyResult, startDate: LocalDate): SavingsBookVM[] {
  const byId = new Map(result.books.map((b) => [b.id, b]));
  const labels = new Map<string, string>();
  const labelOf = (id: string): string => {
    const cached = labels.get(id);
    if (cached) return cached;
    const b = byId.get(id)!;
    let label: string;
    if (b.origin === "rollover" && b.rolledFromId) {
      label = `${labelOf(b.rolledFromId).replace(/ · tái tục.*$/, "")} · tái tục ${formatDateFullVi(b.openDate)}`;
    } else if (
      result.strategy === "single_book" &&
      b.openDate === startDate &&
      b.maturityDate === result.endDate &&
      result.books.length === 1
    ) {
      label = "Sổ góp chung";
    } else if (result.strategy === "lump_sum") {
      label = "Khoản ban đầu";
    } else {
      // Lần gửi thứ mấy kể từ ngày đầu (0 = ngày đầu).
      let k = 0;
      while (k < 1200 && addMonths(startDate, k) < b.openDate) k++;
      label = k === 0 ? "Khoản ngày đầu" : `Khoản góp lần ${k + 1}`;
    }
    labels.set(id, label);
    return label;
  };
  const children = new Map<string, string>();
  for (const b of result.books) if (b.rolledFromId) children.set(b.rolledFromId, b.id);
  return result.books.map((b) => ({
    id: b.id,
    label: labelOf(b.id),
    origin: b.origin,
    rolledFromId: b.rolledFromId,
    openDate: b.openDate,
    maturityDate: b.maturityDate,
    termMonths: b.termMonths,
    ratePpm: b.ratePpm,
    principal: b.principal,
    grossInterest: b.grossInterest,
    tax: b.tax,
    netInterest: b.netInterest,
    payout: b.payout,
    toOrdinary: b.toOrdinary,
    rolledOver: b.rolledOver,
    status: b.status,
    earlyBreakPayout: b.earlyBreak?.payout ?? null,
    earlyBreakFallback: b.earlyBreak?.rateSource === "ordinary_fallback",
    nextMaturityDate: children.has(b.id)
      ? (byId.get(children.get(b.id)!)?.maturityDate ?? null)
      : null,
  }));
}

function appliedRates(key: StrategyKey, d: SavingsCalcData): string {
  const p = d.product;
  const ordinary =
    p.ordinaryRatePpm === null ? "chưa nhập" : `${formatRatePercent(p.ordinaryRatePpm)}/năm`;
  if (key === "ordinary_only") return `Không kỳ hạn ${ordinary}`;
  const term = `${formatTerm(p.termMonths)} · ${formatRatePercent(p.ratePpm)}/năm`;
  if (key === "single_book") {
    return d.singleBookMode === "per_contribution"
      ? `Mỗi lần góp kỳ ${term}`
      : `Sổ góp ${formatRatePercent(p.ratePpm)}/năm tới ngày xem`;
  }
  return `${term}${d.autoFitTerm ? " (tự tìm kỳ phù hợp)" : ""} · không kỳ hạn ${ordinary}`;
}

function strategyVM(
  key: StrategyKey,
  comparison: StrategyComparison,
  d: SavingsCalcData,
  currency: Currency,
): SavingsStrategyVM {
  const result = comparison.results[key];
  const ranked = comparison.ranked.find((r) => r.strategy === key);
  const reference = comparison.references.find((r) => r.strategy === key);
  const excluded = comparison.excluded.find((r) => r.strategy === key);
  const v = valuationOf(result, comparison.valuation);
  const status = ranked ? "ranked" : reference ? "reference" : "excluded";
  const statusNote = reference
    ? `Phương án này chỉ dùng ${formatMoney(result.totalPrincipal, currency)} tiền ban đầu. Xem như mốc tham chiếu vì tổng gốc khác với các phương án góp thêm.`
    : excluded?.reason === "not_computable"
      ? "Chưa tính được số rút sớm vì thiếu điều kiện rút và lãi không kỳ hạn. Hàng này không được xếp hạng."
      : excluded?.reason === "ordinary_rate_missing"
        ? "Chưa nhập lãi không kỳ hạn nên hàng này không được xếp hạng."
        : null;
  const locked = result.books.filter((b) => b.status === "locked");
  const availableAtEnd = yen(
    Math.max(0, result.holdToMaturity.finalTotal - locked.reduce((s, b) => s + b.payout, 0)),
  );
  return {
    key,
    label: STRATEGY_LABEL[key],
    description: STRATEGY_DESCRIPTION[key],
    status,
    statusNote,
    rank: ranked?.rank ?? null,
    principal: result.totalPrincipal,
    valuation: valuationVM(v),
    atEnd: valuationVM(result.atEnd),
    holdToMaturity: valuationVM(result.holdToMaturity)!,
    diffFromBest: ranked?.diffFromBest ?? null,
    withdrawableAtNeed: d.need ? withdrawableOn(result, d.need.date) : null,
    withdrawableAtEnd: withdrawableOn(result, result.endDate),
    lockedPrincipal: result.lockedPrincipal,
    availableAtEnd,
    lastMaturityDate: result.lastMaturityDate,
    appliedRates: appliedRates(key, d),
    taxByComponent: result.taxByComponent.map((c) => ({ ...c })),
    assumptions: [...result.assumptions],
    issues: result.issues.map((i) => localizeMoneyText(i.message, currency)),
    books: booksVM(result, d.startDate),
    months: result.months.map((m) => ({
      month: m.month,
      date: m.date,
      deposited: m.deposited,
      cumulativePrincipal: m.cumulativePrincipal,
      grossInterest: m.grossInterest,
      tax: m.tax,
      netInterest: m.netInterest,
      balance: m.balance,
      withdrawable: m.withdrawableOnDate,
      maturedPayout: m.maturedPayout,
    })),
  };
}

function checkDateInHorizon(
  date: LocalDate | null | undefined,
  start: LocalDate,
  end: LocalDate,
  field: string,
) {
  if (date && (date < start || date > end)) {
    const message = "Ngày cần tiền phải nằm trong tầm nhìn.";
    throw new DomainError("VALIDATION", message, { [field]: [message] });
  }
}

/** Tính bốn chiến lược, so sánh và chạy luật gợi ý. Không ghi gì. */
export function buildCalcVM(
  d: SavingsCalcData,
  today: LocalDate,
  currency: Currency = "JPY",
): SavingsCalcVM {
  try {
    return buildCalcVMUnsafe(d, today, currency);
  } catch (error) {
    if (error instanceof DomainError) throw error;
    translateDomainError(error);
  }
}

function buildCalcVMUnsafe(
  d: SavingsCalcData,
  today: LocalDate,
  currency: Currency,
): SavingsCalcVM {
  const input = toDomainInput(d);
  assertSavingsInput(input);
  const end = savingsEndDate(input);
  if (
    input.monthlyDeposit > 0 &&
    input.firstContributionDate &&
    input.firstContributionDate > end
  ) {
    throw new DomainError("VALIDATION", "Ngày góp lần đầu phải nằm trong khoảng mô phỏng.", {
      firstContributionDate: ["Chọn ngày không sau ngày kết thúc."],
    });
  }
  checkDateInHorizon(d.need?.date, d.startDate, end, "need.date");
  checkDateInHorizon(d.earlyWithdrawalDate, d.startDate, end, "earlyWithdrawalDate");
  const deposits = depositSchedule(input);
  const totalPrincipal = yen(deposits.reduce((s, x) => s + x.amount, 0));
  const base: SavingsCalcVM = {
    currency,
    modelVersion: SAVINGS_MODEL_VERSION,
    calculatedOn: today,
    startDate: d.startDate,
    endDate: end,
    horizonMonths: d.horizonMonths,
    depositCount: input.monthlyDeposit > 0 ? contributionDates(input).length : deposits.length,
    firstDepositDate: deposits[0]?.date ?? null,
    lastDepositDate: deposits.at(-1)?.date ?? null,
    totalPrincipal,
    taxLabel: taxLabelOf(d.tax),
    valuation: d.valuation,
    valuationLabel: VALUATION_LABEL[d.valuation],
    needDate: d.need?.date ?? null,
    needAmount: d.need?.amount ?? null,
    noDeposits: totalPrincipal === 0,
    best: null,
    strategies: [],
    suggestions: [],
    assumptions: [
      "Ngày tính lãi theo lịch Tokyo, chưa tính ngày nghỉ ngân hàng; mẫu số 365 kể cả năm nhuận.",
      "Ngày góp neo theo ngày gốc; ngày 29–31 dời về cuối tháng ngắn.",
      "Lãi suất giữ nguyên qua các kỳ tái tục.",
    ],
  };
  if (base.noDeposits) return base;

  try {
    const comparison = compareStrategies(input, { valuation: d.valuation });
    const order: StrategyKey[] = [
      ...comparison.ranked.map((r) => r.strategy),
      ...comparison.excluded.map((r) => r.strategy),
      ...comparison.references.map((r) => r.strategy),
    ];
    const strategies = order.map((k) => strategyVM(k, comparison, d, currency));
    const selected = d.selected ?? comparison.best ?? undefined;
    const selectedKey: StrategyKey = selected ?? "ordinary_only";

    let scenarios: { low: Yen; high: Yen } | undefined;
    if (d.rateScenarios) {
      const finalWith = (ratePpm: number) => {
        const r = simulateStrategy(selectedKey, {
          ...input,
          product: { ...input.product, ratePpm },
        });
        return (valuationOf(r, d.valuation) ?? r.holdToMaturity).finalTotal;
      };
      scenarios = {
        low: finalWith(d.rateScenarios.lowPpm),
        high: finalWith(d.rateScenarios.highPpm),
      };
    }
    const goal = d.target
      ? {
          target: d.target,
          required: requiredMonthlyDeposit(
            d.target,
            d.horizonMonths,
            selectedKey === "lump_sum" ? "separate_books" : selectedKey,
            toDomainBase(d),
            { valuation: d.valuation },
          ),
        }
      : undefined;
    const suggestions = evaluateSavingsRules({
      input,
      comparison,
      selected,
      need: d.need ?? undefined,
      today,
      earlyWithdrawalDate: d.earlyWithdrawalDate ?? undefined,
      scenarios,
      inflationPpm: d.inflationPpm ?? undefined,
      goal,
    });
    const dateItem: SavingsWhyItem = { label: "Tính đến", value: formatDateFullVi(end) };
    const principalItem: SavingsWhyItem = {
      label: "Tổng gốc",
      value: formatMoney(totalPrincipal, currency),
    };
    return {
      ...base,
      best: comparison.best,
      liquidityStrategy: selectedKey,
      strategies,
      suggestions: suggestions.map((s) =>
        explain(
          s,
          ["G01", "G02", "G09"].includes(s.code) ? [principalItem, dateItem] : [dateItem],
          currency,
        ),
      ),
    };
  } catch (error) {
    if (error instanceof DomainError) throw error;
    translateDomainError(error);
  }
}

// ---------------------------------------------------------------------------
// Tính ngược
// ---------------------------------------------------------------------------

const SOLVE_STATUS_LABEL: Record<string, string> = {
  found: "Đạt mục tiêu",
  reached_without_monthly: "Đã đủ ngay ngày bắt đầu",
  reached_at_start: "Đã đủ ngay ngày bắt đầu",
  unreachable: "Góp hằng tháng không đổi được kết quả",
  out_of_range: "Mức cần góp vượt giới hạn tính",
  not_computable: "Chưa tính được",
  not_reached: "Chưa đạt trong giới hạn",
};

/** Mức góp tối thiểu / số tháng theo từng chiến lược, kèm G13. Không ghi gì. */
export function buildSolveVM(
  d: SavingsSolveData,
  today: LocalDate,
  currency: Currency = "JPY",
): SavingsSolveVM {
  void today;
  const base = toDomainBase(d.base);
  const keys: StrategyKey[] = [...STRATEGY_KEYS];
  const rows: SavingsSolveRowVM[] = [];
  const suggestions: SavingsSuggestionVM[] = [];
  try {
    for (const key of keys) {
      if (d.mode === "monthly") {
        const r = requiredMonthlyDeposit(d.target, d.horizonMonths, key, base, {
          valuation: d.base.valuation,
        });
        const monthly = r.monthlyDeposit;
        rows.push({
          key,
          label: STRATEGY_LABEL[key],
          status: r.status,
          statusLabel: SOLVE_STATUS_LABEL[r.status] ?? r.status,
          monthlyDeposit: monthly,
          months: d.horizonMonths,
          reachDate: savingsEndDate({ ...base, horizonMonths: d.horizonMonths }),
          finalTotal: r.finalTotal,
          finalTotalBelow: r.finalTotalBelow,
          depositCount: monthly
            ? contributionDates({ ...base, horizonMonths: d.horizonMonths }).length
            : 0,
          totalPrincipal: r.result?.totalPrincipal ?? null,
          message: r.issues[0] ? localizeMoneyText(r.issues[0].message, currency) : null,
        });
        if (r.status === "out_of_range" && key !== "lump_sum" && suggestions.length === 0) {
          const g = ruleG13({
            target: d.target,
            horizonMonths: d.horizonMonths,
            finalTotal: yen(0),
            required: r,
          });
          if (g) suggestions.push(explain(g, [], currency));
        }
      } else {
        const r = monthsToReach(d.target, d.monthlyDeposit, key, base, {
          maxMonths: d.maxMonths,
          valuation: d.base.valuation,
        });
        const v = r.result ? valuationOf(r.result, d.base.valuation) : null;
        rows.push({
          key,
          label: STRATEGY_LABEL[key],
          status: r.status,
          statusLabel: SOLVE_STATUS_LABEL[r.status] ?? r.status,
          monthlyDeposit: d.monthlyDeposit,
          months: r.months,
          reachDate: r.reachDate,
          finalTotal: v?.finalTotal ?? null,
          finalTotalBelow: null,
          depositCount: r.result ? r.result.deposits.length : null,
          totalPrincipal: r.result ? r.result.totalPrincipal : null,
          message: r.issues[0] ? localizeMoneyText(r.issues[0].message, currency) : null,
        });
        if (r.status === "not_reached" && key === "separate_books") {
          const limit = r.simulations || d.maxMonths;
          let finalTotal = yen(0);
          try {
            const sim = simulateStrategy(key, {
              ...base,
              horizonMonths: Math.max(1, limit),
              monthlyDeposit: d.monthlyDeposit,
            });
            finalTotal = (valuationOf(sim, d.base.valuation) ?? sim.holdToMaturity).finalTotal;
          } catch {
            /* giữ 0 */
          }
          const g = ruleG13({ target: d.target, horizonMonths: Math.max(1, limit), finalTotal });
          if (g) suggestions.push(explain(g, [], currency));
        }
      }
    }
  } catch (error) {
    if (error instanceof DomainError) throw error;
    translateDomainError(error);
  }
  return {
    currency,
    mode: d.mode,
    target: d.target,
    rows,
    suggestions,
    startDate: d.base.startDate,
    reachedAtStart: d.base.initialDeposit >= d.target,
  };
}

/** Ngày nhắc = đáo hạn − N ngày. */
export function reminderDate(maturity: LocalDate, daysBefore: number): LocalDate {
  return addDays(maturity, -daysBefore);
}

export function daysUntil(from: LocalDate, to: LocalDate): number {
  return diffDays(from, to);
}

// ---------------------------------------------------------------------------
// Bảng lãi, kịch bản, nhắc
// ---------------------------------------------------------------------------

export function rateTableVM(t: {
  table: SavingsRateTableRow;
  rows: SavingsRateRowRow[];
}): SavingsRateTableVM {
  const { table } = t;
  return {
    id: table.id,
    institution: table.institution,
    productName: table.productName,
    label: `${table.institution} · ${table.productName}`,
    recordedOn: table.recordedOn,
    source: table.source,
    ordinaryRatePpm: table.ordinaryRatePpm,
    ordinaryRateLabel:
      table.ordinaryRatePpm === null
        ? "Chưa nhập"
        : `${formatRatePercent(table.ordinaryRatePpm)}/năm`,
    earlyWithdrawalRatePpm: table.earlyWithdrawalRatePpm,
    earlyWithdrawalLabel:
      table.earlyWithdrawalRatePpm === null
        ? "Chưa có điều kiện rút trước hạn · tạm dùng lãi không kỳ hạn"
        : `${formatRatePercent(table.earlyWithdrawalRatePpm)}/năm`,
    interestBaseUnit: table.interestBaseUnit,
    updatedAt: table.updatedAt,
    rows: t.rows.map((r) => ({
      id: r.id,
      termMonths: r.termMonths,
      termLabel: formatTerm(r.termMonths),
      ratePpm: r.ratePpm,
      rateLabel: `${formatRatePercent(r.ratePpm)}/năm`,
      compounding: r.compounding,
      compoundingLabel: COMPOUNDING_LABEL[r.compounding],
      interimPayoutMonths: r.interimPayoutMonths,
      onMaturity: r.onMaturity,
      onMaturityLabel: MATURITY_SHORT[r.onMaturity],
    })),
  };
}

export function reminderVM(
  r: SavingsReminderRow & { scenarioName: string },
  today: LocalDate,
): SavingsReminderVM {
  return {
    id: r.id,
    scenarioId: r.scenarioId,
    scenarioName: r.scenarioName,
    strategy: r.strategy as StrategyValue,
    bookId: r.bookId,
    bookLabel: r.bookLabel,
    maturityDate: r.maturityDate,
    remindOn: r.remindOn,
    daysBefore: r.daysBefore,
    due: today >= r.remindOn && today <= r.maturityDate,
  };
}

export function scenarioSummaryVM(
  row: SavingsScenarioRow,
  ctx: {
    tables: Map<string, { updatedAt: number }>;
    goals: Map<string, string>;
    reminderCounts: Map<string, number>;
    currency: Currency;
  },
): SavingsScenarioSummaryVM {
  const source = row.rateTableId ? ctx.tables.get(row.rateTableId) : undefined;
  const best = (row.bestStrategy as StrategyValue | null) ?? null;
  return {
    id: row.id,
    currency: row.currency,
    currencyDiffers: row.currency !== ctx.currency,
    name: row.name,
    note: row.note,
    goalId: row.goalId,
    goalName: row.goalId ? (ctx.goals.get(row.goalId) ?? null) : null,
    targetAmount: row.targetAmount === null ? null : yen(row.targetAmount),
    calculatedOn: row.calculatedOn,
    startDate: row.startDate,
    endDate: row.endDate,
    rateTableId: row.rateTableId,
    rateTableLabel: row.rateTableLabel,
    rateTableRecordedOn: row.rateTableRecordedOn,
    rateTableChanged: row.rateTableId !== null && (!source || source.updatedAt > row.createdAt),
    modelVersion: row.modelVersion,
    modelChanged: row.modelVersion !== SAVINGS_MODEL_VERSION,
    taxLabel: row.taxLabel,
    bestStrategy: best,
    bestLabel: best ? STRATEGY_LABEL[best] : null,
    bestFinalTotal: row.bestFinalTotal === null ? null : yen(row.bestFinalTotal),
    reminderCount: ctx.reminderCounts.get(row.id) ?? 0,
    input: JSON.parse(row.inputJson) as SavingsCalcInput,
  };
}
