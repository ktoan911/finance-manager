import type { Metadata } from "next";
import { CalculatorView } from "@/components/savings/calculator-view";
import { calculateSavings, solveSavings } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Máy tính" };

export default async function SavingsCalculatorPage() {
  await requireOwner();
  const overview = await getSavingsOverview();
  return (
    <CalculatorView
      overview={overview}
      actions={{ calculate: calculateSavings, solve: solveSavings }}
    />
  );
}
