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

export const WRONG_CREDENTIALS_MESSAGE = "Email hoặc mật khẩu chưa đúng.";
export const TOO_MANY_ATTEMPTS_MESSAGE = "Thử sai quá nhiều lần. Đợi một phút rồi thử lại.";

/**
 * D8a: lỗi đăng nhập bằng mật khẩu từ Better Auth (`status`, `code`). Không phân biệt "sai email"
 * với "sai mật khẩu" hay "chưa đặt mật khẩu" để không lộ email nào có tài khoản.
 */
export function passwordLoginErrorMessage(error: {
  status?: number | undefined;
  code?: string | undefined;
}): string {
  if (error.status === 429) return TOO_MANY_ATTEMPTS_MESSAGE;
  const code = error.code?.toLowerCase();
  if (code && FORBIDDEN_CODES.has(code)) return FORBIDDEN_MESSAGE;
  if (error.status === 401 || error.status === 400) return WRONG_CREDENTIALS_MESSAGE;
  if (error.status === 403) return FORBIDDEN_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
}

export const SIGN_UP_NOT_OWNER_MESSAGE = "Chỉ email của chủ sở hữu Sổ Tiền mới đăng ký được.";
export const SIGN_UP_EXISTS_MESSAGE =
  "Email này đã có tài khoản. Hãy đăng nhập, hoặc đăng nhập Google rồi đặt mật khẩu trong Cài đặt.";
export const PASSWORD_LENGTH_MESSAGE = "Mật khẩu chưa đạt độ dài yêu cầu.";

/** D8a: lỗi đăng ký bằng mật khẩu từ Better Auth (`status`, `code`). */
export function signUpErrorMessage(error: {
  status?: number | undefined;
  code?: string | undefined;
}): string {
  if (error.status === 429) return TOO_MANY_ATTEMPTS_MESSAGE;
  const code = error.code?.toUpperCase();
  if (code === "USER_ALREADY_EXISTS" || code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
    return SIGN_UP_EXISTS_MESSAGE;
  }
  if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") return PASSWORD_LENGTH_MESSAGE;
  if (error.status === 403 || code === "FORBIDDEN" || code === "FAILED_TO_CREATE_USER") {
    return SIGN_UP_NOT_OWNER_MESSAGE;
  }
  return GENERIC_ERROR_MESSAGE;
}

export function loginErrorMessage(code: string | string[] | undefined): string | null {
  const value = Array.isArray(code) ? code[0] : code;
  if (!value) return null;
  const key = value.toLowerCase();
  if (FORBIDDEN_CODES.has(key)) return FORBIDDEN_MESSAGE;
  if (CANCELLED_CODES.has(key)) return CANCELLED_MESSAGE;
  return GENERIC_ERROR_MESSAGE;
}
