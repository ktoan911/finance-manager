/**
 * Xóa dữ liệu các bảng Đợt 2/3 (gọi đầu `deleteBusinessData`, trước bảng Đợt 1 vì chúng tham chiếu
 * tài khoản, danh mục, giao dịch, kế hoạch và movement).
 */
import { isNotNull } from "drizzle-orm";
import * as imp from "@/db/import-schema";
import * as plan from "@/db/planning-schema";
import type { Executor } from "./executor";

export async function deleteWave23Data(ex: Executor): Promise<void> {
  // Đợt 3
  await ex.delete(imp.restoreRuns);
  await ex.delete(imp.reconciliations);
  await ex.delete(imp.refundLinks);
  await ex.delete(imp.reimbursementLinks);
  await ex.delete(imp.costShareParticipants);
  await ex.delete(imp.costShares);
  await ex.delete(imp.people);
  await ex.delete(imp.alertEvents);
  await ex.delete(imp.alertThresholds);
  await ex.delete(imp.importRows);
  await ex.delete(imp.importBatches);
  await ex.delete(imp.importProfiles);
  await ex.delete(imp.categoryRules);
  // Đợt 2
  await ex.delete(plan.plannedMatchEvents);
  await ex.delete(plan.periodReflections);
  await ex.delete(plan.budgetTemplateApplicationItems);
  await ex.delete(plan.budgetTemplateApplications);
  await ex.delete(plan.budgetMethodConfigs);
  await ex.delete(plan.goalSpendings);
  await ex.delete(plan.cardPaymentAllocations);
  await ex.delete(plan.cardStatements);
  await ex.delete(plan.cardSchedules);
  await ex.delete(plan.recurringOccurrences);
  await ex.delete(plan.recurrenceExceptions);
  await ex.delete(plan.recurringRulePauses);
  // Luật mới trỏ về luật cũ (supersedes): gỡ tham chiếu trước khi xóa.
  await ex
    .update(plan.recurringRules)
    .set({ supersedesRuleId: null })
    .where(isNotNull(plan.recurringRules.supersedesRuleId));
  await ex.delete(plan.recurringRules);
}
