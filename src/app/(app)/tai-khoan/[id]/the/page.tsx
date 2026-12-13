import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CardView } from "@/components/cards/card-view";
import type { CardOverviewVM } from "@/contracts/wave2";
import { AppError } from "@/contracts";
import { getPageContext, type PageSearchParams } from "@/lib/ui/page-context";
import {
  linkStatementPlannedItem,
  overrideStatementDueDate,
  setCardSchedule,
} from "@/server/actions/cards";
import { matchPlannedItem, unmatchPlannedItem } from "@/server/actions/planned";
import { createTransfer } from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { getCardOverview } from "@/server/queries/cards";
import { getCashflow } from "@/server/queries/cashflow";
import { getFormOptions } from "@/server/queries/reference";
import { listTransactions } from "@/server/queries/transactions";
import { findMatchCandidates } from "../../../dong-tien/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Thẻ tín dụng" };

export default async function CardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: PageSearchParams;
}) {
  await requireOwner();
  const [{ id }, sp, ctx] = await Promise.all([params, searchParams, getPageContext()]);
  let overview: CardOverviewVM;
  try {
    overview = await getCardOverview({ accountId: decodeURIComponent(id) });
  } catch (error) {
    if (error instanceof AppError && (error.code === "NOT_FOUND" || error.code === "VALIDATION"))
      notFound();
    throw error;
  }
  const ky = typeof sp.ky === "string" ? sp.ky : null;
  const periods = overview.statements.filter((s) => s.closeDate !== null);
  const st =
    (ky ? periods.find((s) => s.key === ky) : undefined) ??
    periods.find((s) => !s.closed) ??
    periods[periods.length - 1];
  const [options, charges, cashflow] = await Promise.all([
    getFormOptions(),
    st?.range
      ? listTransactions({
          accountId: overview.card.id,
          time: { kind: "custom", start: st.range.start, endExclusive: st.range.endExclusive },
          pageSize: 200,
        })
      : Promise.resolve(null),
    getCashflow(),
  ]);
  const statementPlanIds = new Set(
    overview.statements.map((s) => s.plannedItem?.id).filter(Boolean),
  );
  const plannedCandidates = cashflow.plannedItems.filter(
    (p) =>
      p.direction === "out" &&
      p.account.id === overview.schedule?.paymentAccount.id &&
      !statementPlanIds.has(p.id),
  );
  return (
    <CardView
      overview={overview}
      selectedKey={st?.key ?? null}
      charges={(charges?.items ?? []).filter((t) => t.type === "expense" || t.type === "refund")}
      plannedCandidates={plannedCandidates}
      accounts={options.accounts}
      today={ctx.today}
      actions={{
        setCardSchedule,
        overrideStatementDueDate,
        linkStatementPlannedItem,
        createTransfer,
        findMatchCandidates,
        matchPlannedItem,
        unmatchPlannedItem,
      }}
    />
  );
}
