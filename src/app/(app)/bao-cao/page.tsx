import type { Metadata } from "next";
import { ReportView } from "@/components/reports/report-view";
import { readReportState, toReportQuery } from "@/components/reports/report-params";
import { PageHeader } from "@/components/shell/page-header";
import { TimeFilterBar } from "@/components/time-filter/time-filter-bar";
import { getPageContext, resolvePageFilter, type PageSearchParams } from "@/lib/ui/page-context";
import { requireOwner } from "@/server/auth/require-owner";
import { getFormOptions } from "@/server/queries/reference";
import { getComparisonReport, getNetWorth } from "@/server/queries/reports";
import { NetWorthCard } from "@/components/reports/net-worth-card";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Báo cáo" };

const REPORT_KINDS = ["week", "payPeriod", "month", "quarter", "year"] as const;

/** Báo cáo so sánh (wave3-spec §1): mọi trạng thái nằm trên URL để quay lại giữ nguyên. */
export default async function ReportsPage({ searchParams }: { searchParams: PageSearchParams }) {
  await requireOwner();
  const [params, ctx] = await Promise.all([searchParams, getPageContext()]);
  const { filter } = resolvePageFilter(params, ctx, REPORT_KINDS);
  const state = readReportState(params, filter);
  const [vm, options, netWorth] = await Promise.all([
    getComparisonReport(toReportQuery(state)),
    getFormOptions(),
    // D55: lỗi phần tài sản ròng không chặn báo cáo.
    getNetWorth().catch((error: unknown) => {
      console.error("[net-worth]", error instanceof Error ? error.message : error);
      return null;
    }),
  ]);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Báo cáo" />
      {netWorth ? <NetWorthCard vm={netWorth} /> : null}
      <TimeFilterBar
        filter={filter}
        range={{ start: vm.range.start, endExclusive: vm.range.endExclusive }}
        today={ctx.today}
        payDay={ctx.payDay}
        kinds={REPORT_KINDS}
      />
      <ReportView
        vm={vm}
        state={state}
        today={ctx.today}
        accounts={options.accounts}
        categories={options.categories}
      />
    </div>
  );
}
