/**
 * Lõi kiểm tra chủ sở hữu, thuần và tiêm được nguồn session để test.
 * Code ứng dụng dùng các hàm ở `require-owner.ts`.
 */
import { isOwnerIdentity } from "./owner";

export interface OwnerSession {
  userId: string;
  email: string;
  name: string | null;
}

export type OwnerDeniedCode = "UNAUTHORIZED" | "FORBIDDEN";

export type OwnerCheck =
  { ok: true; session: OwnerSession } | { ok: false; code: OwnerDeniedCode; message: string };

/** Hình dạng tối thiểu của kết quả `auth.api.getSession`. */
export interface RawSession {
  user: {
    id: string;
    email: string;
    emailVerified: boolean;
    name?: string | null | undefined;
  };
}

export const DENIED_MESSAGES: Record<OwnerDeniedCode, string> = {
  UNAUTHORIZED: "Bạn cần đăng nhập.",
  FORBIDDEN: "Tài khoản này không có quyền truy cập Sổ Tiền.",
};

/** Không session → UNAUTHORIZED; session của người khác/chưa xác minh email → FORBIDDEN. */
export function checkOwner(raw: RawSession | null | undefined, ownerEmail: string): OwnerCheck {
  if (!raw?.user) return { ok: false, code: "UNAUTHORIZED", message: DENIED_MESSAGES.UNAUTHORIZED };
  if (!isOwnerIdentity(raw.user, ownerEmail)) {
    return { ok: false, code: "FORBIDDEN", message: DENIED_MESSAGES.FORBIDDEN };
  }
  return {
    ok: true,
    session: { userId: raw.user.id, email: raw.user.email, name: raw.user.name ?? null },
  };
}
