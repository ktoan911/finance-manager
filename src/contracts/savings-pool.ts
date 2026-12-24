/**
 * D33/D44: Tiết kiệm tự do và sổ gửi ngân hàng (trang Tiết kiệm → Tổng & sổ gửi).
 *
 * - D44: Tiết kiệm tự do tính khi đọc (D19) = tổng số dư tài khoản − ngân sách kỳ này còn lại −
 *   tiền đang giữ trong quỹ mục tiêu. Công thức ở `src/domain/savings-pool`.
 * - Sổ gửi là khoản riêng: mở/rút sổ không đổi Tiết kiệm tự do, không ghi giao dịch.
 * - Bổ sung / lấy ra Tiết kiệm tự do ghi giao dịch điều chỉnh số dư vào một tài khoản.
 * - Cho vay (D27) chỉ được tối đa số Tiết kiệm tự do đang có.
 *
 * Query: `getSavingsPool(): Promise<SavingsPoolVM>` (`src/server/queries/savings-pool.ts`).
 * Action (`src/server/actions/savings-pool.ts`, `Result<T>`, `moneyEpoch`, idempotent):
 *   `openSavingsBook`, `closeSavingsBook`, `deleteSavingsBook`, `adjustSavings`,
 *   `emergencyWithdraw` (D35: rút khẩn cấp, bắt buộc nêu lý do; cộng vào hạn mức một danh mục chi
 *   của kỳ này nên Tổng giảm đúng một lần, khoản chi ghi sau không trừ lần hai).
 */
import type { WithdrawQuote } from "@/domain/savings-pool";
import { z } from "zod";
import type { AccountType } from "./enums";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import { parseRatePercentInput, type Compounding, type RatePpm } from "@/domain/savings";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  moneyWriteBase,
  nonZeroYenSchema,
  optionalTextSchema,
  positiveYenSchema,
} from "./primitives";

export const SAVINGS_BOOK_COMPOUNDINGS = ["monthly", "semiannual", "annual", "none"] as const;
export const SAVINGS_BOOK_COMPOUNDING_LABELS: Record<Compounding, string> = {
  monthly: "Nhập gốc hằng tháng",
  semiannual: "Nhập gốc 6 tháng một lần",
  annual: "Nhập gốc mỗi năm",
  none: "Lãi đơn (cộng khi rút)",
};
export const SAVINGS_BOOK_TAX_PROFILES = ["japan", "exempt"] as const;
export type SavingsBookTaxProfileKey = (typeof SAVINGS_BOOK_TAX_PROFILES)[number];
export const SAVINGS_BOOK_TAX_LABELS: Record<SavingsBookTaxProfileKey, string> = {
  japan: "Thuế Nhật 20,315 %",
  exempt: "Không chịu thuế",
};

const bookNameSchema = z
  .string()
  .trim()
  .min(1, "Đặt tên cho sổ")
  .max(40, "Tối đa 40 ký tự")
  .describe("Tên sổ, ví dụ 'Sổ 1 năm SMBC'");

/** Lãi suất năm dạng phần trăm, ví dụ "0,3" hoặc "0.300" (tối đa 3 chữ số thập phân). */
const ratePercentSchema = z
  .string()
  .trim()
  .transform((value, ctx): RatePpm => {
    const parsed = parseRatePercentInput(value);
    if (parsed.ok) return parsed.value;
    ctx.addIssue({
      code: "custom",
      message:
        parsed.error === "empty"
          ? "Nhập lãi suất năm"
          : parsed.error === "too_precise"
            ? "Tối đa 3 chữ số sau dấu phẩy"
            : parsed.error === "out_of_range"
              ? "Lãi suất phải từ 0 % đến 100 %"
              : "Lãi suất không hợp lệ",
    });
    return z.NEVER;
  })
  .describe("Lãi suất năm theo phần trăm, ví dụ '0,3' = 0,3 %/năm");

export const openSavingsBookInputSchema = moneyWriteBase.extend({
  idempotencyKey: idempotencyKeySchema,
  name: bookNameSchema,
  amount: positiveYenSchema.describe("Số tiền trích từ Tổng tiết kiệm đưa vào sổ"),
  ratePercent: ratePercentSchema,
  compounding: z.enum(SAVINGS_BOOK_COMPOUNDINGS).default("monthly"),
  taxProfile: z.enum(SAVINGS_BOOK_TAX_PROFILES).default("japan"),
  openDate: localDateSchema.describe("Ngày mở sổ (bắt đầu tính lãi)"),
  note: optionalTextSchema(200),
  /** D53: ngày đáo hạn (sổ có kỳ hạn). */
  maturityDate: localDateSchema.nullish(),
  /** D53: lãi suất khi rút trước hạn (%), ví dụ "0,02". */
  earlyRatePercent: ratePercentSchema.nullish(),
});
export type OpenSavingsBookInput = z.input<typeof openSavingsBookInputSchema>;

/** D53: nhập/sửa kỳ hạn và lãi suất rút trước hạn của một sổ đang gửi. */
export const setSavingsBookTermsInputSchema = z.object({
  id: idSchema,
  maturityDate: localDateSchema.nullable(),
  earlyRatePercent: ratePercentSchema.nullable(),
});
export type SetSavingsBookTermsInput = z.input<typeof setSavingsBookTermsInputSchema>;

export const closeSavingsBookInputSchema = moneyWriteBase.extend({
  id: idSchema,
  closeDate: localDateSchema.describe("Ngày rút sổ; giá trị sổ ngày này về Tổng tiết kiệm"),
});
export type CloseSavingsBookInput = z.input<typeof closeSavingsBookInputSchema>;

export const deleteSavingsBookInputSchema = z.object({ id: idSchema });
export type DeleteSavingsBookInput = z.input<typeof deleteSavingsBookInputSchema>;

export const adjustSavingsInputSchema = moneyWriteBase.extend({
  idempotencyKey: idempotencyKeySchema,
  amount: nonZeroYenSchema.describe("Dương = thêm vào Tiết kiệm tự do, âm = lấy ra dùng"),
  /** D44: tiền vào/ra tài khoản này (ghi giao dịch điều chỉnh số dư) để số dư luôn khớp. */
  accountId: idSchema,
  date: localDateSchema,
  note: optionalTextSchema(200),
});
export type AdjustSavingsInput = z.input<typeof adjustSavingsInputSchema>;

/**
 * D46: ghi một khoản bổ sung/lấy ra cũ (trước D44, chưa gắn tài khoản) vào một tài khoản, để số đó
 * lại được tính vào Tiết kiệm tự do. Gọi lại không ghi hai lần.
 */
export const linkSavingsAdjustmentInputSchema = moneyWriteBase.extend({
  id: idSchema,
  accountId: idSchema,
});
export type LinkSavingsAdjustmentInput = z.input<typeof linkSavingsAdjustmentInputSchema>;

/** Tiền tố lý do của movement rút khẩn cấp (để liệt kê lại ở trang Tiết kiệm). */
export const EMERGENCY_REASON_PREFIX = "Rút khẩn cấp: ";

export const emergencyWithdrawInputSchema = moneyWriteBase.extend({
  idempotencyKey: idempotencyKeySchema,
  amount: positiveYenSchema.describe("Số tiền rút khỏi Tổng tiết kiệm"),
  reason: z
    .string()
    .trim()
    .min(5, "Nói rõ lý do (ít nhất 5 ký tự)")
    .max(160, "Tối đa 160 ký tự")
    .describe("Lý do rút khẩn cấp, ví dụ 'Sửa xe máy hỏng'"),
  /** Danh mục chi nhận thêm hạn mức; bỏ trống = "Khẩn cấp" (tạo nếu chưa có). */
  categoryId: idSchema.nullish(),
});
export type EmergencyWithdrawInput = z.input<typeof emergencyWithdrawInputSchema>;

export interface EmergencyWithdrawalVM {
  id: string;
  amount: Yen;
  reason: string;
  categoryName: string;
  periodStart: LocalDate;
  createdAt: number;
}

export interface EmergencyWithdrawResult {
  withdrawal: EmergencyWithdrawalVM;
  available: Yen;
}

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

export interface SavingsBookProjectionVM {
  months: number;
  date: LocalDate;
  value: Yen;
  interest: Yen;
}

export interface SavingsBookVM {
  id: string;
  name: string;
  principal: Yen;
  ratePpm: RatePpm;
  compounding: Compounding;
  taxProfile: SavingsBookTaxProfileKey;
  openDate: LocalDate;
  closedDate: LocalDate | null;
  payout: Yen | null;
  note: string | null;
  /** Giá trị hôm nay (gốc + lãi sau thuế đã nhập); sổ đã rút: tiền đã rút. */
  valueToday: Yen;
  interestToday: Yen;
  /** Giá trị dự kiến nếu giữ thêm N tháng kể từ hôm nay (sổ đang gửi). */
  projections: SavingsBookProjectionVM[];
  /** D53: ngày đáo hạn (null = không kỳ hạn / chưa nhập). */
  maturityDate: LocalDate | null;
  /** D53: lãi suất rút trước hạn (ppm). */
  earlyRatePpm: RatePpm | null;
  /** D53: nếu rút hôm nay (sổ đang gửi): nhận bao nhiêu, mất bao nhiêu lãi. */
  withdrawToday: WithdrawQuote | null;
}

export interface SavingsAdjustmentVM {
  id: string;
  date: LocalDate;
  amount: Yen;
  note: string | null;
  /**
   * D46: đã có giao dịch điều chỉnh số dư tương ứng trong một tài khoản. Khoản ghi trước D44 thì
   * false: không còn cộng vào Tiết kiệm tự do cho tới khi được ghi vào một tài khoản.
   */
  linked: boolean;
}

export interface SavingsPoolCurrentPeriodVM {
  start: LocalDate;
  endExclusive: LocalDate;
  /** Thu nhập đã ghi trong kỳ (tham khảo cho trợ lý). */
  income: Yen;
  /** Σ hạn mức (sau điều chỉnh) các danh mục chi. */
  limits: Yen;
  /** Σ đã chi ĐẾN HÔM NAY của các danh mục có dòng hạn mức (D46). */
  spent: Yen;
  /** D46: chi đã ghi cho ngày sau hôm nay trong kỳ (tiền chưa rời tài khoản, vẫn tính là đã dành). */
  scheduledSpent: Yen;
  /** D40: phần kỳ này ứng từ kỳ sau (không tính vào số còn lại). */
  advancedFromNext: Yen;
  /** D44/D46: số còn lại = hạn mức − đã chi đến hôm nay − phần ứng kỳ sau (âm khi chi lố). */
  remaining: Yen;
  /** Danh mục đang âm (chi lố) và tổng phần âm, để giải thích. */
  overspent: Yen;
}

export interface SavingsPoolAccountVM {
  id: string;
  name: string;
  type: AccountType;
  balance: Yen;
}

export interface SavingsPoolVM {
  today: LocalDate;
  /**
   * D44: Tiết kiệm tự do = tổng số dư tài khoản − ngân sách kỳ này còn lại − quỹ mục tiêu.
   * Dùng được để rút khẩn cấp, cho vay.
   */
  available: Yen;
  /**
   * D53: quỹ khẩn cấp luôn = 20 % Tiết kiệm tự do; phần còn lại dùng tự do. Lấy quá phần dùng tự do
   * phải ghi lý do (nhật ký `log`).
   */
  emergency: {
    pct: number;
    reserve: Yen;
    spendable: Yen;
    log: {
      date: LocalDate;
      what: string;
      amount: number;
      intoReserve: number;
      reason: string;
      at: number;
    }[];
  };
  /** Tự do + quỹ mục tiêu + giá trị hôm nay của các sổ đang gửi. */
  totalWithBooks: Yen;
  /** Đã có kỳ ngân sách (thật hoặc dự kiến theo hạn mức mặc định). */
  hasBudget: boolean;
  breakdown: {
    /** Tổng số dư như trang Tài khoản (gồm dư nợ thẻ, không gồm vay/nợ). */
    accountsTotal: Yen;
    accounts: SavingsPoolAccountVM[];
    currentPeriod: SavingsPoolCurrentPeriodVM | null;
    /** D39: đang giữ trong quỹ mục tiêu (trừ khỏi Tiết kiệm tự do). */
    goalsHeld: Yen;
    /** Sổ gửi: khoản riêng, không tính vào Tiết kiệm tự do. */
    openBooksValue: Yen;
    /** Tham khảo: tiền đang cho vay (đã ra khỏi tài khoản nên không trừ thêm). */
    lentOut: Yen;
  };
  books: SavingsBookVM[];
  closedBooks: SavingsBookVM[];
  adjustments: SavingsAdjustmentVM[];
  /** Rút khẩn cấp gần đây (chưa bị đảo). */
  emergencies: EmergencyWithdrawalVM[];
  /** Danh mục chi đang dùng (chọn nơi nhận tiền rút khẩn cấp). */
  expenseCategories: { id: string; name: string }[];
}

export interface SavingsBookResult {
  book: SavingsBookVM;
  available: Yen;
}

export interface SavingsAdjustmentResult {
  adjustment: SavingsAdjustmentVM;
  available: Yen;
}

// ---------------------------------------------------------------------------
// D39: đổi hạn mức danh mục ⇄ Tiết kiệm tự do
// ---------------------------------------------------------------------------

export const previewSavingsEffectInputSchema = z.object({
  periodStart: localDateSchema,
  categoryId: idSchema,
  /** Hạn mức (sau điều chỉnh) tăng thêm bao nhiêu; âm = giảm. */
  delta: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000),
  /** D40: tiền thêm lấy từ đâu (mặc định Tiết kiệm tự do; `next_period` = ứng kỳ sau). */
  source: z.enum(["savings", "next_period"]).default("savings"),
});
export type PreviewSavingsEffectInput = z.input<typeof previewSavingsEffectInputSchema>;

export interface SavingsEffectVM {
  /** Kỳ đang chọn là kỳ hiện tại (chỉ kỳ hiện tại mới đổi Tiết kiệm tự do ngay). */
  affects: boolean;
  before: Yen;
  after: Yen;
}

/** D55: tái tục sổ đã đáo hạn (rút đúng ngày đáo hạn, mở sổ mới cùng kỳ hạn). */
export const renewSavingsBookInputSchema = z.object({
  ...moneyWriteBase.shape,
  id: idSchema,
  idempotencyKey: idempotencyKeySchema,
});
export type RenewSavingsBookInput = z.input<typeof renewSavingsBookInputSchema>;
