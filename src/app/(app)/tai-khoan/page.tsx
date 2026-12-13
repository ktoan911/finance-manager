import type { Metadata } from "next";
import { AccountsView } from "@/components/accounts/accounts-view";
import { archiveAccount, createAccount, updateAccount } from "@/server/actions/accounts";
import { requireOwner } from "@/server/auth/require-owner";
import { getAccounts } from "@/server/queries/accounts";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tài khoản" };

export default async function AccountsPage() {
  await requireOwner();
  const vm = await getAccounts();
  return <AccountsView vm={vm} actions={{ createAccount, updateAccount, archiveAccount }} />;
}
