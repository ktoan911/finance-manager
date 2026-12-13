"use server";

import { ok, type Result } from "@/contracts";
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
import { getDb } from "@/db/client";
import { DomainError } from "@/domain/errors";
import { revalidateFinancialPages, withMoneyWriteTransaction } from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import {
  applicationResult,
  applyTemplate,
  configVM,
  evaluateTemplate,
  loadMethodConfigs,
  loadTemplateContext,
  saveMethodConfig,
  templatePreviewVM,
  TemplateReplay,
} from "@/server/repo/budget-methods";

/** Lưu cấu hình + bật/tắt một phương pháp (một dòng mỗi phương pháp, ghi đè). */
export async function saveBudgetMethodConfig(
  input: SaveBudgetMethodConfigInput,
): Promise<Result<BudgetMethodConfigVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveBudgetMethodConfigInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const { enabled, moneyEpoch, ...config } = parsed.data;
    const today = getToday();
    const vm = await withMoneyWriteTransaction(await getDb(), { moneyEpoch }, async (tx) => {
      await saveMethodConfig(tx, config, enabled);
      const stored = await loadMethodConfigs(tx);
      const ctx = await loadTemplateContext(tx, today);
      return configVM(config.method, stored.get(config.method), ctx.state);
    });
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Xem trước mẫu (không ghi gì): một dòng cho mỗi danh mục/quỹ bị tác động, chưa phân bổ
 * trước/sau, xung đột cần chọn và `previewHash` để áp dụng đúng bản này.
 */
export async function previewBudgetTemplate(
  input: PreviewBudgetTemplateInput,
): Promise<Result<TemplatePreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewBudgetTemplateInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    const ev = await evaluateTemplate(db, parsed.data);
    return ok(templatePreviewVM(ev, getToday()));
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Áp dụng đúng bản xem trước (`previewHash`): ghi hạn mức cơ bản và giữ quỹ trong một
 * transaction, có lịch sử áp dụng. Idempotent theo `idempotencyKey`. Kỳ đã chốt → PERIOD_CLOSED;
 * dữ liệu đổi → CONFLICT; còn xung đột/vượt nguồn → VALIDATION.
 */
export async function applyBudgetTemplate(
  input: ApplyBudgetTemplateInput,
): Promise<Result<TemplateApplicationResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(applyBudgetTemplateInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const db = await getDb();
    try {
      const out = await withMoneyWriteTransaction(db, parsed.data, (tx) =>
        applyTemplate(tx, parsed.data),
      );
      if (!out.replayed) revalidateFinancialPages();
      return ok(out.result, { replayed: out.replayed });
    } catch (error) {
      if (!(error instanceof TemplateReplay)) throw error;
      const existing = await applicationResult(db, { idempotencyKey: parsed.data.idempotencyKey });
      if (!existing) throw new DomainError("CONFLICT", "Không áp dụng được mẫu, vui lòng thử lại");
      return ok(existing, { replayed: true });
    }
  } catch (error) {
    return toErr(error);
  }
}
