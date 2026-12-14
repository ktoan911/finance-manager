import "server-only";
import type { PasswordStatusVM } from "@/contracts";
import { getDb } from "@/db/client";
import { hasCredentialPassword } from "@/server/auth/credential";
import { requireOwner } from "@/server/auth/require-owner";

/** Trạng thái mật khẩu đăng nhập của chủ sở hữu cho mục Cài đặt (D8a). */
export async function getPasswordStatus(): Promise<PasswordStatusVM> {
  const owner = await requireOwner();
  const hasPassword = await hasCredentialPassword(await getDb(), owner.userId);
  return { email: owner.email, hasPassword };
}
