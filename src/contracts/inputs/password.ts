import { z } from "zod";

/** D8a: mật khẩu đăng nhập phụ. Dài tối thiểu 12 ký tự để dò mật khẩu qua mạng không khả thi. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Mật khẩu cần ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`)
  .max(PASSWORD_MAX_LENGTH, `Mật khẩu tối đa ${PASSWORD_MAX_LENGTH} ký tự.`);

/**
 * Đặt mật khẩu lần đầu (chưa có `currentPassword`) hoặc đổi mật khẩu (bắt buộc `currentPassword`;
 * action kiểm điều này theo trạng thái thật trong DB, không tin client).
 */
export const setPasswordInputSchema = z
  .object({
    currentPassword: z.string().max(PASSWORD_MAX_LENGTH).optional(),
    newPassword: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Hai lần nhập mật khẩu chưa khớp.",
  });

export type SetPasswordInput = z.input<typeof setPasswordInputSchema>;

export interface SetPasswordResult {
  hasPassword: true;
  /** `true` khi là đổi mật khẩu (các phiên đăng nhập khác đã bị thu hồi). */
  changed: boolean;
}

export interface PasswordStatusVM {
  email: string;
  hasPassword: boolean;
}
