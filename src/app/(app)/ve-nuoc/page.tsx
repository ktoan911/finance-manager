import type { Metadata } from "next";
import { ReturnPlanView } from "@/components/tools/return-plan-view";
import { saveReturnPlan, toggleReturnChecklistItem } from "@/server/actions/tools";
import { requireOwner } from "@/server/auth/require-owner";
import { getReturnPlan } from "@/server/queries/tools";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Kế hoạch về nước" };

/** D56: ngày về, số mang về, tiền hưu trí hoàn lại, việc cần làm trước khi về. */
export default async function ReturnPlanPage() {
  await requireOwner();
  const vm = await getReturnPlan();
  return <ReturnPlanView vm={vm} actions={{ saveReturnPlan, toggleReturnChecklistItem }} />;
}
