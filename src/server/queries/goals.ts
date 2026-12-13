import "server-only";
/** STUB frontend Đợt 2: quỹ mục tiêu từ fixture (`src/fixtures/ui-wave2.ts`). */
import type {
  GoalDetailVM,
  GoalsListVM,
} from "@/contracts/wave2";
import { buildFixture } from "@/fixtures";
import { fixtureGoalDetailVM, fixtureGoalsListVM } from "@/fixtures/ui-wave2";
import { requireOwner } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";

export async function getGoalsList(
  params: { filter?: "active" | "archived" } = {},
): Promise<GoalsListVM> {
  await requireOwner();
  return fixtureGoalsListVM(buildFixture(getToday()), params.filter ?? "active");
}

/** `null` khi không có quỹ. */
export async function getGoalDetail(params: { goalId: string }): Promise<GoalDetailVM | null> {
  await requireOwner();
  return fixtureGoalDetailVM(buildFixture(getToday()), params.goalId);
}
