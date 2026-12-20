import type { Metadata } from "next";
import { RemittanceView } from "@/components/tools/remittance-view";
import { refreshFxRate, updateRemittanceSettings } from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getRemittance } from "@/server/queries/tools";
import { getAutomation } from "@/server/queries/automation";
import { RemitHint } from "@/components/home/automation-panel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Gửi tiền về nhà" };

/** D38: tổng gửi về nhà và tỷ giá JPY→VND. */
export default async function RemittancePage() {
  await requireOwner();
  const [vm, automation] = await Promise.all([
    getRemittance(),
    getAutomation().catch((error: unknown) => {
      if (error && typeof error === "object" && "digest" in error) throw error;
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-5">
      {/* D51 · D5: số tiền gửi an toàn (luôn hiện ở trang này khi bật, kể cả lúc tỷ giá thường). */}
      {automation?.remittance ? <RemitHint r={automation.remittance} showLink={false} /> : null}
      <RemittanceView vm={vm} actions={{ updateRemittanceSettings, refreshFxRate }} />
    </div>
  );
}
