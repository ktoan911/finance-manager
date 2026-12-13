import "server-only";
import type { KakeiboReflectionVM } from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { isLocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { reflectionVM } from "@/server/repo/kakeibo";

/** Kakeibo của kỳ chứa `periodStart` (bỏ trống/sai → kỳ hiện tại): câu hỏi, ghi chú, số liệu. */
export async function getKakeiboReflection(
  params: { periodStart?: string } = {},
): Promise<KakeiboReflectionVM> {
  await requireOwner();
  const today = getToday();
  const anchor = isLocalDate(params.periodStart) ? params.periodStart : today;
  return reflectionVM(await getDb(), anchor, today);
}
