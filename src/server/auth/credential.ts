import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import * as authSchema from "@/db/auth-schema";
import type { Db } from "@/db/create-client";

/** Better Auth lưu mật khẩu ở tài khoản có `provider_id = 'credential'` của user. */
export const CREDENTIAL_PROVIDER_ID = "credential";

/** User đã có mật khẩu đăng nhập chưa (D8a). Không đọc hay trả về hash mật khẩu. */
export async function hasCredentialPassword(db: Db, userId: string): Promise<boolean> {
  const rows = await db
    .select({ id: authSchema.account.id })
    .from(authSchema.account)
    .where(
      and(
        eq(authSchema.account.userId, userId),
        eq(authSchema.account.providerId, CREDENTIAL_PROVIDER_ID),
        isNotNull(authSchema.account.password),
      ),
    )
    .limit(1);
  return rows.length > 0;
}
