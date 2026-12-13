/**
 * Cổng chủ sở hữu (D8). File thuần, không IO, không `server-only`: test và script dùng được.
 */

export interface OwnerCandidate {
  email?: string | null | undefined;
  emailVerified?: boolean | null | undefined;
}

/** Chuẩn hoá để so khớp: trim + chữ thường. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Chỉ đúng một danh tính: email trùng khớp tuyệt đối với `ownerEmail` (sau trim, không phân biệt
 * hoa thường) VÀ `emailVerified === true`. Không so tiền tố/hậu tố/chuỗi con.
 */
export function isOwnerIdentity(candidate: OwnerCandidate, ownerEmail: string): boolean {
  if (candidate.emailVerified !== true) return false;
  if (typeof candidate.email !== "string") return false;
  const owner = normalizeEmail(ownerEmail);
  if (owner === "") return false;
  return normalizeEmail(candidate.email) === owner;
}

/** D8: đăng nhập dev chỉ khi NODE_ENV !== 'production' VÀ AUTH_DEV_LOGIN=1. */
export function isDevLoginEnabled(env: {
  NODE_ENV?: string | undefined;
  AUTH_DEV_LOGIN?: string | undefined;
}): boolean {
  return env.NODE_ENV !== "production" && env.AUTH_DEV_LOGIN === "1";
}

/** Ném lỗi khi khởi động nếu AUTH_DEV_LOGIN=1 ở production (D8). */
export function assertDevLoginSafe(env: {
  NODE_ENV?: string | undefined;
  AUTH_DEV_LOGIN?: string | undefined;
}): void {
  if (env.NODE_ENV === "production" && env.AUTH_DEV_LOGIN === "1") {
    throw new Error("AUTH_DEV_LOGIN=1 bị cấm ở production (D8)");
  }
}
