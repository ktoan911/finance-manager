/**
 * D34: tùy chọn giao diện lưu trên Turso (thay localStorage/sessionStorage).
 *
 * Query: `getPreferences(): Promise<PreferencesVM>` (`src/server/queries/preferences.ts`), nạp một lần
 * ở layout và đưa vào `PreferencesProvider`.
 * Action: `setPreference({ key, value })` (`src/server/actions/preferences.ts`); `value = null` xóa.
 */
import { z } from "zod";

export const PREFERENCE_KEYS = [
  /** Quy đổi phụ ≈ ₫ (D30): `{ enabled, num, den }`. */
  "approx-vnd",
  /** Thông báo đã đóng (UX #26): danh sách khóa. */
  "dismissed",
  /** Thêm nhanh (UX #8): tài khoản và danh mục dùng gần đây. */
  "quick-add",
  /** Lịch sử trò chuyện với trợ lý (chữ, không ảnh). */
  "assistant-chat",
  /** D53: lịch sử trò chuyện ở chế độ AI cố vấn tài chính. */
  "advisor-chat",
] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];

/** Giới hạn kích thước JSON mỗi khóa (lịch sử chat là lớn nhất). */
export const PREFERENCE_MAX_CHARS = 400_000;

export const setPreferenceInputSchema = z.object({
  key: z.enum(PREFERENCE_KEYS),
  value: z
    .unknown()
    .refine(
      (v) => v === null || (v !== undefined && JSON.stringify(v).length <= PREFERENCE_MAX_CHARS),
      { message: "Giá trị quá lớn" },
    ),
});
export type SetPreferenceInput = z.input<typeof setPreferenceInputSchema>;

export type PreferencesVM = Partial<Record<PreferenceKey, unknown>>;
