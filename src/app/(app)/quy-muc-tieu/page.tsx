import type { Metadata } from "next";
import { GoalsListView } from "@/components/goals/goals-view";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import { createGoal, updateGoal } from "@/server/actions/goals";
import { requireOwner } from "@/server/auth/require-owner";
import { getGoalsList } from "@/server/queries/goals";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quỹ mục tiêu" };

export default async function GoalsPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [sp, ctx] = await Promise.all([searchParams, getPageContext()]);
  const vm = await getGoalsList({ filter: sp.loc === "da-luu-tru" ? "archived" : "active" });
  return <GoalsListView vm={vm} today={ctx.today} actions={{ createGoal, updateGoal }} />;
}
