import type { Metadata } from "next";
import { InsightsView } from "@/components/insights/insights-view";
import { PushCard } from "@/components/insights/push-card";
import { catchUpInsights, generateInsightNow, markInsightsRead } from "@/server/actions/insights";
import { sendTestPush, subscribePush, unsubscribePush } from "@/server/actions/push";
import { requireOwner } from "@/server/auth/require-owner";
import { getInsights } from "@/server/queries/insights";
import { getPushStatus } from "@/server/queries/push";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Thông báo" };

/** D36: nhận xét định kỳ của AI (ngày / tuần / tháng / năm); D38: báo về điện thoại. */
export default async function InsightsPage() {
  await requireOwner();
  const [vm, push] = await Promise.all([getInsights(), getPushStatus()]);
  return (
    <InsightsView
      vm={vm}
      actions={{ catchUpInsights, generateInsightNow, markInsightsRead }}
      pushCard={
        <PushCard status={push} actions={{ subscribePush, unsubscribePush, sendTestPush }} />
      }
    />
  );
}
