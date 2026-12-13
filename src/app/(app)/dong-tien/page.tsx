import type { Metadata } from "next";
import { CashflowView, type CashflowTab } from "@/components/cashflow/cashflow-view";
import { buildPlanContext, type PlanSourceFilter } from "@/components/cashflow/plan-sources";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import type { CardOverviewVM } from "@/contracts/wave2";
import { isLocalDate } from "@/domain/dates";
import { fmtRange } from "@/lib/ui/format";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import {
  cancelPlannedItem,
  createPlannedItem,
  matchPlannedItem,
  unmatchPlannedItem,
  updatePlannedItem,
} from "@/server/actions/planned";
import {
  createRecurringRule,
  endRecurringRule,
  modifyOccurrence,
  pauseRecurringRule,
  restoreOccurrence,
  resumeRecurringRule,
  skipOccurrence,
  updateRecurringSeries,
} from "@/server/actions/recurring";
import { savePlannedPurchase, simulatePurchase } from "@/server/actions/simulation";
import { createTransaction } from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { getCardOverview } from "@/server/queries/cards";
import { getCashflow } from "@/server/queries/cashflow";
import { getRecurringList } from "@/server/queries/recurring";
import { getFormOptions } from "@/server/queries/reference";
import { findMatchCandidates, previewSeriesChangeAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dòng tiền" };

const TABS: readonly CashflowTab[] = ["du-bao", "ke-hoach", "dinh-ky"];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function CashflowPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const tabParam = one(params.tab);
  const tab: CashflowTab = TABS.includes(tabParam as CashflowTab) ? (tabParam as CashflowTab) : "du-bao";
  const { filter, range } = resolvePageFilter(params, ctx);
  const [vm, options, recurring] = await Promise.all([
    getCashflow({ time: filter }),
    getFormOptions(),
    getRecurringList({ time: filter }),
  ]);
  const cardAccounts = options.accounts.filter((a) => a.type === "credit_card" && !a.archived);
  const cards = (await Promise.all(cardAccounts.map((a) => getCardOverview({ accountId: a.id })))).filter(
    (c): c is CardOverviewVM => c !== null,
  );
  const plan = buildPlanContext(vm, recurring, cards);
  const day = one(params.ngay);
  const source = one(params.nguon);
  return (
    <CashflowView
      tab={tab}
      vm={vm}
      options={options}
      plan={plan}
      recurring={recurring}
      recurringRange={{ ...range, label: fmtRange(range, ctx.today) }}
      payDay={ctx.payDay}
      cardsWithSchedule={cards.filter((c) => c.schedule !== null).map((c) => c.card.id)}
      initialDay={isLocalDate(day) ? day : null}
      initialSource={source === "manual" || source === "recurring" || source === "card" ? source : "all" satisfies PlanSourceFilter}
      initialOccurrenceKey={one(params.lan) ?? null}
      actions={{
        createPlannedItem,
        updatePlannedItem,
        cancelPlannedItem,
        matchPlannedItem,
        unmatchPlannedItem,
        findMatchCandidates,
        simulatePurchase,
        savePlannedPurchase,
        createTransaction,
        recurring: {
          createRecurringRule,
          updateRecurringSeries,
          modifyOccurrence,
          skipOccurrence,
          restoreOccurrence,
          pauseRecurringRule,
          resumeRecurringRule,
          endRecurringRule,
          previewSeriesChange: previewSeriesChangeAction,
        },
      }}
      filter={<TimeFilterBar filter={filter} range={range} today={ctx.today} payDay={ctx.payDay} />}
    />
  );
}
