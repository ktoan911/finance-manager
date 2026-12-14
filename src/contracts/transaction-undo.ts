import { z } from "zod";
import { idSchema } from "./primitives";

/**
 * D30 · Hoàn tác xóa giao dịch (UX #28). Xóa giao dịch vốn là xóa mềm (`deleted_at`), nên hoàn tác
 * = bỏ dấu xóa của ĐÚNG lần xóa đó (cùng `deletedAt`, kèm phí đi cùng), trong một khoảng ngắn.
 */
export const UNDO_DELETE_WINDOW_MS = 10 * 60_000;

export const restoreDeletedTransactionInputSchema = z
  .object({
    id: idSchema,
    /** `deletedAt` mà `deleteTransaction` trả về: chỉ hoàn tác đúng lần xóa này. */
    deletedAt: z.number().int().positive(),
  })
  .strict();
export type RestoreDeletedTransactionInput = z.input<typeof restoreDeletedTransactionInputSchema>;

export interface RestoreDeletedTransactionResult {
  id: string;
  /** Phí chuyển được khôi phục cùng. */
  alsoRestoredIds: string[];
}
