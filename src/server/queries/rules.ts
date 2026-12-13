import "server-only";
/** STUB (frontend Đợt 3): quy tắc và cảnh báo từ fixture. Backend thay bằng repo thật. */
import type { AlertThresholdVM, AlertVM, CategoryRuleVM } from "@/contracts/wave3";
import { buildAlerts, buildCategoryRules } from "@/fixtures/ui-wave3";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { wave3FixtureContext } from "@/server/wave3-stub-support";

export interface AlertsVM {
  /** Cảnh báo theo (ngưỡng, kỳ ngân sách hiện tại). */
  alerts: AlertVM[];
  thresholds: AlertThresholdVM[];
}

export async function getCategoryRules(): Promise<CategoryRuleVM[]> {
  await requireOwner();
  return buildCategoryRules(getToday());
}

export async function getAlerts(): Promise<AlertsVM> {
  await requireOwner();
  return buildAlerts(await wave3FixtureContext());
}
