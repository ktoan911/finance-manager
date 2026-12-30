import type { Metadata } from "next";
import { CashflowView, type CashflowTab } from "@/components/cashflow/cashflow-view";
import { buildPlanContext, type PlanSourceFilter } from "@/components/cashflow/plan-sources";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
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
  recordRecurringOccurrence,
  restoreOccurrence,
  resumeRecurringRule,
  setRecurringAutoRecord,
  skipOccurrence,
  updateRecurringSeries,
} from "@/server/actions/recurring";
import { savePlannedPurchase, simulatePurchase } from "@/server/actions/simulation";
import { createTransaction } from "@/server/actions/transactions";
import { requireOwner } from "@/server/auth/require-owner";
import { getCashflow, getPeriodFlow } from "@/server/queries/cashflow";
import { getRecurringList } from "@/server/queries/recurring";
import { getFormOptions } from "@/server/queries/reference";
import { findMatchCandidates, previewSeriesChangeAction } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dòng tiền" };

const TABS: readonly CashflowTab[] = ["thang-nay", "ke-hoach", "dinh-ky"];
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function CashflowPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const tabParam = one(params.tab);
  const tab: CashflowTab = TABS.includes(tabParam as CashflowTab)
    ? (tabParam as CashflowTab)
    : "thang-nay";
  const { filter, range } = resolvePageFilter(params, ctx);
  const [vm, options, recurring, flow] = await Promise.all([
    getCashflow({ time: filter }),
    getFormOptions(),
    getRecurringList({ time: filter }),
    tab === "thang-nay" ? getPeriodFlow() : null,
  ]);
  const plan = buildPlanContext(vm, recurring);
  // FE-6: khoảng hiển thị lấy từ backend (đầu khoảng lịch sử, cuối = neo kỳ sau) khi có.
  const viewRange =
    vm.historyNav && filter.kind !== "custom"
      ? { start: vm.historyRange.start, endExclusive: vm.historyNav.nextAnchor }
      : range;
  const source = one(params.nguon);
  return (
    <CashflowView
      tab={tab}
      vm={vm}
      flow={flow}
      options={options}
      plan={plan}
      recurring={recurring}
      recurringRange={{ ...viewRange, label: fmtRange(viewRange, ctx.today) }}
      payDay={ctx.payDay}
      cardsWithSchedule={[...new Set((vm.cardPayments ?? []).map((c) => c.card.id))]}
      initialSource={
        source === "manual" || source === "recurring" || source === "card"
          ? source
          : ("all" satisfies PlanSourceFilter)
      }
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
          setRecurringAutoRecord,
          recordRecurringOccurrence,
        },
      }}
      filter={
        <TimeFilterBar
          filter={filter}
          range={viewRange}
          today={ctx.today}
          payDay={ctx.payDay}
          nav={vm.historyNav}
        />
      }
    />
  );
}
