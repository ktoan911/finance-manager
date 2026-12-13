"use server";

import { ok, type Result } from "@/contracts";
import {
  confirmRestoreInputSchema,
  previewRestoreInputSchema,
  type ConfirmRestoreInput,
  type PreviewRestoreInput,
  type RestorePreviewVM,
  type RestoreResultVM,
} from "@/contracts/wave3/backup";
import { getDb } from "@/db/client";
import { revalidateFinancialPages } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { resolveRestoreContent } from "@/server/repo/backup-gzip";
import { confirmRestoreFromContent, previewRestoreFromContent } from "@/server/repo/backup-restore";

/** Bước 1: đọc và kiểm tệp sao lưu, trả bản xem trước. Không ghi gì. */
export async function previewRestore(
  input: PreviewRestoreInput,
): Promise<Result<RestorePreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewRestoreInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const content = await resolveRestoreContent(parsed.data);
    return ok(await previewRestoreFromContent(await getDb(), content));
  } catch (error) {
    return toErr(error);
  }
}

/** Bước 2: ghi đè toàn bộ dữ liệu nghiệp vụ trong một transaction. Idempotent theo `idempotencyKey`. */
export async function confirmRestore(input: ConfirmRestoreInput): Promise<Result<RestoreResultVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(confirmRestoreInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const content = await resolveRestoreContent(parsed.data);
    const outcome = await confirmRestoreFromContent(
      await getDb(),
      { ...parsed.data, content },
      getToday(),
    );
    if (!outcome.replayed) revalidateFinancialPages();
    return ok(outcome.result, { replayed: outcome.replayed });
  } catch (error) {
    return toErr(error);
  }
}
