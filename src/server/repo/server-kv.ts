/**
 * D38: dữ liệu do server quản lý, lưu trong `app_preferences` với khóa tiền tố `server:` (không cần
 * migration). `readPreferences` chỉ trả các khóa trong `PREFERENCE_KEYS` nên các khóa này không bao
 * giờ tới trình duyệt, và `setPreference` của client không ghi được chúng.
 */
import { eq } from "drizzle-orm";
import { appPreferences } from "@/db/preferences-schema";
import type { Executor } from "./executor";

export const SERVER_KEYS = {
  /** Cặp khóa VAPID của Web Push (JWK P-256, gồm khóa bí mật). */
  vapid: "server:vapid",
  /** Các thiết bị đã bật báo về điện thoại. */
  pushSubscriptions: "server:push-subs",
  /** Tin đẩy gần nhất (service worker đọc lại nếu tin đến không có nội dung). */
  pushLast: "server:push-last",
  /** Lịch sử tỷ giá JPY→VND theo ngày. */
  fxJpyVnd: "server:fx-jpy-vnd",
  /** Cài đặt gửi tiền về nhà: danh mục, ngưỡng báo tỷ giá. */
  remittance: "server:remittance",
  /** D55: dịch vụ đã dùng và số ₫ nhà thực nhận của từng lần gửi (theo id giao dịch). */
  remitRecords: "server:remit-records",
  /** D56: kế hoạch về nước (ngày về, hưu trí, việc đã làm). */
  returnPlan: "server:return-plan",
  /** Khoản định kỳ (サブスク) người dùng đánh dấu "không phải". */
  subscriptionsDismissed: "server:subs-dismissed",
  /** Thử thách không chi tiêu. */
  challenges: "server:challenges",
  /** D39: Nhận lương theo kỳ (đã dồn, đã áp dụng, số để dành lần trước). */
  payday: "server:payday",
  /**
   * D41: `true` = bật "AI tự bù chi lố" ngay trong kỳ (D25b §4). Mặc định tắt: trong kỳ cứ để âm,
   * tới Nhận lương mới chọn bù từ Tiết kiệm tự do hay trừ vào tháng mới.
   */
  autoRebalance: "server:auto-rebalance",
  /** D51: bật/tắt từng tính năng tự động + ngày đối soát nhanh gần nhất. */
  automation: "server:automation",
  /** D53: nhật ký các lần lấn vào quỹ khẩn cấp (20 % Tiết kiệm tự do) kèm lý do. */
  emergencyLog: "server:emergency-log",
  /** D59: phiếu lương đã đọc (chỉ các con số, không lưu ảnh) + mức chuẩn để so. */
  payslips: "server:payslips",
  /** D68: lịch đi làm / nghỉ và hệ số ngày nghỉ, cho mức tiêu hằng ngày. */
  workCalendar: "server:work-calendar",
} as const;
export type ServerKey = (typeof SERVER_KEYS)[keyof typeof SERVER_KEYS];

export async function readServerValue<T>(ex: Executor, key: ServerKey): Promise<T | null> {
  const row = await ex.select().from(appPreferences).where(eq(appPreferences.key, key)).get();
  if (!row) return null;
  try {
    return JSON.parse(row.value) as T;
  } catch {
    return null;
  }
}

export async function writeServerValue(
  ex: Executor,
  key: ServerKey,
  value: unknown,
): Promise<void> {
  if (value === null || value === undefined) {
    await ex.delete(appPreferences).where(eq(appPreferences.key, key));
    return;
  }
  const json = JSON.stringify(value);
  const now = Date.now();
  await ex
    .insert(appPreferences)
    .values({ key, value: json, updatedAt: now })
    .onConflictDoUpdate({ target: appPreferences.key, set: { value: json, updatedAt: now } });
}
