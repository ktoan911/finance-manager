import "server-only";
/** STUB frontend Đợt 2: lịch thẻ và kỳ sao kê từ fixture (`src/fixtures/ui-wave2.ts`). */
import type {
  CardOverviewVM,
  CardStatementVM,
} from "@/contracts/wave2";
import { buildFixture } from "@/fixtures";
import { fixtureCardOverviewVM, fixtureCardStatementVM } from "@/fixtures/ui-wave2";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

/** `null` khi tài khoản không tồn tại hoặc không phải thẻ tín dụng. */
export async function getCardOverview(params: { accountId: string }): Promise<CardOverviewVM | null> {
  await requireOwner();
  return fixtureCardOverviewVM(buildFixture(getToday()), params.accountId);
}

export async function getCardStatement(params: {
  accountId: string;
  closeDate: string;
}): Promise<CardStatementVM | null> {
  await requireOwner();
  return fixtureCardStatementVM(buildFixture(getToday()), params.accountId, params.closeDate);
}
