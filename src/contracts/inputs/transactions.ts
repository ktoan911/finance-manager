import { z } from "zod";
import {
  moneyWriteBase,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  merchantSchema,
  noteSchema,
  nonZeroYenSchema,
  positiveYenSchema,
} from "../primitives";

/** Dòng tách theo danh mục. Tổng các dòng phải bằng `amount` của giao dịch (D5). */
export const transactionSplitInputSchema = z.object({
  categoryId: idSchema,
  amount: positiveYenSchema,
  note: noteSchema,
});
export type TransactionSplitInput = z.input<typeof transactionSplitInputSchema>;

/**
 * Dòng tách khi SỬA (D16.2): có `id` = cập nhật dòng hiện có tại chỗ (giữ chia tiền/hoàn tiền gắn với dòng),
 * không có `id` = dòng mới; dòng hiện có không còn trong danh sách bị xóa.
 */
export const updateTransactionSplitInputSchema = transactionSplitInputSchema.extend({
  id: idSchema.optional(),
});
export type UpdateTransactionSplitInput = z.input<typeof updateTransactionSplitInputSchema>;

/** Phiên bản đã đọc (`updatedAt`) để phát hiện sửa đồng thời; lệch → `CONFLICT`. */
const expectedUpdatedAtSchema = z.number().int().nonnegative().optional();

const splitsSchema = z.array(transactionSplitInputSchema).min(1, "Cần ít nhất một dòng").max(20);

function refineSplitTotal(
  v: { amount: number; splits: { amount: number }[] },
  ctx: z.RefinementCtx,
): void {
  const total = v.splits.reduce((sum, s) => sum + s.amount, 0);
  if (total !== v.amount) {
    ctx.addIssue({
      code: "custom",
      path: ["splits"],
      message: "Tổng các dòng tách phải bằng số tiền giao dịch",
    });
  }
}

const categorizedFields = {
  ...moneyWriteBase.shape,
  date: localDateSchema,
  accountId: idSchema,
  amount: positiveYenSchema,
  splits: splitsSchema,
  merchant: merchantSchema,
  note: noteSchema,
};

const adjustmentFields = {
  ...moneyWriteBase.shape,
  type: z.literal("adjustment"),
  date: localDateSchema,
  accountId: idSchema,
  /** Có dấu: dương tăng số dư, âm giảm số dư. Không tính vào chi tiêu (D5). */
  amount: nonZeroYenSchema,
  note: noteSchema,
};

// ---------------------------------------------------------------------------
// Tạo
// ---------------------------------------------------------------------------

type CategorizedType = "income" | "expense" | "refund";

const createCategorized = <T extends CategorizedType>(type: T) =>
  z
    .object({
      type: z.literal(type),
      idempotencyKey: idempotencyKeySchema,
      ...categorizedFields,
      /** Khớp luôn với khoản kế hoạch này (D7). */
      plannedItemId: idSchema.optional(),
    })
    .superRefine(refineSplitTotal);
const createAdjustment = z.object({ idempotencyKey: idempotencyKeySchema, ...adjustmentFields });

/**
 * Tạo thu / chi / hoàn / điều chỉnh. Chuyển nội bộ dùng `createTransferInputSchema`.
 * Gửi lại cùng `idempotencyKey` → trả kết quả gốc (`replayed: true`).
 */
export const createTransactionInputSchema = z.discriminatedUnion("type", [
  createCategorized("income"),
  createCategorized("expense"),
  createCategorized("refund"),
  createAdjustment,
]);
export type CreateTransactionInput = z.input<typeof createTransactionInputSchema>;
export type CreateTransactionData = z.output<typeof createTransactionInputSchema>;

/** Phí chuyển: một `expense` riêng, liên kết giao dịch chuyển, ghi cùng transaction DB (D5). */
export const transferFeeInputSchema = z.object({
  amount: positiveYenSchema,
  categoryId: idSchema,
  /** Tài khoản chịu phí; bỏ trống = tài khoản nguồn. */
  accountId: idSchema.optional(),
});
export type TransferFeeInput = z.input<typeof transferFeeInputSchema>;

const transferFields = {
  ...moneyWriteBase.shape,
  date: localDateSchema,
  fromAccountId: idSchema,
  toAccountId: idSchema,
  amount: positiveYenSchema,
  /** `null`/bỏ trống = không có phí. */
  fee: transferFeeInputSchema.nullish(),
  note: noteSchema,
};

const refineDistinctAccounts = (
  v: { fromAccountId: string; toAccountId: string },
  ctx: z.RefinementCtx,
) => {
  if (v.fromAccountId === v.toAccountId) {
    ctx.addIssue({
      code: "custom",
      path: ["toAccountId"],
      message: "Chọn tài khoản đích khác tài khoản nguồn",
    });
  }
};

/** Chuyển nội bộ (nạp PASMO, trả thẻ, rút tiền mặt…), có phí tùy chọn. Ghi nguyên tử (D5). */
export const createTransferInputSchema = z
  .object({
    idempotencyKey: idempotencyKeySchema,
    ...transferFields,
    plannedItemId: idSchema.optional(),
  })
  .superRefine(refineDistinctAccounts);
export type CreateTransferInput = z.input<typeof createTransferInputSchema>;
export type CreateTransferData = z.output<typeof createTransferInputSchema>;

// ---------------------------------------------------------------------------
// Sửa / xóa
// ---------------------------------------------------------------------------

const updateCategorized = <T extends CategorizedType>(type: T) =>
  z
    .object({
      id: idSchema,
      type: z.literal(type),
      expectedUpdatedAt: expectedUpdatedAtSchema,
      ...categorizedFields,
      splits: z.array(updateTransactionSplitInputSchema).min(1, "Cần ít nhất một dòng").max(20),
      /**
       * D16.2: dòng bị bỏ (hoặc đổi sang loại không chia tiền được) đang có chia tiền / liên kết hoàn tiền thì
       * trả `CONFLICT` kèm danh sách; chỉ gỡ khi `true`.
       */
      confirmDetach: z.boolean().optional(),
    })
    .superRefine(refineSplitTotal);
const updateAdjustment = z.object({
  id: idSchema,
  expectedUpdatedAt: expectedUpdatedAtSchema,
  ...adjustmentFields,
});

/**
 * Sửa toàn bộ (thay cả danh sách dòng tách). Đổi qua lại giữa income/expense/refund được;
 * đổi sang/khỏi adjustment hay transfer thì xóa rồi tạo mới.
 * Nếu giao dịch thuộc kỳ đã chốt → tạo cờ xem lại + cảnh báo `CLOSED_PERIOD_FLAGGED` (D6).
 */
export const updateTransactionInputSchema = z.discriminatedUnion("type", [
  updateCategorized("income"),
  updateCategorized("expense"),
  updateCategorized("refund"),
  updateAdjustment,
]);
export type UpdateTransactionInput = z.input<typeof updateTransactionInputSchema>;
export type UpdateTransactionData = z.output<typeof updateTransactionInputSchema>;

/** Sửa chuyển nội bộ; `fee: null` = bỏ phí, bỏ trống `fee` = giữ phí hiện tại. */
export const updateTransferInputSchema = z
  .object({ id: idSchema, expectedUpdatedAt: expectedUpdatedAtSchema, ...transferFields })
  .superRefine(refineDistinctAccounts);
export type UpdateTransferInput = z.input<typeof updateTransferInputSchema>;
export type UpdateTransferData = z.output<typeof updateTransferInputSchema>;

/** Xóa mềm (`deleted_at`). Xóa giao dịch chuyển thì xóa luôn phí đi kèm. */
export const deleteTransactionInputSchema = z.object({ id: idSchema });
export type DeleteTransactionInput = z.input<typeof deleteTransactionInputSchema>;
export type DeleteTransactionData = z.output<typeof deleteTransactionInputSchema>;
