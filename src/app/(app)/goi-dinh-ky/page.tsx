import type { Metadata } from "next";
import { SubscriptionsView } from "@/components/tools/subscriptions-view";
import { addSubscriptionToRecurring, dismissSubscription } from "@/server/actions/tools";
import { changeRecurringAmount } from "@/server/actions/recurring";
import { requireOwner } from "@/server/auth/require-owner";
import { getSubscriptions } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "サブスク" };

/** D38: khoản chi định kỳ tự phát hiện. */
export default async function SubscriptionsPage() {
  await requireOwner();
  const vm = await getSubscriptions();
  return (
    <SubscriptionsView
      vm={vm}
      actions={{ dismissSubscription, addSubscriptionToRecurring, changeRecurringAmount }}
    />
  );
}
