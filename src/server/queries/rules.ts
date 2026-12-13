import "server-only";
import type { AlertThresholdVM, AlertVM, CategoryRuleVM } from "@/contracts/wave3/rules";
import { getDb } from "@/db/client";
import { requireOwner } from "@/server/auth/require-owner";
import { getClock, getToday } from "@/server/clock";
import { withWriteTransaction } from "@/server/repo";
import { refreshAlerts } from "@/server/repo/alerts";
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
 * Cảnh báo hiện hành của kỳ ngân sách đang chạy + danh sách ngưỡng. Số liệu tính lại từ engine D6; sự kiện
 * `alert_events` được đồng bộ idempotent (UNIQUE ngưỡng × kỳ) nên gọi lặp/song song không sinh trùng.
 */
export async function getAlerts(): Promise<AlertsVM> {
  await requireOwner();
  const today = getToday();
  const now = getClock().now().getTime();
  return withWriteTransaction(await getDb(), (tx) => refreshAlerts(tx, today, now));
}

/**
 * Gợi ý danh mục khi nhập tay (dùng cùng `suggestCategory` như nhập CSV). `kind` lọc loại danh mục:
 * chi (mặc định) hoặc thu. Trả `null` nếu không có quy tắc khớp.
 */
export async function getCategorySuggestion(params: {
  name: string;
  accountId?: string;
  kind?: "expense" | "income";
}): Promise<{ category: CategoryRef; ruleId: string; ruleName: string } | null> {
  await requireOwner();
  const db = await getDb();
  const cats = new Map((await db.select().from(s.categories)).map((c) => [c.id, c]));
  const rows = rulesForAccount(await listRuleRows(db), params.accountId ?? null);
  const kind = params.kind ?? "expense";
  const hit = suggestFromRules(params.name.slice(0, 256), rows, cats, (c) => c.kind === kind);
  if (!hit) return null;
  const cat = cats.get(hit.categoryId);
  return cat ? { category: categoryRef(cat), ruleId: hit.rule.id, ruleName: hit.rule.name } : null;
}
