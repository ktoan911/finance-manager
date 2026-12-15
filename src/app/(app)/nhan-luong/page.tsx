import type { Metadata } from "next";
import { PaydayWizard } from "@/components/payday/payday-wizard";
import { applyPayday, explainPaydayPlan, paydaySweep, planPayday } from "@/server/actions/payday";
import { requireOwner } from "@/server/auth/require-owner";
import { getPayday } from "@/server/queries/payday";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nhận lương" };

/** D39: dồn về Tiết kiệm tự do, hỏi vài câu, chia tiền cho kỳ lương mới. */
export default async function PaydayPage() {
  await requireOwner();
  const vm = await getPayday();
  return (
    <PaydayWizard vm={vm} actions={{ paydaySweep, planPayday, explainPaydayPlan, applyPayday }} />
  );
}
