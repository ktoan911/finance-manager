import type { Metadata } from "next";
import { ChevronLeft } from "lucide-react";
import { AlertsView } from "@/components/alerts/alerts-view";
import { TextLink } from "@/components/common/text-link";
import { RulesAlertsTabs } from "@/components/rules/settings-tabs";
import { PageHeader } from "@/components/shell/page-header";
import { getPageContext } from "@/lib/ui/page-context";
import {
  createAlertThreshold,
  deleteAlertThreshold,
  dismissAlert,
  restoreAlert,
  updateAlertThreshold,
} from "@/server/actions/rules";
import { requireOwner } from "@/server/auth/require-owner";
import { getFormOptions } from "@/server/queries/reference";
import { getAlerts } from "@/server/queries/rules";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cảnh báo theo ngưỡng" };

export default async function AlertsPage() {
  await requireOwner();
  const [vm, options, ctx] = await Promise.all([getAlerts(), getFormOptions(), getPageContext()]);
  return (
    <div className="flex flex-col gap-5">
      <TextLink href="/cai-dat" className="self-start">
        <ChevronLeft aria-hidden="true" className="size-4" />
        Về Cài đặt
      </TextLink>
      <PageHeader title="Danh mục và cảnh báo" showAdd={false} />
      <RulesAlertsTabs current="alerts" />
      <AlertsView
        alerts={vm.alerts}
        thresholds={vm.thresholds}
        categories={options.categories}
        modeLabel={ctx.budgetMode === "calendar_month" ? "theo tháng" : "theo kỳ lương"}
        actions={{
          createAlertThreshold,
          updateAlertThreshold,
          deleteAlertThreshold,
          dismissAlert,
          restoreAlert,
        }}
      />
    </div>
  );
}
