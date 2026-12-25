import type { Metadata } from "next";
import { VnPotView } from "@/components/tools/vn-pot-view";
import { updateRemittanceSettings } from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getVnPot } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiền ở quê" };

/** D57: cộng dồn mọi lần gửi về nhà (₫) cùng lãi theo tháng, nhắc đáo hạn. */
export default async function VnPotPage() {
  await requireOwner();
  const vm = await getVnPot();
  return <VnPotView vm={vm} actions={{ updateRemittanceSettings }} />;
}
