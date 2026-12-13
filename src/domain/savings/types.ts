import { addMonths, isLocalDate, type LocalDate } from "../dates";
import { isYen, MAX_ABS_YEN, type Yen } from "../money";
import { ensure, isIntIn, type SavingsIssue } from "./errors";
import { contributionDates, savingsEndDate } from "./schedule";
import { assertRatePpm, type RatePpm } from "./rate";
import { assertTaxProfile, type TaxProfile } from "./tax";

// ---------------------------------------------------------------------------
// Sản phẩm
// ---------------------------------------------------------------------------

/** Nhịp tính kép (D15a-D). `none` = lãi đơn tới sự kiện trả lãi. */
export type Compounding = "none" | "monthly" | "semiannual" | "annual";
export const COMPOUNDING_MONTHS: Readonly<Record<Compounding, number | null>> = Object.freeze({
  none: null,
  monthly: 1,
  semiannual: 6,
  annual: 12,
});

/** Hành vi khi đáo hạn trước ngày xem. */
export type MaturityAction =
  /** Tái tục gốc + lãi ròng. */
  | "rollover_principal_and_interest"
  /** Tái tục gốc; lãi ròng về không kỳ hạn (vẫn tính vào tổng cuối, D15a-F). */
  | "rollover_principal"
  /** Toàn bộ về không kỳ hạn. */
  | "to_ordinary";
export const MATURITY_ACTIONS: readonly MaturityAction[] = [
  "rollover_principal_and_interest",
  "rollover_principal",
  "to_ordinary",
];

export interface TermRate {
  termMonths: number;
  ratePpm: RatePpm;
  /** Các bản tính cũ chỉ lưu kỳ hạn và lãi suất, dùng điều khoản của kỳ chính. */
  compounding?: Compounding;
  interimPayoutMonths?: number | null;
  onMaturity?: MaturityAction;
}

export interface DepositTerm extends TermRate {
  compounding: Compounding;
  onMaturity: MaturityAction;
}

/**
 * Sản phẩm có kỳ hạn (定期預金 / 積立定期預金) kèm lãi không kỳ hạn (普通預金).
 *
 * - Lãi suất giữ nguyên qua các kỳ tái tục (D15a-F, giai đoạn 1).
 * - Nhịp tính kép tách khỏi sự kiện trả lãi (D15a-D): khi `compounding ≠ none`, lãi trước thuế
 *   được nhập gốc ở mỗi nhịp (làm tròn xuống tới yên), còn thuế chỉ tính một lần ở đáo hạn.
 *   `interimPayoutMonths` (中間利払い) chỉ dùng với `compounding = none`: cứ N tháng trả lãi một lần,
 *   khấu trừ thuế, tiền lãi ròng về không kỳ hạn.
 */
export interface DepositProduct extends DepositTerm {
  /** Kỳ hạn người dùng chọn, 1–120 tháng. */
  termMonths: number;
  ratePpm: RatePpm;
  compounding: Compounding;
  /** Trả lãi giữa kỳ mỗi N tháng (chỉ khi `compounding = none`). Mặc định không có. */
  interimPayoutMonths?: number | null;
  onMaturity: MaturityAction;
  /** Lãi không kỳ hạn; `null` = chưa nhập. */
  ordinaryRatePpm: RatePpm | null;
  /** Lãi rút trước hạn; `null`/bỏ trống thì tạm dùng lãi không kỳ hạn (có nhãn, D15a-C). */
  earlyWithdrawalRatePpm?: RatePpm | null;
  /** Đơn vị gốc tính lãi (D15a-A): số dư được làm tròn xuống bội số này trước khi tính lãi. Mặc định ¥1. */
  interestBaseUnit?: number;
  /** Bảng lãi theo kỳ hạn khác, chỉ dùng khi `autoFitTerm` bật. */
  termRates?: readonly TermRate[];
}

/** Mẫu sản phẩm có sẵn (D15a-D). Lãi suất là ví dụ, người dùng sửa. */
export const PRODUCT_TEMPLATES: Readonly<Record<string, DepositProduct>> = Object.freeze({
  /** Định kỳ 1 năm, lãi đơn, tái tục gốc + lãi. */
  teiki_1y_simple: Object.freeze({
    termMonths: 12,
    ratePpm: 300,
    compounding: "none",
    onMaturity: "rollover_principal_and_interest",
    ordinaryRatePpm: 200,
  }),
  /** Định kỳ 3 năm, kép nửa năm, trả cuối kỳ. */
  teiki_3y_semiannual: Object.freeze({
    termMonths: 36,
    ratePpm: 400,
    compounding: "semiannual",
    onMaturity: "to_ordinary",
    ordinaryRatePpm: 200,
  }),
  /** Định kỳ 2 năm, lãi đơn, trả lãi giữa kỳ mỗi 12 tháng. */
  teiki_2y_interim: Object.freeze({
    termMonths: 24,
    ratePpm: 350,
    compounding: "none",
    interimPayoutMonths: 12,
    onMaturity: "to_ordinary",
    ordinaryRatePpm: 200,
  }),
});

// ---------------------------------------------------------------------------
// Đầu vào mô phỏng
// ---------------------------------------------------------------------------

export type StrategyKey = "separate_books" | "single_book" | "lump_sum" | "ordinary_only";
/** Thứ tự cố định, cũng dùng để phá hòa khi xếp hạng. */
export const STRATEGY_KEYS: readonly StrategyKey[] = [
  "separate_books",
  "single_book",
  "lump_sum",
  "ordinary_only",
];
export const STRATEGY_LABELS: Readonly<Record<StrategyKey, string>> = Object.freeze({
  separate_books: "Mở từng sổ",
  single_book: "Gửi góp vào một sổ",
  lump_sum: "Gửi một lần",
  ordinary_only: "Không kỳ hạn",
});

export interface SavingsInput {
  /** Ngày gửi ban đầu (lịch Tokyo). */
  startDate: LocalDate;
  /** Tầm nhìn H tháng hoặc số mốc tháng khi có ngày kết thúc riêng. */
  horizonMonths: number;
  endDate?: LocalDate;
  firstContributionDate?: LocalDate;
  contributionDay?: number;
  initialDeposit: Yen;
  monthlyDeposit: Yen;
  product: DepositProduct;
  tax: TaxProfile;
  /** (a)/(c) và tái tục: tự chọn kỳ trong bảng để không vượt ngày xem (D15a-C). Mặc định tắt. */
  autoFitTerm?: boolean;
  /** (b): chung ngày kết thúc (mặc định) hoặc mỗi lần góp là một khoản có kỳ riêng (D15a-E). */
  singleBookMode?: "common_end" | "per_contribution";
  /** Giữ số tiền này (lấy từ khoản gửi ngày đầu) ở không kỳ hạn. Dùng cho G06. Mặc định 0. */
  ordinaryReserve?: Yen;
}

export const MAX_HORIZON_MONTHS = 600;
export const MAX_TERM_MONTHS = 120;

export function resolveTerm(product: DepositTerm, rate: TermRate): DepositTerm {
  return {
    termMonths: rate.termMonths,
    ratePpm: rate.ratePpm,
    compounding: rate.compounding ?? product.compounding,
    interimPayoutMonths:
      rate.interimPayoutMonths === undefined
        ? product.interimPayoutMonths
        : rate.interimPayoutMonths,
    onMaturity: rate.onMaturity ?? product.onMaturity,
  };
}

function assertTermConditions(term: DepositTerm): void {
  ensure(
    term.compounding in COMPOUNDING_MONTHS,
    `compounding không hợp lệ: ${String(term.compounding)}`,
  );
  ensure(
    MATURITY_ACTIONS.includes(term.onMaturity),
    `onMaturity không hợp lệ: ${String(term.onMaturity)}`,
  );
  const interim = term.interimPayoutMonths ?? null;
  if (interim !== null) {
    ensure(isIntIn(interim, 1, MAX_TERM_MONTHS), "interimPayoutMonths phải trong [1, 120]");
    ensure(
      term.compounding === "none",
      "Trả lãi giữa kỳ chỉ dùng với lãi đơn (compounding = none)",
    );
  }
}

export function assertProduct(p: DepositProduct): void {
  ensure(p !== null && typeof p === "object", "product phải là object");
  ensure(
    isIntIn(p.termMonths, 1, MAX_TERM_MONTHS),
    `termMonths phải trong [1, ${MAX_TERM_MONTHS}]`,
  );
  assertRatePpm(p.ratePpm, "product.ratePpm");
  assertTermConditions(p);
  if (p.ordinaryRatePpm !== null) assertRatePpm(p.ordinaryRatePpm, "product.ordinaryRatePpm");
  if (p.earlyWithdrawalRatePpm !== undefined && p.earlyWithdrawalRatePpm !== null) {
    assertRatePpm(p.earlyWithdrawalRatePpm, "product.earlyWithdrawalRatePpm");
  }
  ensure(
    p.interestBaseUnit === undefined || isIntIn(p.interestBaseUnit, 1, 1_000_000),
    "interestBaseUnit phải là số nguyên trong [1, 1.000.000]",
  );
  const terms = new Set<number>([p.termMonths]);
  for (const t of p.termRates ?? []) {
    ensure(
      isIntIn(t.termMonths, 1, MAX_TERM_MONTHS),
      `termRates.termMonths không hợp lệ: ${t.termMonths}`,
    );
    assertRatePpm(t.ratePpm, "termRates.ratePpm");
    assertTermConditions(resolveTerm(p, t));
    ensure(!terms.has(t.termMonths), `Kỳ hạn ${t.termMonths} tháng bị trùng trong bảng`);
    terms.add(t.termMonths);
  }
}

export function assertSavingsInput(input: SavingsInput): void {
  ensure(input !== null && typeof input === "object", "input phải là object");
  ensure(isLocalDate(input.startDate), `startDate không hợp lệ: ${String(input.startDate)}`);
  ensure(
    isIntIn(input.horizonMonths, 1, MAX_HORIZON_MONTHS),
    `horizonMonths phải trong [1, ${MAX_HORIZON_MONTHS}]`,
  );
  ensure(
    isYen(input.initialDeposit) && input.initialDeposit >= 0,
    "initialDeposit phải là Yen ≥ 0",
  );
  ensure(
    isYen(input.monthlyDeposit) && input.monthlyDeposit >= 0,
    "monthlyDeposit phải là Yen ≥ 0",
  );
  const end = savingsEndDate(input);
  ensure(
    isLocalDate(end) &&
      end > input.startDate &&
      end <= addMonths(input.startDate, input.horizonMonths) &&
      end > addMonths(input.startDate, input.horizonMonths - 1),
    "Ngày kết thúc phải sau ngày bắt đầu và nằm trong tầm nhìn.",
  );
  ensure(
    input.firstContributionDate === undefined ||
      (isLocalDate(input.firstContributionDate) && input.firstContributionDate >= input.startDate),
    "Ngày góp lần đầu phải từ ngày gửi ban đầu trở đi.",
  );
  ensure(
    input.contributionDay === undefined || isIntIn(input.contributionDay, 1, 31),
    "Ngày góp hằng tháng phải từ 1 đến 31.",
  );
  const dates = input.monthlyDeposit > 0 ? contributionDates(input) : [];
  ensure(
    input.initialDeposit + input.monthlyDeposit * dates.length <= MAX_ABS_YEN,
    "Tổng tiền góp vượt giới hạn D3",
  );
  const reserve = input.ordinaryReserve ?? 0;
  ensure(isYen(reserve) && reserve >= 0, "ordinaryReserve phải là Yen ≥ 0");
  ensure(
    reserve <= input.initialDeposit + (dates[0] === input.startDate ? input.monthlyDeposit : 0),
    "ordinaryReserve không được vượt khoản gửi ngày đầu",
  );
  ensure(
    input.singleBookMode === undefined ||
      input.singleBookMode === "common_end" ||
      input.singleBookMode === "per_contribution",
    "singleBookMode không hợp lệ",
  );
  assertProduct(input.product);
  assertTaxProfile(input.tax);
  // Ngày cuối (kể cả khoản khóa sau tầm nhìn) phải còn trong miền ngày kỹ thuật.
  addMonths(input.startDate, input.horizonMonths + 2 * MAX_TERM_MONTHS);
}

// ---------------------------------------------------------------------------
// Kết quả
// ---------------------------------------------------------------------------

export interface InterestPayment {
  date: LocalDate;
  /** `ordinary` hoặc id sổ (`b1`, `b2`…). */
  source: string;
  gross: Yen;
  tax: Yen;
  net: Yen;
  taxComponents: readonly { key: string; amount: Yen }[];
}

export interface EarlyBreak {
  ratePpm: RatePpm;
  /** `early` = lãi rút trước hạn đã nhập; `ordinary_fallback` = tạm dùng lãi không kỳ hạn (có nhãn). */
  rateSource: "early" | "ordinary_fallback";
  gross: Yen;
  tax: Yen;
  net: Yen;
  /** Số nhận nếu rút hết vào ngày xem. */
  payout: Yen;
}

export interface SavingsBook {
  id: string;
  origin: "deposit" | "rollover";
  rolledFromId: string | null;
  openDate: LocalDate;
  /** Ngày đáo hạn theo hợp đồng (có thể sau ngày xem). */
  maturityDate: LocalDate;
  termMonths: number;
  ratePpm: RatePpm;
  principal: Yen;
  /** `matured`: đáo hạn ≤ ngày xem. `locked`: đáo hạn sau ngày xem (còn khóa). */
  status: "matured" | "locked";
  /** Lãi của cả kỳ nếu giữ đến đáo hạn (gồm lãi giữa kỳ). */
  grossInterest: Yen;
  tax: Yen;
  netInterest: Yen;
  /** Số nhận tại đáo hạn (gốc + lãi ròng cuối kỳ; lãi giữa kỳ đã về không kỳ hạn). */
  payout: Yen;
  /** Phần tiền đáo hạn chuyển sang không kỳ hạn. */
  toOrdinary: Yen;
  /** Phần tiền đáo hạn được tái tục vào sổ mới. */
  rolledOver: Yen;
  /** Chỉ với sổ `locked`: định giá rút hết vào ngày xem; `null` nếu thiếu lãi rút sớm và lãi không kỳ hạn. */
  earlyBreak: EarlyBreak | null;
}

export interface MonthRow {
  /** 0..H. Hàng m là trạng thái cuối ngày `date = addMonths(start, m)`. */
  month: number;
  date: LocalDate;
  /** Tiền góp trong cửa sổ (ngày trước, ngày này]. Hàng 0 = tiền góp ngày đầu. */
  deposited: Yen;
  cumulativePrincipal: Yen;
  grossInterest: Yen;
  tax: Yen;
  netInterest: Yen;
  cumulativeNetInterest: Yen;
  /** Gốc đã góp + lãi ròng đã nhận (chưa tính lãi dồn chưa trả). */
  balance: Yen;
  /** Rút được đúng ngày này mà không giảm lãi: không kỳ hạn + sổ đáo hạn đúng ngày. */
  withdrawableOnDate: Yen;
  /** Tổng số nhận của các sổ đáo hạn trong cửa sổ (kể cả phần được tái tục). */
  maturedPayout: Yen;
}

export interface Valuation {
  grossInterest: Yen;
  tax: Yen;
  netInterest: Yen;
  finalTotal: Yen;
  /** Lợi suất năm theo dòng tiền có ngày (kiểu XIRR, ACT/365), đơn vị RatePpm; `null` = chưa tính được. */
  yieldPpm: number | null;
}

export interface StrategyResult {
  strategy: StrategyKey;
  startDate: LocalDate;
  endDate: LocalDate;
  /** Tổng tiền thực góp của phương án ((c) chỉ có tiền ban đầu). */
  totalPrincipal: Yen;
  /** Định giá rút hết vào ngày xem (sổ còn khóa rút trước hạn). `null` nếu không tính được. */
  atEnd: Valuation | null;
  /** Định giá giữ mọi sổ tới đáo hạn (sổ còn khóa nhận đủ lãi ở ngày đáo hạn sau ngày xem). */
  holdToMaturity: Valuation;
  /** Ngày nhận tiền cuối cùng khi giữ đến đáo hạn (= ngày xem nếu không có sổ khóa). */
  lastMaturityDate: LocalDate;
  /** Tổng gốc của các sổ còn khóa sau ngày xem. */
  lockedPrincipal: Yen;
  /** Thuế theo thành phần (định giá giữ đến đáo hạn). */
  taxByComponent: readonly { key: string; label: string; amount: Yen }[];
  /** Các lần trả lãi tới ngày xem (cả hai cách định giá dùng chung). */
  payments: readonly InterestPayment[];
  books: readonly SavingsBook[];
  months: readonly MonthRow[];
  /** Các khoản góp thực tế (ngày, số tiền) của phương án. */
  deposits: readonly { date: LocalDate; amount: Yen }[];
  /** Sổ cái không kỳ hạn: tiền vào và lãi ròng được ghi có, theo ngày. */
  ordinaryLedger: readonly { date: LocalDate; amount: Yen }[];
  /** Số dư không kỳ hạn cuối ngày xem. */
  ordinaryFinalBalance: Yen;
  /** Mọi lãi suất áp dụng đều bằng 0. */
  allRatesZero: boolean;
  /** Ghi chú giả định hiển thị kèm kết quả. */
  assumptions: readonly string[];
  issues: readonly SavingsIssue[];
}
