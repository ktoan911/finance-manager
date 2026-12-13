import type { Metadata } from "next";
import { MaturityView } from "@/components/savings/maturity-view";
import { createSavingsReminder, deleteSavingsReminder } from "@/server/actions/savings";
import { requireOwner } from "@/server/auth/require-owner";
import { getSavingsOverview, getSavingsScenario } from "@/server/queries/savings";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tiết kiệm · Đáo hạn" };

/** `?kich-ban=<id>&chien-luoc=<key>&thang=YYYY-MM`. */
export default async function SavingsMaturityPage({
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
    <MaturityView
      overview={overview}
      saved={saved}
      actions={{ createReminder: createSavingsReminder, deleteReminder: deleteSavingsReminder }}
    />
  );
}
