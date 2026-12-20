import type { Metadata } from "next";
import { RemittanceView } from "@/components/tools/remittance-view";
import {
  backfillFxHistory,
  explainRemittance,
  refreshFxRate,
  updateRemittanceSettings,
} from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getRemittance } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Gửi tiền về nhà" };

/** D38: tổng gửi về nhà và tỷ giá JPY→VND. D52: gợi ý khi nào gửi, gửi bao nhiêu. */
export default async function RemittancePage() {
  await requireOwner();
  const vm = await getRemittance();
  return (
    <RemittanceView
      vm={vm}
      actions={{ updateRemittanceSettings, refreshFxRate, backfillFxHistory, explainRemittance }}
    />
  );
}
