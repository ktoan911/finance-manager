/** Ánh xạ mã lỗi từ query `?error=` sang thông báo tiếng Việt (thuần, test được). */
export const FORBIDDEN_MESSAGE = "Tài khoản này không có quyền truy cập Sổ Tiền.";
export const GENERIC_ERROR_MESSAGE = "Chưa đăng nhập được. Thử lại nhé.";
export const CANCELLED_MESSAGE = "Bạn đã hủy đăng nhập.";

const FORBIDDEN_CODES = new Set([
  "forbidden",
  "unable_to_create_user", // hook tạo user chặn người lạ
  "unable_to_create_session", // hook tạo session chặn
  "email_not_verified",
]);
const CANCELLED_CODES = new Set(["access_denied"]);

export function loginErrorMessage(code: string | string[] | undefined): string | null {
  const value = Array.isArray(code) ? code[0] : code;
  if (!value) return null;
  const key = value.toLowerCase();
  if (FORBIDDEN_CODES.has(key)) return FORBIDDEN_MESSAGE;
  if (CANCELLED_CODES.has(key)) return CANCELLED_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
}
