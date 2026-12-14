import type { Metadata } from "next";
import { SetupWizard } from "@/components/onboarding/setup-wizard";
import { setCardSchedule } from "@/server/actions/cards";
import { createRecurringRule } from "@/server/actions/recurring";
import { completeOnboarding } from "@/server/actions/settings";
import { requireOwner } from "@/server/auth/require-owner";
import { getAppStatus } from "@/server/queries/settings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Chào mừng" };

export default async function WelcomePage() {
  await requireOwner();
  const status = await getAppStatus();
  return (
    <SetupWizard
      key={status.moneyEpoch}
      moneyEpoch={status.moneyEpoch}
      initialCurrency={status.currency}
      today={status.today}
      alreadyCompleted={status.onboardingCompleted}
      completeOnboarding={completeOnboarding}
      createRecurringRule={createRecurringRule}
      setCardSchedule={setCardSchedule}
    />
  );
}
