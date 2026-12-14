import type { Metadata } from "next";
import { SavingsAdviceHint } from "@/components/advisor/page-hints";
import { CalculatorView } from "@/components/savings/calculator-view";
import { planAllocation } from "@/server/actions/advisor";
import { getAdvisorHint } from "@/server/queries/advisor";
import { calculateSavings, solveSavings } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Máy tính" };

export default async function SavingsCalculatorPage() {
  await requireOwner();
  const [overview, hint] = await Promise.all([getSavingsOverview(), getAdvisorHint()]);
  // D26/D25b: gắn máy tính lãi với phương án phân bổ hiện tại (số tiết kiệm mỗi kỳ, "nếu…").
  const plan = hint.plan;
  return (
    <div className="flex flex-col gap-5">
      <SavingsAdviceHint plan={plan} planAction={planAllocation} />
      <CalculatorView
        overview={overview}
        actions={{ calculate: calculateSavings, solve: solveSavings }}
      />
    </div>
  );
}
