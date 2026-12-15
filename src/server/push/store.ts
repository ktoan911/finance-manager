/**
 * D38: khóa VAPID, danh sách thiết bị và tin gần nhất — lưu bằng `server-kv` (không migration).
 */
import type { PushStatusVM } from "@/contracts/push";
import type { Executor } from "@/server/repo/executor";
import { readServerValue, SERVER_KEYS, writeServerValue } from "@/server/repo/server-kv";
import {
  generateVapidKeys,
  sendPush,
  type PushMessage,
  type PushSubscriptionKeys,
  type VapidKeys,
} from "./web-push";

export interface StoredSubscription extends PushSubscriptionKeys {
  device: string;
  createdAt: number;
}

interface StoredLast extends PushMessage {
  sentAt: number;
}

/** Tối đa số thiết bị giữ lại (mới nhất). */
export const MAX_PUSH_DEVICES = 10;

export async function getVapidKeys(ex: Executor): Promise<VapidKeys> {
  const existing = await readServerValue<VapidKeys>(ex, SERVER_KEYS.vapid);
  if (existing?.jwk?.d && existing.publicKey) return existing;
  const keys = generateVapidKeys();
  await writeServerValue(ex, SERVER_KEYS.vapid, keys);
  return keys;
}

export async function listSubscriptions(ex: Executor): Promise<StoredSubscription[]> {
  const v = await readServerValue<StoredSubscription[]>(ex, SERVER_KEYS.pushSubscriptions);
  return Array.isArray(v) ? v.filter((s) => typeof s?.endpoint === "string") : [];
}

export async function saveSubscription(ex: Executor, sub: StoredSubscription): Promise<void> {
  const list = (await listSubscriptions(ex)).filter((s) => s.endpoint !== sub.endpoint);
  list.push(sub);
  await writeServerValue(ex, SERVER_KEYS.pushSubscriptions, list.slice(-MAX_PUSH_DEVICES));
}

export async function removeSubscriptions(ex: Executor, endpoints: readonly string[]) {
  if (endpoints.length === 0) return;
  const list = await listSubscriptions(ex);
  await writeServerValue(
    ex,
    SERVER_KEYS.pushSubscriptions,
    list.filter((s) => !endpoints.includes(s.endpoint)),
  );
}

export async function pushStatus(ex: Executor): Promise<PushStatusVM> {
  const [keys, subs, last] = await Promise.all([
    getVapidKeys(ex),
    listSubscriptions(ex),
    readServerValue<StoredLast>(ex, SERVER_KEYS.pushLast),
  ]);
  return {
    publicKey: keys.publicKey,
    devices: subs.map((s) => ({
      endpointTail: s.endpoint.slice(-12),
      device: s.device,
      createdAt: s.createdAt,
    })),
    last: last ? { title: last.title, body: last.body, sentAt: last.sentAt } : null,
  };
}

/** Chủ thể VAPID (Apple bắt buộc https: hoặc mailto:). */
export function vapidSubject(appUrl: string | undefined): string {
  return appUrl && /^https:\/\//.test(appUrl) ? appUrl : "mailto:so-tien@example.com";
}

/**
 * Gửi một tin tới mọi thiết bị, xóa thiết bị đã hủy (404/410), lưu làm tin gần nhất.
 * `endpoints` giới hạn thiết bị nhận (gửi thử chỉ tới máy vừa bấm).
 */
export async function broadcast(
  ex: Executor,
  message: PushMessage,
  options: { subject: string; fetchImpl?: typeof fetch; endpoints?: readonly string[] },
): Promise<{ sent: number; gone: number; failed: number }> {
  const [keys, all] = await Promise.all([getVapidKeys(ex), listSubscriptions(ex)]);
  const subs = options.endpoints ? all.filter((s) => options.endpoints!.includes(s.endpoint)) : all;
  const results = await Promise.all(
    subs.map((s) =>
      sendPush(s, message, keys, options.subject, {
        ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      }),
    ),
  );
  const gone = subs.filter((_, i) => results[i]!.outcome === "gone").map((s) => s.endpoint);
  await removeSubscriptions(ex, gone);
  if (subs.length > 0) {
    await writeServerValue(ex, SERVER_KEYS.pushLast, { ...message, sentAt: Date.now() });
  }
  return {
    sent: results.filter((r) => r.outcome === "sent").length,
    gone: gone.length,
    failed: results.filter((r) => r.outcome === "failed").length,
  };
}
