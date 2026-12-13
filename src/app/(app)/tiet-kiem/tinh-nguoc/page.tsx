import type { Metadata } from "next";
import { ReverseView } from "@/components/savings/reverse-view";
import { calculateSavings, saveSavingsScenario, solveSavings } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Tính ngược" };

/** `?che-do=thoi-gian` mở "Cần bao lâu"; `?quy=<id>` dùng mục tiêu của quỹ làm T. */
export default async function SavingsReversePage() {
  await requireOwner();
  const overview = await getSavingsOverview();
  return (
    <ReverseView
      overview={overview}
      actions={{ calculate: calculateSavings, solve: solveSavings, save: saveSavingsScenario }}
    />
  );
}
