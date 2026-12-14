import "server-only";
import type { AdvisorActionVM, AdvisorSettingsVM, PeriodPlanVM } from "@/contracts/advisor";
import { previewActions, previewPeriodPlan, PREVIEW_SETTINGS } from "@/lib/advisor/d25b-preview";

/**
 * Cầu nối query D25b (kế hoạch tháng, cài đặt tự động, nhật ký AI) cho giao diện ui-ai.
 *
 * KHI MERGE SERVER D25b: thay toàn bộ thân file này bằng
 *
 *   import "server-only";
 *   export { getAdvisorSettings, getPeriodPlan, listAdvisorActions } from "@/server/queries/advisor";
 *
 * Trước đó trả "chưa có" (null / mảng rỗng) nên các thẻ D25b ẩn đi. Riêng môi trường không phải
 * production có `ADVISOR_PREVIEW=1` thì trả fixture để dựng giao diện.
 */
export function d25bPreview(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ADVISOR_PREVIEW === "1";
}

export async function getPeriodPlan(
  _params: { periodStart?: string } = {},
): Promise<PeriodPlanVM | null> {
  return d25bPreview() ? previewPeriodPlan() : null;
}

export async function getAdvisorSettings(): Promise<AdvisorSettingsVM | null> {
  return d25bPreview() ? PREVIEW_SETTINGS : null;
}

export async function listAdvisorActions(
  _params: { limit?: number } = {},
): Promise<AdvisorActionVM[]> {
  return d25bPreview() ? previewActions() : [];
}
