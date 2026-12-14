"use server";

import { err, ok, type Result } from "@/contracts";
import {
  savePeriodPlanInputSchema,
  updateAdvisorSettingsInputSchema,
  type AdvisorActionVM,
  type AdvisorAutoRunResult,
  type AdvisorSettingsVM,
  type SavePeriodPlanInput,
  type SavePeriodPlanResult,
  type UndoAdvisorActionInput,
  type UpdateAdvisorSettingsInput,
} from "@/contracts/advisor";
import { previewActions, previewPeriodPlan, PREVIEW_SETTINGS } from "@/lib/advisor/d25b-preview";
import { d25bPreview } from "@/server/advisor-d25b-bridge";
import { getLatestMonthlyReview } from "@/server/queries/advisor";
import { requireOwnerForAction } from "@/server/auth/require-owner";

/*
 * Cầu nối action D25b cho giao diện ui-ai ("use server" để client gọi được).
 *
 * KHI MERGE SERVER D25b: thay toàn bộ thân file này bằng
 *
 *   "use server";
 *   export {
 *     savePeriodPlan,
 *     updateAdvisorSettings,
 *     undoAdvisorAction,
 *     runAdvisorAutomation,
 *   } from "@/server/actions/advisor";
 *
 * Trước đó mọi action trả NOT_IMPLEMENTED; xem trước (`ADVISOR_PREVIEW=1`, không phải production)
 * trả kết quả giả lập theo đúng type, không ghi gì.
 */

const NOT_READY = "Phần tự động của trợ lý đang được hoàn thiện. Thử lại sau.";

export async function savePeriodPlan(
  input: SavePeriodPlanInput,
): Promise<Result<SavePeriodPlanResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!d25bPreview()) return err("NOT_IMPLEMENTED", NOT_READY);
  const parsed = savePeriodPlanInputSchema.safeParse(input);
  if (!parsed.success) return err("VALIDATION", "Dữ liệu không hợp lệ.");
  const items = parsed.data.noSpecial
    ? []
    : parsed.data.items.map((it, i) => ({
        id: it.id ?? `preview-item-${i}`,
        name: it.name,
        maxAmount: it.maxAmount,
        category: null,
      }));
  const review = await getLatestMonthlyReview();
  const allocation = review?.plans[0];
  if (!allocation) return err("NOT_FOUND", "Chưa có phương án để tính lại.");
  const total = items.reduce((s, i) => s + i.maxAmount, 0);
  return ok({
    plan: previewPeriodPlan(items, true),
    allocation,
    autoActions: previewActions().slice(1, 2),
    warnings:
      total > 30_000
        ? [
            `Khoản đặc biệt lấy ¥${(total - 30_000).toLocaleString("vi-VN")} từ tiết kiệm; tiết kiệm còn 15 %.`,
          ]
        : [],
  });
}

export async function updateAdvisorSettings(
  input: UpdateAdvisorSettingsInput,
): Promise<Result<AdvisorSettingsVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!d25bPreview()) return err("NOT_IMPLEMENTED", NOT_READY);
  const parsed = updateAdvisorSettingsInputSchema.safeParse(input);
  if (!parsed.success) return err("VALIDATION", "Dữ liệu không hợp lệ.");
  return ok({
    ...PREVIEW_SETTINGS,
    ...(parsed.data.autoEnabled !== undefined ? { autoEnabled: parsed.data.autoEnabled } : {}),
    ...(parsed.data.keepCarryCategoryIds
      ? { keepCarryCategoryIds: parsed.data.keepCarryCategoryIds }
      : {}),
    updatedAt: Date.now(),
  });
}

export async function undoAdvisorAction(
  input: UndoAdvisorActionInput,
): Promise<Result<AdvisorActionVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!d25bPreview()) return err("NOT_IMPLEMENTED", NOT_READY);
  const found = previewActions().find((a) => a.id === input.id);
  if (!found) return err("NOT_FOUND", "Không tìm thấy việc này.");
  return ok({ ...found, undoable: false, undoneAt: Date.now() });
}

export async function runAdvisorAutomation(): Promise<Result<AdvisorAutoRunResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  if (!d25bPreview()) return err("NOT_IMPLEMENTED", NOT_READY);
  return ok({ autoActions: [] });
}
