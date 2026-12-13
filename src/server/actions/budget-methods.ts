"use server";
/**
 * STUB frontend Đợt 2. `previewBudgetTemplate` không ghi gì nên trả bản xem trước tính bằng domain
 * thuần trên fixture; các thao tác ghi kiểm Zod rồi trả `NOT_IMPLEMENTED`.
 */
import {
  err,
  ok,
  type Result,
} from "@/contracts";
import {
  applyBudgetTemplateInputSchema,
  previewBudgetTemplateInputSchema,
  saveBudgetMethodConfigInputSchema,
  type ApplyBudgetTemplateInput,
  type BudgetMethodConfigVM,
  type PreviewBudgetTemplateInput,
  type SaveBudgetMethodConfigInput,
  type TemplateApplicationResult,
  type TemplatePreviewVM,
} from "@/contracts/wave2";
import { buildFixture } from "@/fixtures";
import { fixtureTemplatePreview } from "@/fixtures/ui-wave2";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

const NOT_IMPLEMENTED = "Máy chủ chưa hỗ trợ thao tác này. Dữ liệu đang nhập vẫn còn.";

export async function saveBudgetMethodConfig(
  input: SaveBudgetMethodConfigInput,
): Promise<Result<BudgetMethodConfigVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveBudgetMethodConfigInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}

export async function previewBudgetTemplate(
  input: PreviewBudgetTemplateInput,
): Promise<Result<TemplatePreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewBudgetTemplateInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    return ok(fixtureTemplatePreview(buildFixture(getToday()), parsed.data));
  } catch (error) {
    return toErr(error);
  }
}

export async function applyBudgetTemplate(
  input: ApplyBudgetTemplateInput,
): Promise<Result<TemplateApplicationResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(applyBudgetTemplateInputSchema, input);
  if (!parsed.ok) return parsed;
  return err("NOT_IMPLEMENTED", NOT_IMPLEMENTED);
}
