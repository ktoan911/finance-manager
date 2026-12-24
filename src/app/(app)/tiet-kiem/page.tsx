import type { Metadata } from "next";
import { SavingsPoolView } from "@/components/savings/pool-view";
import { defaultSavingsTaxProfile } from "@/domain/money";
import {
  adjustSavings,
  closeSavingsBook,
  deleteSavingsBook,
  emergencyWithdraw,
  renewSavingsBook,
  linkSavingsAdjustment,
  openSavingsBook,
} from "@/server/actions/savings-pool";
import { requireOwner } from "@/server/auth/require-owner";
import { getAppStatus } from "@/server/queries/settings";
import { getSavingsPool } from "@/server/queries/savings-pool";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm" };

/** D33/D44: Tiết kiệm tự do đang có, cách tính, sổ gửi ngân hàng và bổ sung qua tài khoản. */
export default async function SavingsPoolPage() {
  await requireOwner();
  const [vm, status] = await Promise.all([getSavingsPool(), getAppStatus()]);
  return (
    <SavingsPoolView
      vm={vm}
      defaultTax={defaultSavingsTaxProfile(status.currency)}
      actions={{
        openSavingsBook,
        closeSavingsBook,
        deleteSavingsBook,
        adjustSavings,
        linkSavingsAdjustment,
        emergencyWithdraw,
        renewSavingsBook,
      }}
    />
  );
}
