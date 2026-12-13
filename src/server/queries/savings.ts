import "server-only";
import type {
  SavingsCalcVM,
  SavingsGoalOptionVM,
  SavingsOverviewVM,
  SavingsScenarioDetailVM,
} from "@/contracts/savings";
import { getDb } from "@/db/client";
import { defaultSavingsTaxProfile } from "@/domain/money";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import { getGoalsList } from "@/server/queries/goals";
import { settingsRepo } from "@/server/repo";
import * as savingsRepo from "@/server/repo/savings";
import { rateTableVM, reminderVM, scenarioSummaryVM } from "@/server/repo/savings-views";

async function goalOptions(): Promise<SavingsGoalOptionVM[]> {
  try {
    const list = await getGoalsList();
    return list.goals.map((g) => ({
      id: g.id,
      name: g.name,
      targetAmount: g.targetAmount,
      targetDate: g.targetDate,
      held: g.held,
      remainingToTarget: g.remainingToTarget,
    }));
  } catch (error) {
    // Quỹ mục tiêu là tùy chọn cho máy tính: lỗi đọc quỹ không chặn trang.
    console.error("[savings] không đọc được quỹ mục tiêu", error);
    return [];
  }
}

/**
 * Dữ liệu dùng chung cho mọi màn /tiet-kiem: bảng lãi, quỹ (để dùng mục tiêu làm T), kịch bản đã
 * lưu, nhắc đáo hạn. Không tính lãi ở đây (tính bằng action theo đầu vào nháp). Không ghi DB.
 */
export async function getSavingsOverview(): Promise<SavingsOverviewVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const [settings, tables, scenarios, reminders, counts, goals] = await Promise.all([
    settingsRepo.readSettings(db),
    savingsRepo.listRateTables(db),
    savingsRepo.listScenarios(db),
    savingsRepo.listReminders(db),
    savingsRepo.countReminders(db),
    goalOptions(),
  ]);
  const currency = settings?.currency ?? settingsRepo.DEFAULT_SETTINGS.currency;
  const ctx = {
    tables: new Map(tables.map((t) => [t.table.id, { updatedAt: t.table.updatedAt }])),
    goals: new Map(goals.map((g) => [g.id, g.name])),
    reminderCounts: counts,
    currency,
  };
  return {
    today,
    currency,
    rateTables: tables.map(rateTableVM),
    goals,
    scenarios: scenarios.map((s) => scenarioSummaryVM(s, ctx)),
    reminders: reminders.map((r) => reminderVM(r, today)),
    defaultTaxKind: defaultSavingsTaxProfile(currency),
  };
}

/** Kịch bản đã lưu, đúng số và giả định lúc lưu (không tính lại). Không có → NOT_FOUND. */
export async function getSavingsScenario(params: { id: string }): Promise<SavingsScenarioDetailVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const row = await savingsRepo.getScenario(db, String(params.id ?? ""));
  const [settings, tables, reminders, goals] = await Promise.all([
    settingsRepo.readSettings(db),
    savingsRepo.listRateTables(db),
    savingsRepo.listReminders(db, row.id),
    goalOptions(),
  ]);
  const summary = scenarioSummaryVM(row, {
    tables: new Map(tables.map((t) => [t.table.id, { updatedAt: t.table.updatedAt }])),
    goals: new Map(goals.map((g) => [g.id, g.name])),
    reminderCounts: new Map([[row.id, reminders.length]]),
    currency: settings?.currency ?? settingsRepo.DEFAULT_SETTINGS.currency,
  });
  return {
    ...summary,
    result: JSON.parse(row.resultJson) as SavingsCalcVM,
    reminders: reminders.map((r) => reminderVM(r, today)),
  };
}
