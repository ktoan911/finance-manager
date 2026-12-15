import type { Metadata } from "next";
import { RemittanceView } from "@/components/tools/remittance-view";
import { refreshFxRate, updateRemittanceSettings } from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getRemittance } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Gửi tiền về nhà" };

/** D38: tổng gửi về nhà và tỷ giá JPY→VND. */
export default async function RemittancePage() {
  await requireOwner();
  const vm = await getRemittance();
  return <RemittanceView vm={vm} actions={{ updateRemittanceSettings, refreshFxRate }} />;
}
