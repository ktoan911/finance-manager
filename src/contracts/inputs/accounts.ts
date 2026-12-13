import { z } from "zod";
import { ZERO_YEN } from "@/domain/money";
import {
  moneyWriteBase,
  accountTypeSchema,
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  nameSchema,
  yenSchema,
} from "../primitives";

export const createAccountInputSchema = z.object({
  ...moneyWriteBase.shape,
  /** FND-3/D5: gửi lại cùng khóa → trả tài khoản gốc, không tạo trùng (tránh nhân đôi số dư đầu). */
  idempotencyKey: idempotencyKeySchema,
  name: nameSchema,
  type: accountTypeSchema,
  /** Số dư tại `openingDate` (thẻ tín dụng: âm = dư nợ). */
  openingBalance: yenSchema.default(ZERO_YEN),
  openingDate: localDateSchema,
  /** Bỏ trống = mặc định theo loại (`defaultIncludeInCashflow`, D5). */
  includeInCashflow: z.boolean().optional(),
});
export type CreateAccountInput = z.input<typeof createAccountInputSchema>;
export type CreateAccountData = z.output<typeof createAccountInputSchema>;

/** Không đổi được `type` (đã có lịch sử thì tạo tài khoản mới). */
export const updateAccountInputSchema = z.object({
  ...moneyWriteBase.shape,
  id: idSchema,
  name: nameSchema.optional(),
  openingBalance: yenSchema.optional(),
  openingDate: localDateSchema.optional(),
  includeInCashflow: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
});
export type UpdateAccountInput = z.input<typeof updateAccountInputSchema>;
export type UpdateAccountData = z.output<typeof updateAccountInputSchema>;

/** Lưu trữ (`archived: true`) hoặc khôi phục (`false`). Tài khoản có lịch sử không bị xóa (D5). */
export const archiveAccountInputSchema = z.object({
  id: idSchema,
  archived: z.boolean().default(true),
});
export type ArchiveAccountInput = z.input<typeof archiveAccountInputSchema>;
export type ArchiveAccountData = z.output<typeof archiveAccountInputSchema>;
