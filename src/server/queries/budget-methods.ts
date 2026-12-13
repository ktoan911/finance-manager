import "server-only";
/** STUB frontend Đợt 2: cấu hình phương pháp ngân sách từ fixture (`src/fixtures/ui-wave2.ts`). */
import type {
  BudgetMethodConfigVM,
  IncomeBasisVM,
} from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures";
import { fixtureBudgetMethodConfigs, fixtureIncomeBasis } from "@/fixtures/ui-wave2";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

/** Cấu hình đã lưu của mọi phương pháp + nguồn thu nhập cơ sở của kỳ (D13.2). */
export interface BudgetMethodConfigListVM {
  configs: BudgetMethodConfigVM[];
  income: IncomeBasisVM;
}

export async function getBudgetMethodConfig(
  params: { periodStart?: LocalDate } = {},
): Promise<BudgetMethodConfigListVM> {
  await requireOwner();
  const fx = buildFixture(getToday());
  const start = isLocalDate(params.periodStart) ? params.periodStart : undefined;
  return { configs: fixtureBudgetMethodConfigs(fx), income: fixtureIncomeBasis(fx, start) };
}
