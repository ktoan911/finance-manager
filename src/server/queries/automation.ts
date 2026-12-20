import "server-only";
import type { AutomationVM } from "@/contracts/automation";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { buildAutomationVM, readAutomationSettings } from "@/server/repo/automation";

/** D51: số liệu của các tính năng tự động (cảnh báo, nhắc, gợi ý) tính tới hôm nay. */
export async function getAutomation(): Promise<AutomationVM> {
  await requireOwner();
  return buildAutomationVM(await getDb(), getToday());
}

/** D51: chỉ công tắc bật/tắt (Cài đặt), không tính số liệu. */
export async function getAutomationSettings(): Promise<
  Awaited<ReturnType<typeof readAutomationSettings>>
> {
  await requireOwner();
  return readAutomationSettings(await getDb());
}
