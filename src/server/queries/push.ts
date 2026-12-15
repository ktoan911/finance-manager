import "server-only";
/** D38: trạng thái báo về điện thoại (khóa công khai VAPID, thiết bị đã bật). */
import type { PushStatusVM } from "@/contracts/push";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { pushStatus } from "@/server/push/store";

export async function getPushStatus(): Promise<PushStatusVM> {
  await requireOwner();
  return pushStatus(await getDb());
}
