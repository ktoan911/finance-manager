/**
 * Các hook chặn người không phải chủ sở hữu (D8), tách ra để test được không cần Better Auth.
 * Hàm trả `false` / `{ error }` nghĩa là từ chối.
 */
import { isOwnerEmail, isOwnerIdentity, type OwnerCandidate } from "./owner";

type StoredUserLoader = (userId: string) => Promise<OwnerCandidate | undefined>;

/** Đường đăng ký bằng email + mật khẩu của Better Auth (D8a). */
export const PASSWORD_SIGN_UP_PATH = "/sign-up/email";

/**
 * D8a: đăng ký bằng mật khẩu chỉ hợp lệ cho đúng OWNER_EMAIL. Không có email xác minh, nên quyền
 * dựa vào việc đăng ký một lần: Better Auth từ chối đăng ký khi email đã có user (cột `user.email`
 * UNIQUE chặn cả hai lần gửi song song), nên sau lần đăng ký đầu (hoặc lần đăng nhập Google đầu)
 * không ai đăng ký lại.
 */
function isOwnerPasswordSignUp(
  user: OwnerCandidate,
  ownerEmail: string,
  how: { method?: string | undefined; path?: string | undefined },
): boolean {
  const viaPassword = how.method === "email-password" || how.path === PASSWORD_SIGN_UP_PATH;
  return viaPassword && isOwnerEmail(user.email, ownerEmail);
}

export function createOwnerGates(ownerEmail: string, loadUser: StoredUserLoader) {
  return {
    /** `user.validateUserInfo`: ngay trước khi tạo user / liên kết tài khoản. */
    validateUserInfo(data: {
      user: OwnerCandidate;
      source: { action: string; method?: string | undefined };
    }) {
      if (data.source.action === "sign-in") return undefined; // session hook kiểm user đã lưu
      if (
        data.source.action === "create-user" &&
        isOwnerPasswordSignUp(data.user, ownerEmail, { method: data.source.method })
      ) {
        return undefined; // beforeUserCreate đánh dấu email của chủ sở hữu
      }
      if (!isOwnerIdentity(data.user, ownerEmail)) {
        return { error: "forbidden", errorDescription: "Not the owner account" } as const;
      }
      return undefined;
    },
    /**
     * `databaseHooks.user.create.before`: không tạo user cho người lạ. Đăng ký mật khẩu bằng
     * OWNER_EMAIL được ghi `emailVerified = true` để các cổng sau (session, requireOwner) nhận ra.
     */
    async beforeUserCreate(
      user: OwnerCandidate,
      context?: { path?: string | undefined } | null,
    ): Promise<false | undefined | { data: { emailVerified: true } }> {
      if (context?.path === PASSWORD_SIGN_UP_PATH) {
        return isOwnerPasswordSignUp(user, ownerEmail, { path: context.path })
          ? { data: { emailVerified: true } }
          : false;
      }
      return isOwnerIdentity(user, ownerEmail) ? undefined : false;
    },
    /** `databaseHooks.session.create.before`: kiểm lại user đã lưu mỗi lần tạo session. */
    async beforeSessionCreate(session: { userId: string }): Promise<false | undefined> {
      const stored = await loadUser(session.userId);
      return stored !== undefined && isOwnerIdentity(stored, ownerEmail) ? undefined : false;
    },
  };
}
