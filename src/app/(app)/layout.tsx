import { redirect } from "next/navigation";
import { CurrencyProvider } from "@/components/providers/currency-provider";
import { AppShell } from "@/components/shell/app-shell";
import {
  createTransaction,
  createTransfer,
  updateTransaction,
  updateTransfer,
} from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

export const dynamic = "force-dynamic";

/** Nhóm trang tài chính: chỉ chủ sở hữu (D8); chưa thiết lập → /chao-mung. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireOwner();
  const status = await getAppStatus();
  if (!status.onboardingCompleted) redirect("/chao-mung");
  const options = await getFormOptions();
  return (
    <CurrencyProvider
      key={status.moneyEpoch}
      currency={status.currency}
      moneyEpoch={status.moneyEpoch}
    >
      <AppShell
        today={status.today}
        accounts={options.accounts}
        categories={options.categories}
        actions={{ createTransaction, createTransfer, updateTransaction, updateTransfer }}
      >
        {children}
      </AppShell>
    </CurrencyProvider>
  );
}
