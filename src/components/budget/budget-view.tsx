"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeftRight, CalendarClock, History, LockKeyhole } from "lucide-react";
import type { BudgetPeriodVM } from "@/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/shell/page-header";
import { DataCoverageNotice } from "@/components/states/data-coverage-notice";
import { Notice } from "@/components/states/notice";
import { transactionsHref } from "@/lib/ui/drilldown";
import { fmtRange } from "@/lib/ui/format";
import { JarTransferButton, type JarActions } from "@/components/jars/jar-transfer-dialog";
import type { BudgetActions } from "./budget-actions";
import {
  AdjustBudgetDialog,
  AdvanceBudgetDialog,
  BaseLimitDialog,
  TransferBudgetDialog,
  type BudgetContext,
} from "./budget-dialogs";
import {
  AdvanceSummaryLine,
  BudgetSetupPanel,
  ClosePeriodDialog,
  HistoryDialog,
  ReviewFlagBanner,
} from "./budget-panels";
import { BudgetTable, type BudgetRowAction } from "./budget-table";
import { ClosedSnapshotPanel } from "./closed-snapshot";
import { prefillInt, useAiPrefill } from "@/hooks/use-ai-prefill";

const AI_BUDGET_FORMS = ["budget"] as const;
const positive = (v: string | undefined) => {
  const n = prefillInt(v);
  return n !== undefined && n > 0 ? String(n) : undefined;
};

/** UX #14: số tiền / lý do điền sẵn từ thẻ "Mở form điền sẵn" của trợ lý. */
type AiFill = { amount?: string; reason?: string };

type OpenDialog =
  | ({ kind: "transfer"; from?: string | null; to?: string | null } & AiFill)
  | ({ kind: "advance"; categoryId: string | null } & AiFill)
  | { kind: "base"; categoryId: string }
  | ({ kind: "adjust"; categoryId?: string | null; flagIds?: string[] } & AiFill)
  | { kind: "history" }
  | { kind: "close" }
  | null;

/** Trang Ngân sách (client): bảng, thao tác phân bổ, lịch sử, chốt kỳ, cờ xem lại. */
export function BudgetView({
  vm,
  payDay,
  actions,
  filter,
  initialHistoryOpen = false,
  jarActions,
}: {
  vm: BudgetPeriodVM;
  payDay: number;
  actions: BudgetActions;
  filter: React.ReactNode;
  initialHistoryOpen?: boolean;
  /** D29: "Chuyển giữa các hũ" (hạn mức danh mục ↔ Chưa phân bổ/tiết kiệm ↔ quỹ). */
  jarActions?: JarActions;
}) {
  const money = useMoney();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [dialog, setDialog] = useState<OpenDialog>(initialHistoryOpen ? { kind: "history" } : null);
  const [dialogKey, setDialogKey] = useState(0);
  const ctx: BudgetContext = { vm, payDay, actions };
  const closed = vm.period.status === "closed";
  const notCreated = vm.period.status === "not_created";
  const back = `${pathname}?${searchParams.toString()}`;
  const periodTime = {
    kind: "custom" as const,
    start: vm.period.start,
    endExclusive: vm.period.endExclusive,
  };
  const spentHref = (categoryId: string) =>
    transactionsHref({ time: periodTime, categoryId, back });

  const open = (d: OpenDialog) => {
    setDialogKey((k) => k + 1);
    setDialog(d);
  };
  const close = (o: boolean) => !o && setDialog(null);

  // UX #14: `?ai=1&form=budget&dialog=transfer|advance|adjust|base|close|history&…` từ trợ lý.
  useAiPrefill(AI_BUDGET_FORMS, (p) => {
    const fill = { amount: p.amount, reason: p.reason };
    const nullable = (v: string | undefined) => (v === undefined || v === "" ? null : v);
    if (p.dialog === "transfer")
      open({
        kind: "transfer",
        from: nullable(p.fromCategoryId),
        to: nullable(p.toCategoryId),
        ...fill,
      });
    else if (p.dialog === "advance")
      open({ kind: "advance", categoryId: nullable(p.categoryId), ...fill });
    else if (p.dialog === "adjust")
      open({ kind: "adjust", categoryId: nullable(p.categoryId), ...fill });
    else if (p.dialog === "base" && p.categoryId) open({ kind: "base", categoryId: p.categoryId });
    else if (p.dialog === "close") open({ kind: "close" });
    else if (p.dialog === "history") open({ kind: "history" });
  });

  const onRowAction = (action: BudgetRowAction, categoryId: string | null) => {
    if (action === "base" && categoryId) open({ kind: "base", categoryId });
    else if (action === "adjust") open({ kind: "adjust", categoryId });
    else if (action === "transfer") open({ kind: "transfer", to: categoryId });
    else if (action === "advance") open({ kind: "advance", categoryId });
  };

  const extraWarnings = vm.warnings.filter((w) => w.code !== "CATEGORY_OVERSPENT");

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Ngân sách"
        actions={
          <>
            <Button asChild variant="outline">
              <Link
                href={`/ngan-sach/phuong-phap?range=${vm.period.mode === "calendar_month" ? "month" : "payPeriod"}&anchor=${vm.period.start}`}
                data-testid="open-budget-methods"
              >
                Mẫu ngân sách
              </Link>
            </Button>
            <Button asChild variant="ghost">
              <Link
                href={`/ngan-sach/kakeibo?range=${vm.period.mode === "calendar_month" ? "month" : "payPeriod"}&anchor=${vm.period.start}`}
              >
                Kakeibo
              </Link>
            </Button>
            {!notCreated && !closed ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => open({ kind: "close" })}
                className="hidden sm:inline-flex"
              >
                <LockKeyhole aria-hidden="true" />
                Chốt kỳ
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ kind: "history" })}
              disabled={notCreated}
            >
              <History aria-hidden="true" />
              Lịch sử
            </Button>
          </>
        }
      />
      {filter}

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="num font-medium">Kỳ ngân sách {fmtRange(vm.period, vm.today)}</span>
        {closed ? (
          <Badge variant="secondary" className="gap-1">
            <LockKeyhole aria-hidden="true" className="size-3" />
            Đã chốt
          </Badge>
        ) : notCreated ? (
          <Badge variant="outline">Dự kiến theo hạn mức mặc định</Badge>
        ) : (
          <Badge variant="outline">Đang mở</Badge>
        )}
        {closed && vm.closedSnapshot ? (
          <a
            href="#so-lieu-khi-chot-panel"
            className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
          >
            So sánh với số liệu khi chốt
          </a>
        ) : null}
        {vm.period.isTransition ? (
          <Badge variant="outline" className="gap-1">
            <CalendarClock aria-hidden="true" className="size-3" />
            Kỳ chuyển tiếp
          </Badge>
        ) : null}
      </div>

      <ReviewFlagBanner
        ctx={ctx}
        onCreateAdjustment={(flagIds) => open({ kind: "adjust", flagIds })}
      />
      <DataCoverageNotice nav={vm.nav} today={vm.today} />
      {/* FE-4: không mời tạo kỳ ngân sách cho khoảng trước ngày bắt đầu ghi sổ. */}
      {notCreated && vm.nav?.periodHasData !== "none" ? <BudgetSetupPanel ctx={ctx} /> : null}
      {extraWarnings.map((w) => (
        <Notice key={`${w.code}-${w.categoryId}`} tone="warning" title={w.message}>
          <span className="num">{money.format(w.amount)}</span>
        </Notice>
      ))}

      {closed && vm.closedSnapshot ? (
        <ClosedSnapshotPanel
          snapshot={vm.closedSnapshot}
          lines={vm.lines}
          unassigned={vm.unassigned}
          today={vm.today}
          showLive={vm.reviewFlags.some((f) => f.resolvedAt === null)}
        />
      ) : null}
      {closed && vm.closedSnapshot ? (
        <h2 className="type-block font-[650] lg:type-block-lg">Số liệu sau thay đổi</h2>
      ) : null}
      <BudgetTable
        lines={vm.lines}
        unassigned={vm.unassigned}
        totals={vm.totals}
        closed={closed}
        preview={notCreated}
        spentHref={spentHref}
        onAction={onRowAction}
      />

      {vm.advanceSummary ? (
        <AdvanceSummaryLine
          summary={vm.advanceSummary}
          today={vm.today}
          onOpenHistory={() => open({ kind: "history" })}
        />
      ) : null}

      {!notCreated && !closed ? (
        <div className="flex flex-wrap gap-2">
          {jarActions ? (
            <JarTransferButton
              actions={jarActions}
              periodStart={vm.period.start}
              today={vm.today}
              variant="default"
            />
          ) : null}
          <Button
            type="button"
            variant="outline"
            onClick={() => open({ kind: "transfer" })}
            data-testid="open-transfer-budget"
          >
            <ArrowLeftRight aria-hidden="true" />
            Chuyển ngân sách
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => open({ kind: "advance", categoryId: null })}
            data-testid="open-advance"
          >
            <CalendarClock aria-hidden="true" />
            Ứng kỳ sau
          </Button>
          <Button type="button" variant="outline" onClick={() => open({ kind: "adjust" })}>
            Điều chỉnh hạn mức
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => open({ kind: "close" })}
            className="sm:hidden"
          >
            <LockKeyhole aria-hidden="true" />
            Chốt kỳ
          </Button>
        </div>
      ) : closed ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => open({ kind: "adjust" })}>
            Điều chỉnh hạn mức
          </Button>
        </div>
      ) : null}

      <p className="type-caption font-medium text-muted-foreground">
        Hạn mức sau điều chỉnh = Hạn mức cơ bản + điều chỉnh + chuyển vào − chuyển ra + ứng − phải
        bù + chuyển dư vào − chuyển dư ra. Còn lại = Hạn mức sau điều chỉnh − đã chi.
      </p>

      {dialog?.kind === "transfer" ? (
        <TransferBudgetDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          initialFrom={dialog.from}
          initialTo={dialog.to}
          initialAmount={positive(dialog.amount)}
          initialReason={dialog.reason}
        />
      ) : null}
      {dialog?.kind === "advance" ? (
        <AdvanceBudgetDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          initialCategoryId={dialog.categoryId}
          initialAmount={positive(dialog.amount)}
          initialReason={dialog.reason}
        />
      ) : null}
      {dialog?.kind === "base" ? (
        <BaseLimitDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          categoryId={dialog.categoryId}
        />
      ) : null}
      {dialog?.kind === "adjust" ? (
        <AdjustBudgetDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          categoryId={dialog.categoryId}
          resolvesReviewFlagIds={dialog.flagIds}
          initialDelta={prefillInt(dialog.amount)}
          initialReason={dialog.reason}
        />
      ) : null}
      {dialog?.kind === "history" ? (
        <HistoryDialog key={dialogKey} ctx={ctx} open onOpenChange={close} />
      ) : null}
      {dialog?.kind === "close" ? (
        <ClosePeriodDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          onCoverShortfall={(categoryId) => open({ kind: "transfer", to: categoryId })}
        />
      ) : null}
    </div>
  );
}
