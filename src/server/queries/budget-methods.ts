import "server-only";
import type { BudgetPeriodRefVM } from "@/contracts";
import { BUDGET_METHODS, type BudgetMethodConfigVM, type IncomeBasisVM } from "@/contracts/wave2";
import { getDb } from "@/db/client";
import { isLocalDate } from "@/domain/dates";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import {
  configVM,
  incomeBasisVM,
  loadMethodConfigs,
  loadTemplateContext,
} from "@/server/repo/budget-methods";
import { budgetPeriodRefVM } from "@/server/repo/views";

/** Cấu hình mọi phương pháp (đã lưu hoặc mặc định) kèm thu nhập cơ sở D13.2 của kỳ. */
export interface BudgetMethodSettingsVM {
  period: BudgetPeriodRefVM;
  income: IncomeBasisVM;
  /** Một dòng cho mỗi phương pháp, theo thứ tự `BUDGET_METHODS`. */
  configs: BudgetMethodConfigVM[];
}

/** Trang "Mẫu ngân sách": kỳ chứa `periodStart` (bỏ trống/sai → kỳ hiện tại). Không ghi gì. */
export async function getBudgetMethodConfig(
  params: { periodStart?: string } = {},
): Promise<BudgetMethodSettingsVM> {
  await requireOwner();
  const db = await getDb();
  const today = getToday();
  const anchor = isLocalDate(params.periodStart) ? params.periodStart : today;
  const ctx = await loadTemplateContext(db, anchor);
  const stored = await loadMethodConfigs(db);
  return {
    period: budgetPeriodRefVM(ctx.ds, ctx.period, today),
    income: incomeBasisVM(ctx.income),
    configs: BUDGET_METHODS.map((m) => configVM(m, stored.get(m), ctx.state)),
  };
}
