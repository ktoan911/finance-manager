import { z } from "zod";

/**
 * D32: đặt lại sổ về như lúc mới cài. Người dùng phải gõ đúng cụm này (không phân biệt hoa thường,
 * có hay không dấu, khoảng trắng thừa) để tránh bấm nhầm.
 */
export const RESET_CONFIRM_PHRASE = "XÓA HẾT";

/** "Xóa hết", "XOÁ HẾT", "xoa  het" → "XOA HET". */
export function normalizeConfirmPhrase(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/gi, "D")
    .replace(/\s+/g, " ")
    .trim()
    .toUpperCase();
}

export function isResetConfirmed(value: string): boolean {
  return normalizeConfirmPhrase(value) === normalizeConfirmPhrase(RESET_CONFIRM_PHRASE);
}

export const resetAllDataInputSchema = z.object({
  confirm: z
    .string()
    .max(50)
    .refine(isResetConfirmed, { message: `Gõ đúng "${RESET_CONFIRM_PHRASE}" để xác nhận` }),
});
export type ResetAllDataInput = z.input<typeof resetAllDataInputSchema>;

export interface ResetAllDataResult {
  /** Trang mở sau khi đặt lại (màn thiết lập ban đầu). */
  redirectTo: "/chao-mung";
}
