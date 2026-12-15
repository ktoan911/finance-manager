import type { Metadata } from "next";
import { InsightsView } from "@/components/insights/insights-view";
import { catchUpInsights, generateInsightNow, markInsightsRead } from "@/server/actions/insights";
import { requireOwner } from "@/server/auth/require-owner";
import { getInsights } from "@/server/queries/insights";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Thông báo" };

/** D36: nhận xét định kỳ của AI (ngày / tuần / tháng / năm). */
export default async function InsightsPage() {
  await requireOwner();
  const vm = await getInsights();
  return (
    <InsightsView vm={vm} actions={{ catchUpInsights, generateInsightNow, markInsightsRead }} />
  );
}
