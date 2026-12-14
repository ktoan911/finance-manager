/**
 * Hợp đồng máy tính lãi tiết kiệm (D15, D15a). Server action nhận các input ở đây, trả view-model
 * thuần dữ liệu (JSON được) để client hiển thị. Mọi phép tính chạy ở server qua `@/domain/savings`.
 *
 * Lãi suất: số nguyên RatePpm (1 = 0,001 %/năm). Tiền: `Yen` nguyên (D3). Ngày: `LocalDate` Tokyo.
 * D18: VM mang `currency` (đơn vị lúc tính); UI định dạng bằng `formatMoney(amount, vm.currency)`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Currency, Yen } from "@/domain/money";
import { currencySchema } from "../inputs/settings";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  nonNegativeYenSchema,
  optionalTextSchema,
  positiveYenSchema,
} from "../primitives";

export const SAVINGS_MODEL_VERSION = "D15a-3";

export const COMPOUNDING_VALUES = ["none", "monthly", "semiannual", "annual"] as const;
export const MATURITY_VALUES = [
  "rollover_principal_and_interest",
  "rollover_principal",
  "to_ordinary",
] as const;
export const VALUATION_VALUES = ["at_end", "hold_to_maturity"] as const;
export const TAX_KINDS = ["japan", "exempt", "custom"] as const;
export const STRATEGY_VALUES = [
  "separate_books",
  "single_book",
  "lump_sum",
  "ordinary_only",
] as const;

export type CompoundingValue = (typeof COMPOUNDING_VALUES)[number];
export type MaturityValue = (typeof MATURITY_VALUES)[number];
export type ValuationValue = (typeof VALUATION_VALUES)[number];
export type TaxKind = (typeof TAX_KINDS)[number];
export type StrategyValue = (typeof STRATEGY_VALUES)[number];

const int = (min: number, max: number, message: string) =>
  z.coerce
    .number({ error: message })
    .refine((v) => Number.isSafeInteger(v) && v >= min && v <= max, { message });

export const ratePpmSchema = int(
  0,
  100_000,
  "Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy.",
);
export const taxRatePpmSchema = int(
  0,
  100_000,
  "Nhập thuế suất từ 0% đến 100%, tối đa ba chữ số sau dấu phẩy.",
);
export const termMonthsSchema = int(1, 120, "Nhập kỳ hạn lớn hơn 0 (tối đa 120 tháng).");
export const horizonMonthsSchema = int(1, 600, "Tầm nhìn từ 1 đến 600 tháng.");

export const termRateSchema = z.object({
  termMonths: termMonthsSchema,
  ratePpm: ratePpmSchema,
  compounding: z.enum(COMPOUNDING_VALUES).optional(),
  interimPayoutMonths: termMonthsSchema.nullish(),
  onMaturity: z.enum(MATURITY_VALUES).optional(),
});

export const taxInputSchema = z
  .object({
    kind: z.enum(TAX_KINDS),
    customRatePpm: taxRatePpmSchema.nullish(),
  })
  .refine((t) => t.kind !== "custom" || (t.customRatePpm ?? null) !== null, {
    message: "Nhập thuế suất từ 0% đến 100%, tối đa ba chữ số sau dấu phẩy.",
    path: ["customRatePpm"],
  });
export type SavingsTaxInput = z.input<typeof taxInputSchema>;

/** Sản phẩm dùng để tính (từ bảng lãi hoặc nhập trực tiếp). */
export const savingsProductInputSchema = z
  .object({
    termMonths: termMonthsSchema,
    ratePpm: ratePpmSchema,
    compounding: z.enum(COMPOUNDING_VALUES).default("none"),
    interimPayoutMonths: termMonthsSchema.nullish(),
    onMaturity: z.enum(MATURITY_VALUES).default("rollover_principal_and_interest"),
    ordinaryRatePpm: ratePpmSchema.nullable(),
    earlyWithdrawalRatePpm: ratePpmSchema.nullish(),
    interestBaseUnit: int(1, 1_000_000, "Đơn vị gốc tính lãi phải từ 1").default(1),
    termRates: z.array(termRateSchema).max(30).default([]),
  })
  .refine((p) => !p.interimPayoutMonths || p.compounding === "none", {
    message: "Trả lãi giữa kỳ chỉ dùng với lãi đơn.",
    path: ["interimPayoutMonths"],
  });
export type SavingsProductInput = z.input<typeof savingsProductInputSchema>;

/** Đầu vào chung của Máy tính / So sánh. */
export const savingsCalcInputSchema = z.object({
  startDate: localDateSchema,
  horizonMonths: horizonMonthsSchema,
  endDate: localDateSchema.optional(),
  firstContributionDate: localDateSchema.optional(),
  contributionDay: int(1, 31, "Ngày góp hằng tháng phải từ 1 đến 31.").optional(),
  initialDeposit: nonNegativeYenSchema,
  monthlyDeposit: nonNegativeYenSchema,
  product: savingsProductInputSchema,
  tax: taxInputSchema,
  autoFitTerm: z.boolean().default(false),
  singleBookMode: z.enum(["common_end", "per_contribution"]).default("common_end"),
  valuation: z.enum(VALUATION_VALUES).default("at_end"),
  /** Nhu cầu rút tiền (tùy chọn, cả hai trường đi cùng nhau). */
  need: z.object({ amount: positiveYenSchema, date: localDateSchema }).nullish(),
  /** Ngày xem rút trước hạn (G05). */
  earlyWithdrawalDate: localDateSchema.nullish(),
  /** Kịch bản lãi thấp/cao cho khoản mới (G09). */
  rateScenarios: z.object({ lowPpm: ratePpmSchema, highPpm: ratePpmSchema }).nullish(),
  /** Lạm phát giả định (G10), RatePpm, có thể âm (> −100 %). */
  inflationPpm: z.coerce
    .number()
    .refine((v) => Number.isSafeInteger(v) && v > -100_000 && v <= 100_000, {
      message: "Lạm phát giả định phải lớn hơn −100% và tối đa 100%.",
    })
    .nullish(),
  /** Mục tiêu (G13), ví dụ từ Quỹ mục tiêu. */
  target: positiveYenSchema.nullish(),
  /** Bảng lãi nguồn (để ghi chú khi lưu). */
  rateTableId: idSchema.nullish(),
  /** Phương án đang chọn (G03). */
  selected: z.enum(STRATEGY_VALUES).nullish(),
  /** "Hôm nay" chỉ để kiểm thử; server luôn dùng đồng hồ của mình. */
});
export type SavingsCalcInput = z.input<typeof savingsCalcInputSchema>;
export type SavingsCalcData = z.output<typeof savingsCalcInputSchema>;

/** Tính ngược: một trong hai chế độ. */
export const savingsSolveInputSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("monthly"),
    target: positiveYenSchema,
    horizonMonths: horizonMonthsSchema,
    base: savingsCalcInputSchema.omit({ monthlyDeposit: true, horizonMonths: true }),
  }),
  z.object({
    mode: z.literal("months"),
    target: positiveYenSchema,
    monthlyDeposit: nonNegativeYenSchema,
    maxMonths: horizonMonthsSchema.default(600),
    base: savingsCalcInputSchema.omit({ monthlyDeposit: true, horizonMonths: true, endDate: true }),
  }),
]);
export type SavingsSolveInput = z.input<typeof savingsSolveInputSchema>;
export type SavingsSolveData = z.output<typeof savingsSolveInputSchema>;

// ---------------------------------------------------------------------------
// Bảng lãi suất
// ---------------------------------------------------------------------------

export const rateRowInputSchema = z
  .object({
    termMonths: termMonthsSchema,
    ratePpm: ratePpmSchema,
    compounding: z.enum(COMPOUNDING_VALUES).default("none"),
    interimPayoutMonths: termMonthsSchema.nullish(),
    onMaturity: z.enum(MATURITY_VALUES).default("to_ordinary"),
  })
  .refine((r) => !r.interimPayoutMonths || r.compounding === "none", {
    message: "Trả lãi giữa kỳ chỉ dùng với lãi đơn.",
    path: ["interimPayoutMonths"],
  });

const shortText = (max: number) =>
  z.string().trim().min(1, "Không được để trống").max(max, `Tối đa ${max} ký tự`);

export const upsertRateTableInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    /** Không có = tạo mới. */
    id: idSchema.nullish(),
    institution: shortText(100),
    productName: shortText(100),
    recordedOn: localDateSchema,
    source: optionalTextSchema(200),
    ordinaryRatePpm: ratePpmSchema.nullable(),
    earlyWithdrawalRatePpm: ratePpmSchema.nullish(),
    interestBaseUnit: int(1, 1_000_000, "Đơn vị gốc tính lãi phải từ 1").default(1),
    rows: z.array(rateRowInputSchema).min(1, "Thêm ít nhất một kỳ hạn.").max(30),
  })
  .superRefine((t, ctx) => {
    const seen = new Set<number>();
    t.rows.forEach((r, i) => {
      if (seen.has(r.termMonths)) {
        ctx.addIssue({
          code: "custom",
          message: "Kỳ hạn này đã có trong bảng. Chỉnh dòng hiện có hoặc tạo bảng khác.",
          path: ["rows", i, "termMonths"],
        });
      }
      seen.add(r.termMonths);
    });
  });
export type UpsertRateTableInput = z.input<typeof upsertRateTableInputSchema>;
export type UpsertRateTableData = z.output<typeof upsertRateTableInputSchema>;

export const deleteByIdInputSchema = z.object({ id: idSchema });

// ---------------------------------------------------------------------------
// Kịch bản và nhắc
// ---------------------------------------------------------------------------

export const saveScenarioInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  name: shortText(100),
  note: optionalTextSchema(500),
  goalId: idSchema.nullish(),
  calc: savingsCalcInputSchema,
  computedCurrency: currencySchema,
});
export type SaveScenarioInput = z.input<typeof saveScenarioInputSchema>;

export const createReminderInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  scenarioId: idSchema,
  strategy: z.enum(STRATEGY_VALUES),
  bookId: idSchema,
  daysBefore: int(0, 60, "Số ngày nhắc trước từ 0 đến 60."),
});
export type CreateReminderInput = z.input<typeof createReminderInputSchema>;

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface SavingsWhyItem {
  label: string;
  value: string;
}

export interface SavingsSuggestionVM {
  code: string;
  severity: "info" | "advice" | "warning";
  severityLabel: string;
  message: string;
  note: string | null;
  /** "Vì sao có gợi ý này?": điều kiện, ngưỡng, số liệu và ngày. */
  condition: string;
  why: SavingsWhyItem[];
}

export interface SavingsBookVM {
  id: string;
  label: string;
  origin: "deposit" | "rollover";
  rolledFromId: string | null;
  openDate: LocalDate;
  maturityDate: LocalDate;
  termMonths: number;
  ratePpm: number;
  principal: Yen;
  grossInterest: Yen;
  tax: Yen;
  netInterest: Yen;
  payout: Yen;
  toOrdinary: Yen;
  rolledOver: Yen;
  /** `matured` (≤ ngày xem) hoặc `locked` (sau ngày xem). */
  status: "matured" | "locked";
  /** Rút hết vào ngày xem (sổ khóa); null nếu chưa tính được. */
  earlyBreakPayout: Yen | null;
  earlyBreakFallback: boolean;
  /** Kỳ tiếp theo (nếu tái tục trước ngày xem). */
  nextMaturityDate: LocalDate | null;
}

export interface SavingsMonthVM {
  month: number;
  date: LocalDate;
  deposited: Yen;
  cumulativePrincipal: Yen;
  grossInterest: Yen;
  tax: Yen;
  netInterest: Yen;
  balance: Yen;
  withdrawable: Yen;
  maturedPayout: Yen;
}

export interface SavingsValuationVM {
  grossInterest: Yen;
  tax: Yen;
  netInterest: Yen;
  finalTotal: Yen;
  yieldPpm: number | null;
}

export interface SavingsStrategyVM {
  key: StrategyValue;
  label: string;
  description: string;
  status: "ranked" | "reference" | "excluded";
  statusNote: string | null;
  rank: number | null;
  principal: Yen;
  /** Theo cách định giá đang dùng; null nếu chưa tính được. */
  valuation: SavingsValuationVM | null;
  atEnd: SavingsValuationVM | null;
  holdToMaturity: SavingsValuationVM;
  diffFromBest: Yen | null;
  withdrawableAtNeed: Yen | null;
  withdrawableAtEnd: Yen;
  lockedPrincipal: Yen;
  availableAtEnd: Yen;
  lastMaturityDate: LocalDate;
  appliedRates: string;
  taxByComponent: { key: string; label: string; amount: Yen }[];
  assumptions: string[];
  issues: string[];
  books: SavingsBookVM[];
  months: SavingsMonthVM[];
}

export interface SavingsCalcVM {
  /** D18: đơn vị tiền lúc tính (kịch bản đã lưu giữ đơn vị lúc lưu). */
  currency: Currency;
  modelVersion: string;
  calculatedOn: LocalDate;
  startDate: LocalDate;
  endDate: LocalDate;
  horizonMonths: number;
  depositCount: number;
  firstDepositDate: LocalDate | null;
  lastDepositDate: LocalDate | null;
  totalPrincipal: Yen;
  taxLabel: string;
  valuation: ValuationValue;
  valuationLabel: string;
  needDate: LocalDate | null;
  needAmount: Yen | null;
  /** Chưa có dòng góp (cả hai bằng 0): không xếp hạng. */
  noDeposits: boolean;
  best: StrategyValue | null;
  liquidityStrategy?: StrategyValue;
  /** Hàng theo thứ tự hiển thị: xếp hạng, rồi bị loại, rồi mốc tham chiếu. */
  strategies: SavingsStrategyVM[];
  suggestions: SavingsSuggestionVM[];
  assumptions: string[];
}

export interface SavingsSolveRowVM {
  key: StrategyValue;
  label: string;
  status: string;
  statusLabel: string;
  monthlyDeposit: Yen | null;
  months: number | null;
  reachDate: LocalDate | null;
  finalTotal: Yen | null;
  /** Bằng chứng nhỏ nhất: tổng cuối ở mức góp − 1. */
  finalTotalBelow: Yen | null;
  depositCount: number | null;
  totalPrincipal: Yen | null;
  message: string | null;
}

export interface SavingsSolveVM {
  currency: Currency;
  mode: "monthly" | "months";
  target: Yen;
  rows: SavingsSolveRowVM[];
  suggestions: SavingsSuggestionVM[];
  startDate: LocalDate;
  /** Đã đủ ngay ngày bắt đầu. */
  reachedAtStart: boolean;
}

export interface SavingsRateRowVM {
  id: string;
  termMonths: number;
  termLabel: string;
  ratePpm: number;
  rateLabel: string;
  compounding: CompoundingValue;
  compoundingLabel: string;
  interimPayoutMonths: number | null;
  onMaturity: MaturityValue;
  onMaturityLabel: string;
}

export interface SavingsRateTableVM {
  id: string;
  institution: string;
  productName: string;
  label: string;
  recordedOn: LocalDate;
  source: string | null;
  ordinaryRatePpm: number | null;
  ordinaryRateLabel: string;
  earlyWithdrawalRatePpm: number | null;
  earlyWithdrawalLabel: string;
  interestBaseUnit: number;
  rows: SavingsRateRowVM[];
  updatedAt: number;
}

export interface SavingsGoalOptionVM {
  id: string;
  name: string;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  held: Yen;
  remainingToTarget: Yen;
}

export interface SavingsReminderVM {
  id: string;
  scenarioId: string;
  scenarioName: string;
  strategy: StrategyValue;
  bookId: string;
  bookLabel: string;
  maturityDate: LocalDate;
  remindOn: LocalDate;
  daysBefore: number;
  /** Ngày nhắc đã tới (hôm nay ≥ ngày nhắc) và chưa qua đáo hạn. */
  due: boolean;
}

export interface SavingsScenarioSummaryVM {
  id: string;
  /** Đơn vị lúc lưu (không quy đổi, D18). */
  currency: Currency;
  /** Khác đơn vị hiện tại của ứng dụng → nhãn "Lưu theo ¥ / ₫". */
  currencyDiffers: boolean;
  name: string;
  note: string | null;
  goalId: string | null;
  goalName: string | null;
  targetAmount: Yen | null;
  calculatedOn: LocalDate;
  startDate: LocalDate;
  endDate: LocalDate;
  rateTableId: string | null;
  rateTableLabel: string | null;
  rateTableRecordedOn: LocalDate | null;
  /** Bảng lãi nguồn đã đổi (hoặc bị xóa) sau khi lưu. */
  rateTableChanged: boolean;
  modelVersion: string;
  modelChanged: boolean;
  taxLabel: string;
  bestStrategy: StrategyValue | null;
  bestLabel: string | null;
  bestFinalTotal: Yen | null;
  reminderCount: number;
  /** Đầu vào nguyên lúc lưu (để "Sao chép để thử", "Tính lại với bảng lãi mới"). */
  input: SavingsCalcInput;
}

export interface SavingsScenarioDetailVM extends SavingsScenarioSummaryVM {
  result: SavingsCalcVM;
  reminders: SavingsReminderVM[];
}

export interface SavingsOverviewVM {
  today: LocalDate;
  /** Đơn vị tiền hiện tại của ứng dụng (D18). */
  currency: Currency;
  rateTables: SavingsRateTableVM[];
  goals: SavingsGoalOptionVM[];
  scenarios: SavingsScenarioSummaryVM[];
  reminders: SavingsReminderVM[];
  /** Hồ sơ thuế mặc định theo đơn vị tiền (D18): JPY → Nhật, VND → Không chịu thuế. */
  defaultTaxKind: TaxKind;
}
