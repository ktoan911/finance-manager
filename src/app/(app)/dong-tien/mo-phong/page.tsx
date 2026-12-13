import type { Metadata } from "next";
import { SimulationScreen } from "@/components/simulation/simulation-panel";
import { getPageContext } from "@/lib/ui/page-context";
import { savePlannedPurchase, simulatePurchase } from "@/server/actions/simulation";
import { createTransaction } from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { getCashflow } from "@/server/queries/cashflow";
import { getFormOptions } from "@/server/queries/reference";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nếu mua món này?" };

/** Màn hình mô phỏng riêng (mobile); desktop dùng ngăn bên trong /dong-tien. */
export default async function SimulationPage() {
  await requireOwner();
  const [ctx, options, cashflow] = await Promise.all([
    getPageContext(),
    getFormOptions(),
    getCashflow(),
  ]);
  return (
    <SimulationScreen
      today={ctx.today}
      nextPayday={cashflow.nextPayday}
      accounts={options.accounts}
      categories={options.categories}
      cardsWithSchedule={[...new Set((cashflow.cardPayments ?? []).map((c) => c.card.id))]}
      actions={{ simulatePurchase, savePlannedPurchase, createTransaction }}
    />
  );
}
