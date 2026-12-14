import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GoalDetailView } from "@/components/goals/goals-view";
import { AppError } from "@/contracts";
import { toDateRangeVM } from "@/contracts";
import type { GoalDetailVM } from "@/contracts/wave2";
import { periodContaining } from "@/domain/dates";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import {
  archiveGoal,
  createGoal,
  holdToGoal,
  releaseFromGoal,
  updateGoal,
} from "@/server/actions/goals";
import { listJars, transferBetweenJars, undoJarTransfer } from "@/server/actions/jars";
import { requireOwner } from "@/server/auth/require-owner";
import { getGoalDetail, getGoalsList } from "@/server/queries/goals";
import { getFormOptions } from "@/server/queries/reference";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quỹ mục tiêu" };

export default async function GoalDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  await requireOwner();
  const [{ id }, sp, ctx] = await Promise.all([params, searchParams, getPageContext()]);
  let detail: GoalDetailVM;
  try {
    detail = await getGoalDetail({ goalId: decodeURIComponent(id) });
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    if (
      error instanceof Error &&
      "code" in error &&
      (error as { code?: string }).code === "NOT_FOUND"
    )
      notFound();
    throw error;
  }
  const filter = sp.loc === "da-luu-tru" || detail.goal.archived ? "archived" : "active";
  const [list, options] = await Promise.all([getGoalsList({ filter }), getFormOptions()]);
  const pctx = { payDay: ctx.payDay };
  const current = periodContaining(ctx.defaultKind, ctx.today, pctx);
  const next = periodContaining(ctx.defaultKind, current.endExclusive, pctx);
  const ref = Number(ctx.today.slice(0, 4));
  const periods = [current, next].map((p) => ({
    start: p.start,
    label: toDateRangeVM(p, ref).label,
  }));
  return (
    <GoalDetailView
      list={list}
      detail={detail}
      today={ctx.today}
      periods={periods}
      categories={options.categories}
      actions={{ createGoal, updateGoal, archiveGoal, holdToGoal, releaseFromGoal }}
      jarActions={{ listJars, transferBetweenJars, undoJarTransfer }}
    />
  );
}
