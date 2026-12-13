import { z } from "zod";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  noteSchema,
  plannedDirectionSchema,
  positiveYenSchema,
} from "../primitives";

const labelSchema = z.string().trim().min(1, "Nhập tên khoản").max(80, "Tối đa 80 ký tự");

/** Khoản kế hoạch tiền vào/ra nhập tay (D7). */
export const createPlannedItemInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    idempotencyKey: idempotencyKeySchema,
    date: localDateSchema,
    direction: plannedDirectionSchema,
    amount: positiveYenSchema,
    accountId: idSchema,
    categoryId: idSchema.nullish(),
    label: labelSchema,
    note: noteSchema,
    /** Chỉ khoản thu: đã xác nhận sẽ về → được cộng vào "Còn tiêu được". */
    confirmed: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (v.direction === "out" && v.confirmed) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmed"],
        message: "Chỉ khoản thu mới cần xác nhận",
      });
    }
  });
export type CreatePlannedItemInput = z.input<typeof createPlannedItemInputSchema>;
export type CreatePlannedItemData = z.output<typeof createPlannedItemInputSchema>;

/**
 * Chỉ sửa được khoản đang `planned`. Backend gộp bản ghi hiện tại với patch rồi kiểm lại; đổi sang
 * `out` thì `confirmed` tự về `false` (FND-4).
 */
export const updatePlannedItemInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    id: idSchema,
    expectedUpdatedAt: z.number().int().nonnegative().optional(),
    date: localDateSchema.optional(),
    direction: plannedDirectionSchema.optional(),
    amount: positiveYenSchema.optional(),
    accountId: idSchema.optional(),
    categoryId: idSchema.nullish(),
    label: labelSchema.optional(),
    note: noteSchema,
    confirmed: z.boolean().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.direction === "out" && v.confirmed === true) {
      ctx.addIssue({
        code: "custom",
        path: ["confirmed"],
        message: "Chỉ khoản thu mới cần xác nhận",
      });
    }
  });
export type UpdatePlannedItemInput = z.input<typeof updatePlannedItemInputSchema>;
export type UpdatePlannedItemData = z.output<typeof updatePlannedItemInputSchema>;

/** Hủy (status → cancelled): không còn vào dự báo. */
export const cancelPlannedItemInputSchema = z.object({ id: idSchema });
export type CancelPlannedItemInput = z.input<typeof cancelPlannedItemInputSchema>;
export type CancelPlannedItemData = z.output<typeof cancelPlannedItemInputSchema>;

/**
 * Khớp kế hoạch với giao dịch thật (status → matched), loại phần dự kiến khỏi dự báo (D7).
 * D20: số thực tế < số dự kiến thì bắt buộc `remainder`:
 * - `keep`: "Còn lại {chênh} vẫn dự kiến" — tạo khoản kế hoạch còn lại (liên kết với kế hoạch gốc
 *   qua khóa `remainder:<id gốc>`) ở `remainderDate` hoặc ngày gốc, cùng transaction, idempotent.
 * - `close`: "Đã xong, bỏ phần còn lại" — kế hoạch đóng.
 * Thiếu `remainder` khi lệch → VALIDATION. Số thực tế ≥ dự kiến: khớp đủ, bỏ qua `remainder`.
 */
export const matchPlannedItemInputSchema = z.object({
  ...moneyWriteBase.shape,
  plannedItemId: idSchema,
  transactionId: idSchema,
  remainder: z.enum(["keep", "close"]).optional(),
  remainderDate: localDateSchema.optional(),
});
export type MatchPlannedItemInput = z.input<typeof matchPlannedItemInputSchema>;
export type MatchPlannedItemData = z.output<typeof matchPlannedItemInputSchema>;

/** Bỏ khớp (status → planned). */
export const unmatchPlannedItemInputSchema = z.object({ plannedItemId: idSchema });
export type UnmatchPlannedItemInput = z.input<typeof unmatchPlannedItemInputSchema>;
export type UnmatchPlannedItemData = z.output<typeof unmatchPlannedItemInputSchema>;
