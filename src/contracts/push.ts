/**
 * D38: báo về điện thoại (Web Push). Query `getPushStatus()`; action `subscribePush`,
 * `unsubscribePush`, `sendTestPush`. Tin hằng tối do cron 21:00 gửi (tóm tắt nhận xét, khoản sắp
 * đến hạn, サブスク sắp gia hạn, tỷ giá, thử thách).
 */
import { z } from "zod";

const b64 = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_-]+=*$/, "Khóa không hợp lệ")
  .max(200);

export const subscribePushInputSchema = z.object({
  endpoint: z.string().trim().url().max(1_000),
  keys: z.object({ p256dh: b64, auth: b64 }),
  /** Tên thiết bị để phân biệt (ví dụ "iPhone"). */
  device: z.string().trim().max(60).optional(),
});
export type SubscribePushInput = z.input<typeof subscribePushInputSchema>;

export const unsubscribePushInputSchema = z.object({ endpoint: z.string().trim().max(1_000) });
export type UnsubscribePushInput = z.input<typeof unsubscribePushInputSchema>;

export interface PushDeviceVM {
  endpointTail: string;
  device: string;
  createdAt: number;
}

export interface PushStatusVM {
  /** Khóa công khai VAPID cho `pushManager.subscribe`. */
  publicKey: string;
  devices: PushDeviceVM[];
  /** Tin gần nhất đã gửi (để hiển thị). */
  last: { title: string; body: string; sentAt: number } | null;
}
