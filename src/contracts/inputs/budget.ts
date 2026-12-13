import { z } from "zod";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  nonNegativeYenSchema,
  nonZeroYenSchema,
  positiveYenSchema,
  reasonSchema,
} from "../primitives";

/**
 * Kỳ ngân sách được định danh bằng `periodStart` (UNIQUE, D4). Nếu kỳ chưa có bản ghi,
 * backend tạo theo lịch lương hiện hành rồi mới ghi.
 * `categoryId: null` = quỹ "Chưa phân bổ" của kỳ (D6).
 */
const budgetCategoryIdSchema = idSchema.nullable();

/** Đặt hạn mức cơ bản (upsert theo (kỳ, danh mục)). Kỳ đã chốt → `PERIOD_CLOSED`. */
export const setBaseAllocationsInputSchema = z
  .object({
    periodStart: localDateSchema,
    items: z
      .array(z.object({ categoryId: idSchema, amount: nonNegativeYenSchema }))
      .min(1)
      .max(100),
  })
  .superRefine((v, ctx) => {
    const ids = v.items.map((i) => i.categoryId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: "custom",
        path: ["items"],
        message: "Mỗi danh mục chỉ xuất hiện một lần",
      });
    }
  });
export type SetBaseAllocationsInput = z.input<typeof setBaseAllocationsInputSchema>;
export type SetBaseAllocationsData = z.output<typeof setBaseAllocationsInputSchema>;

/**
 * `dryRun: true` → không ghi; trả về cùng dạng kết quả (movement = null) kèm `effects` và
 * cảnh báo, để UI xác nhận trước khi gửi thật (D6: "UI phải xác nhận lại").
 */
const dryRunSchema = z.boolean().default(false);

/** Chuyển ngân sách giữa hai danh mục trong cùng kỳ. Chỉ đổi phân bổ, không chạm giao dịch (D6). */
export const transferBudgetInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    periodStart: localDateSchema,
    fromCategoryId: budgetCategoryIdSchema,
    toCategoryId: budgetCategoryIdSchema,
    amount: positiveYenSchema,
    reason: reasonSchema,
    dryRun: dryRunSchema,
  })
  .superRefine((v, ctx) => {
    if (v.fromCategoryId === v.toCategoryId) {
      ctx.addIssue({
        code: "custom",
        path: ["toCategoryId"],
        message: "Chọn danh mục đích khác nguồn",
      });
    }
  });
export type TransferBudgetInput = z.input<typeof transferBudgetInputSchema>;
export type TransferBudgetData = z.output<typeof transferBudgetInputSchema>;

/**
 * Ứng từ kỳ tương lai (D6): kỳ hưởng (`to*`) nhận, kỳ nguồn (`from*`, sau kỳ hưởng) bị trừ đúng
 * một lần. Kỳ nguồn chưa có bản ghi thì được tạo. Làm kỳ nguồn âm → vẫn ghi, kèm cảnh báo
 * `SOURCE_PERIOD_NEGATIVE`.
 */
export const advanceBudgetInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    toPeriodStart: localDateSchema,
    toCategoryId: budgetCategoryIdSchema,
    fromPeriodStart: localDateSchema,
    fromCategoryId: budgetCategoryIdSchema,
    amount: positiveYenSchema,
    reason: reasonSchema,
    dryRun: dryRunSchema,
  })
  .superRefine((v, ctx) => {
    if (v.fromPeriodStart <= v.toPeriodStart) {
      ctx.addIssue({
        code: "custom",
        path: ["fromPeriodStart"],
        message: "Chỉ ứng được từ một kỳ sau kỳ đang dùng",
      });
    }
  });
export type AdvanceBudgetInput = z.input<typeof advanceBudgetInputSchema>;
export type AdvanceBudgetData = z.output<typeof advanceBudgetInputSchema>;

/** Điều chỉnh / ngoại lệ một phía: `delta > 0` tăng hạn mức, `< 0` giảm. Cần lý do. */
export const adjustBudgetInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  periodStart: localDateSchema,
  categoryId: budgetCategoryIdSchema,
  delta: nonZeroYenSchema,
  reason: z.string().trim().min(1, "Nhập lý do").max(200, "Tối đa 200 ký tự"),
  /** Giải quyết luôn các cờ xem lại này (kỳ đã chốt). */
  resolvesReviewFlagIds: z.array(idSchema).max(50).optional(),
});
export type AdjustBudgetInput = z.input<typeof adjustBudgetInputSchema>;
export type AdjustBudgetData = z.output<typeof adjustBudgetInputSchema>;

/** Đảo một movement (tạo `reversal`); mỗi movement chỉ đảo được một lần (D6). */
export const reverseMovementInputSchema = z.object({
  idempotencyKey: idempotencyKeySchema,
  movementId: idSchema,
  reason: reasonSchema,
});
export type ReverseMovementInput = z.input<typeof reverseMovementInputSchema>;
export type ReverseMovementData = z.output<typeof reverseMovementInputSchema>;

/**
 * Chốt kỳ: lưu snapshot, tạo rollover theo chính sách từng danh mục (chỉ `remaining > 0`).
 * Chốt lại kỳ đã chốt → `ok` với `replayed: true`, không sinh bản ghi trùng (D6).
 */
export const closePeriodInputSchema = z.object({
  periodStart: localDateSchema,
  dryRun: dryRunSchema,
});
export type ClosePeriodInput = z.input<typeof closePeriodInputSchema>;
export type ClosePeriodData = z.output<typeof closePeriodInputSchema>;

/** Đánh dấu đã xử lý một cờ xem lại. */
export const resolveReviewFlagInputSchema = z.object({
  flagId: idSchema,
  note: z.string().trim().max(500).optional(),
});
export type ResolveReviewFlagInput = z.input<typeof resolveReviewFlagInputSchema>;
export type ResolveReviewFlagData = z.output<typeof resolveReviewFlagInputSchema>;
