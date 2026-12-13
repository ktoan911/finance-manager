/**
 * Các hook chặn người không phải chủ sở hữu (D8), tách ra để test được không cần Better Auth.
 * Hàm trả `false` / `{ error }` nghĩa là từ chối.
 */
import { isOwnerIdentity, type OwnerCandidate } from "./owner";

type StoredUserLoader = (userId: string) => Promise<OwnerCandidate | undefined>;

export function createOwnerGates(ownerEmail: string, loadUser: StoredUserLoader) {
  return {
    /** `user.validateUserInfo`: ngay trước khi tạo user / liên kết tài khoản. */
    validateUserInfo(data: { user: OwnerCandidate; source: { action: string } }) {
      if (data.source.action === "sign-in") return undefined; // session hook kiểm user đã lưu
      if (!isOwnerIdentity(data.user, ownerEmail)) {
        return { error: "forbidden", errorDescription: "Not the owner account" } as const;
      }
      return undefined;
    },
    /** `databaseHooks.user.create.before`: không tạo user cho người lạ. */
    async beforeUserCreate(user: OwnerCandidate): Promise<false | undefined> {
      return isOwnerIdentity(user, ownerEmail) ? undefined : false;
    },
    /** `databaseHooks.session.create.before`: kiểm lại user đã lưu mỗi lần tạo session. */
    async beforeSessionCreate(session: { userId: string }): Promise<false | undefined> {
      const stored = await loadUser(session.userId);
      return stored !== undefined && isOwnerIdentity(stored, ownerEmail) ? undefined : false;
    },
  };
}
