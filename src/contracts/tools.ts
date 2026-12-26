/**
 * D38: công cụ — サブスク (khoản chi định kỳ), gửi tiền về nhà + tỷ giá, thử thách không chi tiêu.
 * Dữ liệu tính khi đọc từ giao dịch; cài đặt và thử thách lưu trong `app_preferences` khóa `server:`.
 *
 * Query: `getSubscriptions()`, `getRemittance()`, `getChallenges()`.
 * Action: `dismissSubscription`, `updateRemittanceSettings`, `refreshFxRate`, `createChallenge`,
 * `endChallenge`, `deleteChallenge`.
 */
import { z } from "zod";
import type { ChallengeProgress, Challenge } from "@/domain/challenges";
import { CHALLENGE_MAX_DAYS } from "@/domain/challenges";
import type { LocalDate } from "@/domain/dates";
import type { FxStats } from "@/domain/remittance";
import type { RemitAdvice, RemitPlan } from "@/domain/remittance/advisor";
import type { SendSummary } from "@/domain/remittance/send";
import type { ServiceStat } from "@/domain/remittance/services";
import type { MonthSchedule } from "@/domain/remittance/schedule";
import type { DependentYear, RecipientPlan } from "@/domain/remittance/dependents";
import type { PayslipBaseline, PayslipComparison, PayslipData } from "@/domain/payslip";
import type { PotLedger, PotDeposit } from "@/domain/remittance/vn-pot";
import type { DetectedSubscription } from "@/domain/subscriptions";
import { idempotencyKeySchema, idSchema, localDateSchema, moneyWriteBase } from "./primitives";
import type { WithdrawQuote } from "@/domain/savings-pool";

// --- サブスク ---------------------------------------------------------------

/** D54: lịch Định kỳ đang theo dõi khoản サブスク này (khớp theo tên). */
export interface SubscriptionRuleLink {
  id: string;
  amount: number;
  autoRecord: boolean;
}

export type SubscriptionItemVM = DetectedSubscription & { rule: SubscriptionRuleLink | null };

export const addSubscriptionToRecurringInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  key: z.string().trim().min(1).max(120),
  autoRecord: z.boolean().default(true),
});
export type AddSubscriptionToRecurringInput = z.input<typeof addSubscriptionToRecurringInputSchema>;

export interface SubscriptionsVM {
  today: LocalDate;
  items: SubscriptionItemVM[];
  dismissed: SubscriptionItemVM[];
  /** Tổng các khoản đang trả, quy ra tháng / năm. */
  monthlyTotal: number;
  yearlyTotal: number;
}

export const dismissSubscriptionInputSchema = z.object({
  key: z.string().trim().min(1).max(120),
  dismissed: z.boolean(),
});
export type DismissSubscriptionInput = z.input<typeof dismissSubscriptionInputSchema>;

// --- Gửi tiền về nhà --------------------------------------------------------

export interface RemittanceSettings {
  /** null = tự nhận theo tên danh mục ("Gửi tiền về nhà", "仕送り"…). */
  categoryIds: string[] | null;
  /** Báo khi 1 ¥ ≥ số ₫ này. */
  alertRate: number | null;
  lastAlertDate: LocalDate | null;
  /** D52: kế hoạch gửi (mục tiêu tháng, phí dịch vụ, quỹ khẩn cấp, dịp). */
  plan: RemitPlan;
}

export interface RemittanceVM {
  today: LocalDate;
  categories: { id: string; name: string; archived: boolean }[];
  categoryIds: string[];
  autoDetected: boolean;
  thisYear: number;
  last12: number;
  avgPerMonth: number;
  months: { month: string; label: string; amount: number }[];
  recent: {
    id: string;
    date: LocalDate;
    amount: number;
    label: string | null;
    account: string;
    vndNow: number | null;
    /** D55: dịch vụ đã dùng, số ₫ nhà thực nhận, tỷ giá thị trường ngày gửi, hao hụt %. */
    service: string | null;
    receivedVnd: number | null;
    /** D57: tỷ giá dịch vụ báo lúc gửi. */
    serviceRate: number | null;
    /** D58: người nhận (扶養控除). */
    recipientId: string | null;
    /** D59: đã có biên lai. */
    receiptOk: boolean;
    marketRate: number | null;
    lossPct: number | null;
  }[];
  /** D57: lịch gửi tháng này theo chiến thuật (null khi chưa có danh mục gửi tiền). */
  schedule: MonthSchedule | null;
  /** D58: tỷ giá dịch vụ thấp nhất vẫn "chuyển luôn" theo giá giữa mới nhất. */
  threshold: number | null;
  /** D58: tiền gửi cho từng người thân theo năm (扶養控除 38 man/người). */
  dependents: {
    current: DependentYear;
    previous: DependentYear;
    /** D59: xếp lệnh tháng cho từng người (năm nay; từ tháng 10 thêm năm sau). */
    plans: RecipientPlan[];
  };
  /** D58: dịch vụ + số ₫ nhận của các lần gửi trong 2 năm (bảng kê). */
  sendDetails: Record<string, { service: string | null; receivedVnd: number | null }>;
  /** D55: so sánh dịch vụ từ các lần gửi có ghi số ₫ nhận (hao hụt ít nhất trước). */
  services: ServiceStat[];
  /** Tên dịch vụ đã dùng (gợi ý khi nhập). */
  serviceNames: string[];
  fx: (FxStats & { history: { date: LocalDate; rate: number }[]; fetchedAt: number }) | null;
  thisYearVnd: number | null;
  alertRate: number | null;
  /** D52: kế hoạch gửi đã lưu. */
  plan: RemitPlan;
  /** D52: gợi ý khi nào gửi, gửi bao nhiêu (null khi chưa tính được). */
  advice: RemitAdvice | null;
  /** D53: lựa chọn nguồn tiền cho quy trình gửi (null khi chưa tính được). */
  send: RemitSendOptions | null;
}

export const remitPlanSchema = z.object({
  monthlyTargetJpy: z.number().int().min(0).max(100_000_000).nullable(),
  feeFixedJpy: z.number().int().min(0).max(100_000),
  feePct: z.number().min(0).max(20),
  maxFeePct: z.number().min(0.1).max(20),
  events: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        date: localDateSchema,
        amountVnd: z.number().int().min(0).max(100_000_000_000).nullable(),
      }),
    )
    .max(20),
  // D57
  windowStartDay: z.number().int().min(1).max(31),
  windowEndDay: z.number().int().min(1).max(31),
  maxSpreadPct: z.number().min(0).max(10),
  service: z.string().trim().max(40),
  feeTiers: z
    .array(
      z.object({
        upToJpy: z.number().int().min(1).max(100_000_000),
        feeJpy: z.number().int().min(0).max(100_000),
      }),
    )
    .max(10),
  usageDate: localDateSchema.nullable(),
  vnRatePct: z.number().min(0).max(30),
  vnTermMonths: z.number().int().min(1).max(60),
  vnOpeningVnd: z.number().int().min(0).max(1_000_000_000_000),
  vnOpeningDate: localDateSchema.nullable(),
  // D58
  recipients: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        name: z.string().trim().min(1).max(40),
        birthYear: z.number().int().min(1900).max(2100).nullable(),
        // D59: giấy tờ của người đó (bản ghi D58 chưa có ⇒ mặc định chưa có gì).
        docs: z
          .object({ birthCert: z.boolean(), residence: z.boolean(), translated: z.boolean() })
          .default({ birthCert: false, residence: false, translated: false }),
      }),
    )
    .max(10),
  defaultRecipientId: z.string().max(40).nullable(),
  // D59
  dependentBufferJpy: z.number().int().min(0).max(100_000).default(5_000),
  dependentRule2028: z.boolean().default(false),
});

/** D55: ghi dịch vụ đã dùng và số ₫ nhà thực nhận cho một lần gửi. */
export const recordRemitDetailsInputSchema = z.object({
  transactionId: idSchema,
  service: z.string().trim().max(40).nullable(),
  receivedVnd: z.number().int().min(0).max(100_000_000_000).nullable(),
  /** D58: người nhận (扶養控除); không gửi = giữ nguyên. */
  recipientId: z.string().max(40).nullish(),
  /** D59: đã có biên lai đủ thông tin; không gửi = giữ nguyên. */
  receiptOk: z.boolean().optional(),
});
export type RecordRemitDetailsInput = z.input<typeof recordRemitDetailsInputSchema>;

export const updateRemittanceSettingsInputSchema = z.object({
  categoryIds: z.array(idSchema).max(20).nullable().optional(),
  alertRate: z.number().positive().max(10_000).nullable().optional(),
  /** D52. */
  plan: remitPlanSchema.optional(),
});
export type UpdateRemittanceSettingsInput = z.input<typeof updateRemittanceSettingsInputSchema>;

// --- Thử thách ----------------------------------------------------------------

export interface ChallengeVM extends Challenge {
  categoryNames: string[];
  progress: ChallengeProgress;
}

export interface ChallengesVM {
  today: LocalDate;
  items: ChallengeVM[];
  categories: { id: string; name: string }[];
}

export const createChallengeInputSchema = z
  .object({
    name: z.string().trim().max(60).optional(),
    kind: z.enum(["no_spend", "categories"]),
    categoryIds: z.array(idSchema).max(20).default([]),
    days: z.number().int().min(1).max(CHALLENGE_MAX_DAYS),
    start: localDateSchema.optional(),
  })
  .refine((v) => v.kind === "no_spend" || v.categoryIds.length > 0, {
    message: "Chọn ít nhất một danh mục",
    path: ["categoryIds"],
  });
export type CreateChallengeInput = z.input<typeof createChallengeInputSchema>;

export const challengeIdInputSchema = z.object({ id: z.string().trim().min(1).max(64) });
export type ChallengeIdInput = z.input<typeof challengeIdInputSchema>;

// D53: quy trình "Gửi tiền về nhà" (chọn nguồn → quy ₫ → AI đánh giá → quyết định).
export const remitSendChoiceSchema = z.object({
  /** D57: tỷ giá dịch vụ (DCOM) đang báo; có thì tính ₫ nhận chính xác và kiểm khoảng cách. */
  serviceRate: z.number().positive().max(10_000).nullish(),
  /** D57: tiền thưởng — gửi ngay một lệnh riêng, không theo lịch tháng. */
  bonus: z.boolean().optional(),
  /** D58: người nhận (扶養控除). */
  recipientId: z.string().max(40).nullish(),
  /** D55: dịch vụ định dùng (tính hao hụt theo số liệu thật nếu có). */
  service: z.string().trim().max(40).nullish(),
  fromFree: z.number().int().min(0).max(1_000_000_000),
  bookIds: z.array(idSchema).max(20),
  goals: z
    .array(z.object({ id: idSchema, amount: z.number().int().min(0).max(1_000_000_000) }))
    .max(20),
});
export type RemitSendChoiceInput = z.input<typeof remitSendChoiceSchema>;

export const sendRemittanceInputSchema = remitSendChoiceSchema.extend({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  accountId: idSchema,
});
export type SendRemittanceInput = z.input<typeof sendRemittanceInputSchema>;

/** D58: "Đã gửi rồi, chỉ ghi lại" — ghi lần gửi đã chuyển ngoài app kèm số ₫ thật và phí. */
export const recordRemittanceInputSchema = z.object({
  ...moneyWriteBase.shape,
  idempotencyKey: idempotencyKeySchema,
  accountId: idSchema,
  date: localDateSchema,
  amount: z.number().int().min(1).max(1_000_000_000),
  service: z.string().trim().max(40).nullish(),
  serviceRate: z.number().positive().max(10_000).nullish(),
  receivedVnd: z.number().int().min(0).max(100_000_000_000).nullish(),
  recipientId: z.string().max(40).nullish(),
  receiptOk: z.boolean().optional(),
  /** Ghi luôn phí bậc của dịch vụ thành khoản chi riêng. */
  withFee: z.boolean(),
});
export type RecordRemittanceInput = z.input<typeof recordRemittanceInputSchema>;

export interface RemitSendOptions {
  today: LocalDate;
  free: { available: number; reserve: number; spendable: number };
  books: {
    id: string;
    name: string;
    valueToday: number;
    maturityDate: LocalDate | null;
    earlyRatePpm: number | null;
    quote: WithdrawQuote;
  }[];
  goals: {
    id: string;
    name: string;
    held: number;
    targetAmount: number | null;
    targetDate: LocalDate | null;
  }[];
  accounts: { id: string; name: string; type: string }[];
  defaultAccountId: string | null;
  category: { id: string; name: string } | null;
  /** Ngân sách gửi về nhà còn lại của kỳ hiện tại. */
  budgetLeft: number;
}

export interface RemitSendEvaluation {
  summary: SendSummary;
  explanation: { summary: string; tips: string[]; source: "ai" | "rules" };
}

// --- D56: Kế hoạch về nước ----------------------------------------------------

export const PENSION_KINDS = ["kosei", "kokumin", "none"] as const;

export const saveReturnPlanInputSchema = z.object({
  returnDate: localDateSchema.nullable(),
  pensionKind: z.enum(PENSION_KINDS),
  /** Số tháng đã/sẽ đóng hưu trí tới ngày về. */
  pensionMonths: z.number().int().min(0).max(600).nullable(),
  /** 厚生年金: tiền bị trừ mỗi tháng trên bảng lương. */
  monthlyKoseiDeduction: z.number().int().min(0).max(1_000_000).nullable(),
});
export type SaveReturnPlanInput = z.input<typeof saveReturnPlanInputSchema>;

export const toggleReturnChecklistInputSchema = z.object({
  id: z.string().trim().min(1).max(40),
  done: z.boolean(),
});
export type ToggleReturnChecklistInput = z.input<typeof toggleReturnChecklistInputSchema>;

export interface ReturnPlanSettings {
  returnDate: LocalDate | null;
  pensionKind: (typeof PENSION_KINDS)[number];
  pensionMonths: number | null;
  monthlyKoseiDeduction: number | null;
  done: string[];
}

export interface ReturnPlanVM {
  today: LocalDate;
  settings: ReturnPlanSettings;
  /** null khi chưa đặt ngày về. */
  daysLeft: number | null;
  monthsLeft: number | null;
  netWorth: { cash: number; books: number; receivable: number; debt: number; net: number };
  monthly: { avgSurplus: number | null; avgRemit: number; keep: number | null };
  /** Ước tính tài sản ròng vào ngày về (không gồm hưu trí). */
  projectedAtReturn: number | null;
  pension: {
    kind: (typeof PENSION_KINDS)[number];
    months: number;
    multiplier: number;
    gross: number;
    tax: number;
    net: number;
    basis: number;
    exactBasis: boolean;
  } | null;
  fxRate: number | null;
  /** Sổ chưa rút có ngày đáo hạn sau ngày về (hoặc không kỳ hạn). */
  books: {
    id: string;
    name: string;
    maturityDate: LocalDate | null;
    payoutAtReturn: number;
    lostAtReturn: number;
  }[];
  subscriptions: { name: string; amount: number; cadence: string }[];
  bills: { id: string; name: string; amount: number }[];
  owedToYou: { name: string; amount: number }[];
  checklist: {
    id: string;
    title: string;
    detail: string;
    dueDate: LocalDate | null;
    done: boolean;
    overdue: boolean;
  }[];
}

// --- D57: Tiền ở quê ----------------------------------------------------------

export interface VnPotVM {
  today: LocalDate;
  ledger: PotLedger;
  deposits: (PotDeposit & { id: string | null })[];
  settings: {
    ratePct: number;
    termMonths: number;
    openingVnd: number;
    openingDate: LocalDate | null;
    usageDate: LocalDate | null;
  };
  plan: RemitPlan;
  /** Tỷ giá giữa thị trường hôm nay (quy ra ¥). */
  rate: number | null;
}

// ---------------------------------------------------------------------------
// D59: phiếu lương (chỉ tham khảo, không ghi vào sổ)
// ---------------------------------------------------------------------------

const payslipMonthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Chọn tháng lương");
const payslipNumber = z.number().int().min(-100_000_000).max(100_000_000).nullable();

export const payslipDataSchema = z.object({
  gross: payslipNumber,
  commute: payslipNumber,
  overtime: payslipNumber,
  health: payslipNumber,
  care: payslipNumber,
  pension: payslipNumber,
  employment: payslipNumber,
  incomeTax: payslipNumber,
  residentTax: payslipNumber,
  otherDeductions: payslipNumber,
  totalDeductions: payslipNumber,
  net: payslipNumber,
});

/** Ảnh phiếu lương đã thu nhỏ ở trình duyệt (data URL JPEG/PNG/WebP). */
export const readPayslipInputSchema = z.object({
  image: z
    .string()
    .max(6_000_000, "Ảnh quá lớn")
    .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/, "Ảnh không hợp lệ"),
});
export type ReadPayslipInput = z.input<typeof readPayslipInputSchema>;

export const savePayslipInputSchema = z.object({
  month: payslipMonthSchema,
  data: payslipDataSchema,
  source: z.enum(["image", "manual"]),
});
export type SavePayslipInput = z.input<typeof savePayslipInputSchema>;

export const deletePayslipInputSchema = z.object({ month: payslipMonthSchema });
export type DeletePayslipInput = z.input<typeof deletePayslipInputSchema>;

export const payslipBaselineSchema = z.object({
  standardMonthly: z.number().int().min(0).max(10_000_000),
  pensionPct: z.number().min(0).max(30),
  healthPct: z.number().min(0).max(30),
  employmentPct: z.number().min(0).max(5),
  incomeTaxMonthly: z.number().int().min(0).max(10_000_000).nullable(),
  residentTaxMonthly: z.number().int().min(0).max(10_000_000),
});
export type PayslipBaselineInput = z.input<typeof payslipBaselineSchema>;

export interface PayslipVM {
  today: LocalDate;
  baseline: PayslipBaseline;
  /** Mới nhất trước. */
  slips: {
    month: string;
    source: "image" | "manual";
    data: PayslipData;
    comparison: PayslipComparison;
  }[];
}
