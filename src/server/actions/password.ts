"use server";

import { headers } from "next/headers";
import { APIError } from "better-auth/api";
import {
  err,
  ok,
  setPasswordInputSchema,
  type Result,
  type SetPasswordInput,
  type SetPasswordResult,
} from "@/contracts";
import { getDb } from "@/db/client";
import { parseInput, toErr } from "@/server/action-utils";
import { getAuth } from "@/server/auth/auth";
import { hasCredentialPassword } from "@/server/auth/credential";
import { requireOwnerForAction } from "@/server/auth/require-owner";

const WRONG_CURRENT = "Mật khẩu hiện tại chưa đúng.";

function apiErrorCode(error: APIError): string | undefined {
  const body = error.body as { code?: unknown } | undefined;
  return typeof body?.code === "string" ? body.code : undefined;
}

/**
 * D8a: đặt mật khẩu lần đầu hoặc đổi mật khẩu cho chủ sở hữu đang đăng nhập.
 * Có mật khẩu chưa là trạng thái thật trong DB, không theo client.
 * Đổi mật khẩu thu hồi các phiên đăng nhập khác.
 */
export async function setOwnerPassword(
  input: SetPasswordInput,
): Promise<Result<SetPasswordResult>> {
  const authResult = await requireOwnerForAction();
  if (!authResult.ok) return authResult;
  const parsed = parseInput(setPasswordInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const { currentPassword, newPassword } = parsed.data;
    const auth = await getAuth();
    const requestHeaders = await headers();
    const exists = await hasCredentialPassword(await getDb(), authResult.session.userId);
    if (!exists) {
      await auth.api.setPassword({ body: { newPassword }, headers: requestHeaders });
      return ok({ hasPassword: true, changed: false });
    }
    if (!currentPassword) {
      return err("VALIDATION", WRONG_CURRENT, { currentPassword: ["Nhập mật khẩu hiện tại."] });
    }
    await auth.api.changePassword({
      body: { currentPassword, newPassword, revokeOtherSessions: true },
      headers: requestHeaders,
    });
    return ok({ hasPassword: true, changed: true });
  } catch (error) {
    if (error instanceof APIError) {
      const code = apiErrorCode(error);
      if (code === "INVALID_PASSWORD") {
        return err("VALIDATION", WRONG_CURRENT, { currentPassword: [WRONG_CURRENT] });
      }
      if (code === "PASSWORD_ALREADY_SET") {
        return err("CONFLICT", "Mật khẩu đã được đặt. Tải lại trang rồi dùng mục đổi mật khẩu.");
      }
      if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") {
        return err("VALIDATION", "Mật khẩu chưa đạt độ dài yêu cầu.", {
          newPassword: ["Mật khẩu chưa đạt độ dài yêu cầu."],
        });
      }
    }
    return toErr(error);
  }
}
