import type { Metadata } from "next";
import { CashflowView } from "@/components/cashflow/cashflow-view";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { addDays } from "@/domain/dates";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import {
  cancelPlannedItem,
  createPlannedItem,
  matchPlannedItem,
  updatePlannedItem,
} from "@/server/actions/planned";
import { requireOwner } from "@/server/auth/require-owner";
import { getCashflow } from "@/server/queries/cashflow";
import { getFormOptions } from "@/server/queries/reference";
import { listTransactions } from "@/server/queries/transactions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Dòng tiền" };

export default async function CashflowPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const { filter, range } = resolvePageFilter(params, ctx);
  const [vm, options, recent] = await Promise.all([
    getCashflow({ time: filter }),
    getFormOptions(),
    // Ứng viên để khớp kế hoạch với giao dịch thực tế (45 ngày gần đây).
    listTransactions({
      time: { kind: "custom", start: addDays(ctx.today, -45), endExclusive: addDays(ctx.today, 1) },
      pageSize: 200,
    }),
  ]);
  return (
    <CashflowView
      vm={vm}
      options={options}
      candidates={recent.items}
      range={range}
      actions={{ createPlannedItem, updatePlannedItem, cancelPlannedItem, matchPlannedItem }}
      filter={<TimeFilterBar filter={filter} range={range} today={ctx.today} payDay={ctx.payDay} />}
    />
  );
}
