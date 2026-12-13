import type { Metadata } from "next";
import { SavedView } from "@/components/savings/saved-view";
import { deleteSavingsScenario, saveSavingsScenario } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Đã lưu" };

export default async function SavingsSavedPage() {
  await requireOwner();
  const overview = await getSavingsOverview();
  return (
    <SavedView
      overview={overview}
      actions={{ save: saveSavingsScenario, remove: deleteSavingsScenario }}
    />
  );
}
