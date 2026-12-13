import "server-only";
import { z } from "zod";
import { AppError, zodFieldErrors } from "@/contracts";
import { idSchema } from "@/contracts/primitives";
import type { AlertThresholdVM, AlertVM, CategoryRuleVM } from "@/contracts/wave3/rules";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { computeAlerts } from "@/server/repo/alerts";
import { listRules, suggestFromRules, listRuleRows, rulesForAccount } from "@/server/repo/rules";
import { categoryRef } from "@/server/repo/views";
import * as s from "@/db/schema";
import type { CategoryRef } from "@/contracts";

export interface AlertsVM {
  alerts: AlertVM[];
  thresholds: AlertThresholdVM[];
}

/** Quy tắc gợi ý theo thứ tự ưu tiên (trên xuống). */
export async function getCategoryRules(): Promise<CategoryRuleVM[]> {
  await requireOwner();
  return listRules(await getDb());
}

/**
 * Cảnh báo hiện hành của kỳ ngân sách đang chạy + danh sách ngưỡng. Chỉ đọc: số liệu tính thuần từ dữ liệu
 * (engine D6, dự báo dòng tiền D7); render trang không ghi `alert_events`. Ẩn/hiện lại bằng action
 * `dismissAlert`/`restoreAlert`.
 */
export async function getAlerts(): Promise<AlertsVM> {
  await requireOwner();
  return computeAlerts(await getDb(), getToday());
}

/**
 * Gợi ý danh mục khi nhập tay (dùng cùng `suggestCategory` như nhập CSV). `kind` lọc loại danh mục:
 * chi (mặc định) hoặc thu. Trả `null` nếu không có quy tắc khớp.
 */
const suggestionParamsSchema = z.object({
  name: z.string().max(256),
  accountId: idSchema.optional(),
  kind: z.enum(["expense", "income"]).optional(),
});

export async function getCategorySuggestion(params: {
  name: string;
  accountId?: string;
  kind?: "expense" | "income";
}): Promise<{ category: CategoryRef; ruleId: string; ruleName: string } | null> {
  await requireOwner();
  const parsedParams = suggestionParamsSchema.safeParse(params);
  if (!parsedParams.success) {
    throw new AppError("VALIDATION", "Dữ liệu chưa hợp lệ", zodFieldErrors(parsedParams.error));
  }
  params = parsedParams.data;
  const db = await getDb();
  const cats = new Map((await db.select().from(s.categories)).map((c) => [c.id, c]));
  const rows = rulesForAccount(await listRuleRows(db), params.accountId ?? null);
  const kind = params.kind ?? "expense";
  const hit = suggestFromRules(params.name.slice(0, 256), rows, cats, (c) => c.kind === kind);
  if (!hit?.categoryId) return null;
  const cat = cats.get(hit.categoryId);
  return cat ? { category: categoryRef(cat), ruleId: hit.rule.id, ruleName: hit.rule.name } : null;
}
