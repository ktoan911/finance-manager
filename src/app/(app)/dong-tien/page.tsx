import type { Metadata } from "next";
import { CashflowView, type CashflowTab } from "@/components/cashflow/cashflow-view";
import { buildPlanContext, type PlanSourceFilter } from "@/components/cashflow/plan-sources";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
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
import { getCashflow } from "@/server/queries/cashflow";
import { getAutomation } from "@/server/queries/automation";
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
  const tab: CashflowTab = TABS.includes(tabParam as CashflowTab)
    ? (tabParam as CashflowTab)
    : "du-bao";
  const { filter, range } = resolvePageFilter(params, ctx);
  const [vm, options, recurring, automation] = await Promise.all([
    getCashflow({ time: filter }),
    getFormOptions(),
    getRecurringList({ time: filter }),
    getAutomation().catch((error: unknown) => {
      if (error && typeof error === "object" && "digest" in error) throw error;
      return null;
    }),
  ]);
  const plan = buildPlanContext(vm, recurring);
  // FE-6: khoảng hiển thị lấy từ backend (đầu khoảng lịch sử, cuối = neo kỳ sau) khi có.
  const viewRange =
    vm.historyNav && filter.kind !== "custom"
      ? { start: vm.historyRange.start, endExclusive: vm.historyNav.nextAnchor }
      : range;
  const day = one(params.ngay);
  const source = one(params.nguon);
  return (
    <CashflowView
      tab={tab}
      vm={vm}
      debitWarnings={automation?.debitWarnings ?? []}
      options={options}
      plan={plan}
      recurring={recurring}
      recurringRange={{ ...viewRange, label: fmtRange(viewRange, ctx.today) }}
      payDay={ctx.payDay}
      cardsWithSchedule={[...new Set((vm.cardPayments ?? []).map((c) => c.card.id))]}
      initialDay={isLocalDate(day) ? day : null}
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
