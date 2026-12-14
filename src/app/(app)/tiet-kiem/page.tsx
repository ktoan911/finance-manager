import type { Metadata } from "next";
import { SavingsAdviceHint } from "@/components/advisor/page-hints";
import { CalculatorView } from "@/components/savings/calculator-view";
import { planAllocation } from "@/server/actions/advisor-bridge";
import { getLatestMonthlyReview } from "@/server/advisor-bridge";
import { calculateSavings, solveSavings } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Máy tính" };

export default async function SavingsCalculatorPage() {
  await requireOwner();
  const [overview, review] = await Promise.all([getSavingsOverview(), getLatestMonthlyReview()]);
  // D26: gắn máy tính lãi với phương án phân bổ (số tiết kiệm mỗi kỳ, "muốn có T sau H kỳ").
  const plan = review?.plans.find((p) => p.variant === "balanced") ?? null;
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
