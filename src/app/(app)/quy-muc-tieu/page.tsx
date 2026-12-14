import type { Metadata } from "next";
import { GoalsAdviceHint } from "@/components/advisor/page-hints";
import { GoalsListView } from "@/components/goals/goals-view";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import { createGoal, updateGoal } from "@/server/actions/goals";
import { listJars, transferBetweenJars, undoJarTransfer } from "@/server/actions/jars";
import { getLatestMonthlyReview } from "@/server/queries/advisor";
import { requireOwner } from "@/server/auth/require-owner";
import { getGoalsList } from "@/server/queries/goals";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quỹ mục tiêu" };

export default async function GoalsPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [sp, ctx] = await Promise.all([searchParams, getPageContext()]);
  const archived = sp.loc === "da-luu-tru";
  const [vm, review] = await Promise.all([
    getGoalsList({ filter: archived ? "archived" : "active" }),
    getLatestMonthlyReview(),
  ]);
  // D26: cần nạp mỗi kỳ để kịp hạn, theo phương án Cân bằng (chỉ ở danh sách quỹ đang dùng).
  const advice = archived ? null : (review?.plans.find((p) => p.variant === "balanced") ?? null);
  return (
    <GoalsListView
      vm={vm}
      today={ctx.today}
      actions={{ createGoal, updateGoal }}
      jarActions={{ listJars, transferBetweenJars, undoJarTransfer }}
      hint={advice ? <GoalsAdviceHint plan={advice} /> : null}
    />
  );
}
