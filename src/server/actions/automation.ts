"use server";

import { ok, type Result } from "@/contracts";
import {
  updateAutomationSettingsInputSchema,
  type AutomationFeature,
  type UpdateAutomationSettingsInput,
} from "@/contracts/automation";
import { getDb } from "@/db/client";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { revalidateFinancialPages } from "@/server/action-support";
import { getToday } from "@/server/clock";
import { writeAutomationSettings } from "@/server/repo/automation";
import { withWriteTransaction } from "@/server/repo";

/** D51: bật/tắt một tính năng tự động (Cài đặt → Tự động). */
export async function updateAutomationSettings(
  input: UpdateAutomationSettingsInput,
): Promise<Result<{ enabled: Record<AutomationFeature, boolean> }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateAutomationSettingsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const next = await withWriteTransaction(await getDb(), (tx) =>
      writeAutomationSettings(tx, { enabled: { [parsed.data.feature]: parsed.data.enabled } }),
    );
    revalidateFinancialPages();
    return ok({ enabled: next.enabled });
  } catch (error) {
    return toErr(error);
  }
}

/** D51 · E2: ghi nhận đã đối soát nhanh hôm nay (ẩn thẻ tới 7 ngày sau). */
export async function markQuickCheckDone(): Promise<Result<{ date: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  try {
    const today = getToday();
    await withWriteTransaction(await getDb(), (tx) =>
      writeAutomationSettings(tx, { quickCheckLast: today }),
    );
    revalidateFinancialPages();
    return ok({ date: today });
  } catch (error) {
    return toErr(error);
  }
}
