/**
 * D33: Tổng tiết kiệm và sổ gửi ngân hàng (trang Tiết kiệm → Tổng & sổ gửi).
 *
 * - Tổng tiết kiệm tính khi đọc (D19): phần thu nhập không dành để tiêu của mọi kỳ, cộng dồn qua
 *   các kỳ, cộng điều chỉnh tay, trừ tiền đang gửi sổ và tiền đang cho vay. Công thức ở
 *   `src/domain/savings-pool`.
 * - Sổ gửi chỉ "trích trong app": mở sổ trừ Tổng tiết kiệm, không ghi giao dịch, không đổi số dư
 *   tài khoản. Lãi nhập gốc nên giá trị sổ tăng theo thời gian; rút sổ trả giá trị lúc rút về Tổng.
 * - Cho vay (D27) chỉ được tối đa số Tổng tiết kiệm đang có.
 *
 * Query: `getSavingsPool(): Promise<SavingsPoolVM>` (`src/server/queries/savings-pool.ts`).
 * Action (`src/server/actions/savings-pool.ts`, `Result<T>`, `moneyEpoch`, idempotent):
 *   `openSavingsBook`, `closeSavingsBook`, `deleteSavingsBook`, `adjustSavings`.
 */
import { z } from "zod";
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
});
export type OpenSavingsBookInput = z.input<typeof openSavingsBookInputSchema>;

export const closeSavingsBookInputSchema = moneyWriteBase.extend({
  id: idSchema,
  closeDate: localDateSchema.describe("Ngày rút sổ; giá trị sổ ngày này về Tổng tiết kiệm"),
});
export type CloseSavingsBookInput = z.input<typeof closeSavingsBookInputSchema>;

export const deleteSavingsBookInputSchema = z.object({ id: idSchema });
export type DeleteSavingsBookInput = z.input<typeof deleteSavingsBookInputSchema>;

export const adjustSavingsInputSchema = moneyWriteBase.extend({
  idempotencyKey: idempotencyKeySchema,
  amount: nonZeroYenSchema.describe("Dương = thêm vào Tổng tiết kiệm, âm = lấy ra dùng"),
  date: localDateSchema,
  note: optionalTextSchema(200),
});
export type AdjustSavingsInput = z.input<typeof adjustSavingsInputSchema>;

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
}

export interface SavingsAdjustmentVM {
  id: string;
  date: LocalDate;
  amount: Yen;
  note: string | null;
}

export interface SavingsPoolCurrentPeriodVM {
  start: LocalDate;
  endExclusive: LocalDate;
  income: Yen;
  /** Số đã dành để tiêu: Σ max(hạn mức, đã chi) + chi ngoài hạn mức. */
  committed: Yen;
  spent: Yen;
  contribution: Yen;
}

export interface SavingsPoolVM {
  today: LocalDate;
  /** Tổng tiết kiệm đang có (dùng được để mở sổ, cho vay). */
  available: Yen;
  /** Tổng tài sản tiết kiệm = đang có + giá trị hôm nay của các sổ đang gửi. */
  totalWithBooks: Yen;
  /** Chưa có kỳ ngân sách nào: Tổng chỉ gồm điều chỉnh tay. */
  hasBudget: boolean;
  breakdown: {
    fromPastPeriods: Yen;
    currentPeriod: SavingsPoolCurrentPeriodVM | null;
    adjustments: Yen;
    openBooksPrincipal: Yen;
    openBooksValue: Yen;
    closedBooksGain: Yen;
    lentOut: Yen;
  };
  books: SavingsBookVM[];
  closedBooks: SavingsBookVM[];
  adjustments: SavingsAdjustmentVM[];
}

export interface SavingsBookResult {
  book: SavingsBookVM;
  available: Yen;
}

export interface SavingsAdjustmentResult {
  adjustment: SavingsAdjustmentVM;
  available: Yen;
}
