import type { Metadata } from "next";
import { SavingsPoolView } from "@/components/savings/pool-view";
import { defaultSavingsTaxProfile } from "@/domain/money";
import {
  adjustSavings,
  closeSavingsBook,
  deleteSavingsBook,
  emergencyWithdraw,
  openSavingsBook,
} from "@/server/actions/savings-pool";
import { requireOwner } from "@/server/auth/require-owner";
import { getAppStatus } from "@/server/queries/settings";
import { getSavingsPool } from "@/server/queries/savings-pool";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm" };

/** D33: Tổng tiết kiệm đang có, cách tính, sổ gửi ngân hàng và điều chỉnh tay. */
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
        emergencyWithdraw,
      }}
    />
  );
}
