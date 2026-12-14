import { describe, expect, it } from "vitest";
import {
  FORBIDDEN_MESSAGE,
  GENERIC_ERROR_MESSAGE,
  PASSWORD_LENGTH_MESSAGE,
  SIGN_UP_EXISTS_MESSAGE,
  SIGN_UP_NOT_OWNER_MESSAGE,
  TOO_MANY_ATTEMPTS_MESSAGE,
  WRONG_CREDENTIALS_MESSAGE,
  passwordLoginErrorMessage,
  signUpErrorMessage,
} from "@/app/(auth)/login/login-messages";

describe("D8a: thông báo đăng nhập bằng mật khẩu", () => {
  it("không phân biệt sai email với sai mật khẩu", () => {
    expect(passwordLoginErrorMessage({ status: 401, code: "INVALID_EMAIL_OR_PASSWORD" })).toBe(
      WRONG_CREDENTIALS_MESSAGE,
    );
    expect(passwordLoginErrorMessage({ status: 400 })).toBe(WRONG_CREDENTIALS_MESSAGE);
  });
  it("quá nhiều lần thử, bị chặn và lỗi lạ", () => {
    expect(passwordLoginErrorMessage({ status: 429 })).toBe(TOO_MANY_ATTEMPTS_MESSAGE);
    expect(passwordLoginErrorMessage({ status: 403, code: "forbidden" })).toBe(FORBIDDEN_MESSAGE);
    expect(passwordLoginErrorMessage({ status: 500 })).toBe(GENERIC_ERROR_MESSAGE);
  });
});

describe("D8a: thông báo đăng ký", () => {
  it("ánh xạ mã lỗi Better Auth", () => {
    expect(signUpErrorMessage({ status: 422, code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" })).toBe(
      SIGN_UP_EXISTS_MESSAGE,
    );
    expect(signUpErrorMessage({ status: 403, code: "forbidden" })).toBe(SIGN_UP_NOT_OWNER_MESSAGE);
    expect(signUpErrorMessage({ status: 400, code: "PASSWORD_TOO_SHORT" })).toBe(
      PASSWORD_LENGTH_MESSAGE,
    );
    expect(signUpErrorMessage({ status: 429 })).toBe(TOO_MANY_ATTEMPTS_MESSAGE);
    expect(signUpErrorMessage({ status: 500 })).toBe(GENERIC_ERROR_MESSAGE);
  });
});
