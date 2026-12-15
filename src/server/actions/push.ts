"use server";
/** D38: bật/tắt báo về điện thoại và gửi thử. */
import { err, ok, type Result } from "@/contracts";
import {
  subscribePushInputSchema,
  unsubscribePushInputSchema,
  type SubscribePushInput,
  type UnsubscribePushInput,
} from "@/contracts/push";
import { getDb } from "@/db/client";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getServerEnv } from "@/server/env";
import {
  broadcast,
  removeSubscriptions,
  saveSubscription,
  vapidSubject,
} from "@/server/push/store";
import { isAllowedPushEndpoint } from "@/server/push/web-push";

export async function subscribePush(input: SubscribePushInput): Promise<Result<{ saved: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(subscribePushInputSchema, input);
  if (!parsed.ok) return parsed;
  if (!isAllowedPushEndpoint(parsed.data.endpoint)) {
    return err("VALIDATION", "Trình duyệt này không hỗ trợ báo về điện thoại.");
  }
  try {
    await saveSubscription(await getDb(), {
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      device: parsed.data.device || "Thiết bị",
      createdAt: Date.now(),
    });
    return ok({ saved: true as const });
  } catch (error) {
    return toErr(error);
  }
}

export async function unsubscribePush(
  input: UnsubscribePushInput,
): Promise<Result<{ removed: true }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unsubscribePushInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    await removeSubscriptions(await getDb(), [parsed.data.endpoint]);
    return ok({ removed: true as const });
  } catch (error) {
    return toErr(error);
  }
}

/** Gửi một tin thử tới thiết bị vừa bấm (hoặc mọi thiết bị nếu không gửi endpoint). */
export async function sendTestPush(
  input: { endpoint?: string } = {},
): Promise<Result<{ sent: number; failed: number }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const out = await broadcast(
      await getDb(),
      {
        title: "Sổ Tiền",
        body: "Báo về điện thoại đã bật. Tối nay 21:00 bạn sẽ nhận tóm tắt.",
        url: "/thong-bao",
        tag: "test",
      },
      {
        subject: vapidSubject(getServerEnv().BETTER_AUTH_URL),
        ...(typeof input.endpoint === "string" ? { endpoints: [input.endpoint] } : {}),
      },
    );
    if (out.sent === 0) {
      return err("CONFLICT", "Không gửi được. Hãy tắt rồi bật lại báo về điện thoại trên máy này.");
    }
    return ok({ sent: out.sent, failed: out.failed });
  } catch (error) {
    return toErr(error);
  }
}
