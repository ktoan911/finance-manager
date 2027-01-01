import { redirect } from "next/navigation";
import { CurrencyProvider } from "@/components/providers/currency-provider";
import { PreferencesProvider } from "@/components/providers/preferences-provider";
import { EmergencyReasonProvider } from "@/components/providers/emergency-reason-provider";
import { AppShell } from "@/components/shell/app-shell";
import {
  createTransaction,
  createTransfer,
  updateTransaction,
  updateTransfer,
} from "@/server/actions/transactions";
import { askAssistant, executeAssistantProposal } from "@/server/actions/assistant";
import { adjustBudget, transferBudget } from "@/server/actions/budget";
import { undoAdvisorAction } from "@/server/actions/advisor";
import { syncDueRecurring } from "@/server/actions/recurring";
import { requireOwner } from "@/server/auth/require-owner";
import { isAiEnabled } from "@/server/ai/provider";
import { setPreference } from "@/server/actions/preferences";
import { getServerEnv } from "@/server/env";
import { getUnreadInsightCount } from "@/server/queries/insights";
import { getPreferences } from "@/server/queries/preferences";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

export const dynamic = "force-dynamic";

/** Nhóm trang tài chính: chỉ chủ sở hữu (D8); chưa thiết lập → /chao-mung. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const status = await getAppStatus();
  if (!status.onboardingCompleted) redirect("/chao-mung");
  const [options, preferences, unreadInsights] = await Promise.all([
    getFormOptions(),
    getPreferences(),
    getUnreadInsightCount(),
  ]);
  return (
    <CurrencyProvider currency={status.currency} moneyEpoch={status.moneyEpoch}>
      <PreferencesProvider initial={preferences} save={setPreference}>
        <EmergencyReasonProvider>
          <AppShell
            today={status.today}
            accounts={options.accounts}
            categories={options.categories}
            actions={{
              createTransaction,
              createTransfer,
              updateTransaction,
              updateTransfer,
              transferBudget,
              adjustBudget,
            }}
            undoAdvisorAction={undoAdvisorAction}
            syncDueRecurring={syncDueRecurring}
            navBadges={{ "/thong-bao": unreadInsights }}
            assistant={{
              ask: askAssistant,
              execute: executeAssistantProposal,
              enabled: isAiEnabled(getServerEnv()),
            }}
          >
            {children}
          </AppShell>
        </EmergencyReasonProvider>
      </PreferencesProvider>
    </CurrencyProvider>
  );
}
