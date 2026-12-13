import type { Metadata } from "next";
import { CompareView } from "@/components/savings/compare-view";
import { calculateSavings, saveSavingsScenario, solveSavings } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview, getSavingsScenario } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · So sánh" };

export default async function SavingsComparePage({
  searchParams,
}: {
  searchParams: Promise<{ "kich-ban"?: string }>;
}) {
  await requireOwner();
  const sp = await searchParams;
  const [overview, saved] = await Promise.all([
    getSavingsOverview(),
    sp["kich-ban"] ? getSavingsScenario({ id: sp["kich-ban"] }).catch(() => null) : null,
  ]);
  return (
    <CompareView
      overview={overview}
      saved={saved}
      actions={{ calculate: calculateSavings, solve: solveSavings, save: saveSavingsScenario }}
    />
  );
}
