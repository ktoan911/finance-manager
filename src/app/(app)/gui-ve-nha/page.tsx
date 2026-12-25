import type { Metadata } from "next";
import { RemittanceView } from "@/components/tools/remittance-view";
import {
  backfillFxHistory,
  evaluateRemitSend,
  explainRemittance,
  recordRemitDetails,
  recordRemittance,
  refreshFxRate,
  sendRemittance,
  updateRemittanceSettings,
} from "@/server/actions/tools";
import { setSavingsBookTerms } from "@/server/actions/savings-pool";
import { requireOwner } from "@/server/auth/require-owner";
import { getRemittance } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
/** D52/D53: AI diễn giải và tải bù tỷ giá có thể mất vài chục giây. */
export const maxDuration = 60;
export const metadata: Metadata = { title: "Gửi tiền về nhà" };

/** D38: tổng gửi về nhà và tỷ giá JPY→VND. D52: gợi ý khi nào gửi, gửi bao nhiêu. */
export default async function RemittancePage() {
  await requireOwner();
  const vm = await getRemittance();
  return (
    <RemittanceView
      vm={vm}
      actions={{
        updateRemittanceSettings,
        refreshFxRate,
        backfillFxHistory,
        explainRemittance,
        evaluateRemitSend,
        recordRemitDetails,
        recordRemittance,
        sendRemittance,
        setSavingsBookTerms,
      }}
    />
  );
}
