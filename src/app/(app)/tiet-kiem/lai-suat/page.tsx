import type { Metadata } from "next";
import { RatesView } from "@/components/savings/rates-view";
import { deleteSavingsRateTable, upsertSavingsRateTable } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Lãi suất" };

export default async function SavingsRatesPage() {
  await requireOwner();
  const overview = await getSavingsOverview();
  return (
    <RatesView
      overview={overview}
      actions={{ upsert: upsertSavingsRateTable, remove: deleteSavingsRateTable }}
    />
  );
}
