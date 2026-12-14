"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeftRight, CalendarClock, Ellipsis, History, LockKeyhole } from "lucide-react";
import type { BudgetPeriodVM } from "@/contracts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/shell/page-header";
import { DataCoverageNotice } from "@/components/states/data-coverage-notice";
import { Notice } from "@/components/states/notice";
import { transactionsHref } from "@/lib/ui/drilldown";
import { fmtDate, fmtRange } from "@/lib/ui/format";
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
import { BudgetSummary, daysLeftInPeriod } from "./budget-summary";
import { BudgetTable, type BudgetRowAction } from "./budget-table";
import { ClosedSnapshotPanel } from "./closed-snapshot";

type OpenDialog =
  | { kind: "transfer"; from?: string | null; to?: string | null }
  | { kind: "advance"; categoryId: string | null }
  | { kind: "base"; categoryId: string }
  | { kind: "adjust"; categoryId?: string | null; flagIds?: string[] }
  | { kind: "history" }
  | { kind: "close" }
  | null;

/** UX #22: nút "Chốt kỳ" chỉ nổi lên khi còn ≤ 3 ngày hoặc kỳ đã kết thúc; giữa kỳ nằm trong menu. */
export const CLOSE_SOON_DAYS = 3;

/** Trang Ngân sách (client): bảng, thao tác phân bổ, lịch sử, chốt kỳ, cờ xem lại. */
export function BudgetView({
  vm,
  payDay,
  actions,
  filter,
  initialHistoryOpen = false,
}: {
  vm: BudgetPeriodVM;
  payDay: number;
  actions: BudgetActions;
  filter: React.ReactNode;
  initialHistoryOpen?: boolean;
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

  const onRowAction = (action: BudgetRowAction, categoryId: string | null) => {
    if (action === "base" && categoryId) open({ kind: "base", categoryId });
    else if (action === "adjust") open({ kind: "adjust", categoryId });
    else if (action === "transfer") open({ kind: "transfer", to: categoryId });
    else if (action === "advance") open({ kind: "advance", categoryId });
  };

  const extraWarnings = vm.warnings.filter((w) => w.code !== "CATEGORY_OVERSPENT");
  const daysLeft = daysLeftInPeriod(vm.period, vm.today);
  const canOpenClose = !notCreated && !closed;
  // Kỳ đã qua (daysLeft null và hôm nay ≥ hết kỳ) hoặc sắp hết → nút nổi; còn lại → menu.
  const closeProminent =
    canOpenClose &&
    (vm.closing.canClose ||
      vm.today >= vm.period.endExclusive ||
      (daysLeft !== null && daysLeft <= CLOSE_SOON_DAYS));
  const closeInMenu = canOpenClose && !closeProminent;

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
            {closeProminent ? (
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
            {closeInMenu ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Thao tác khác"
                    data-testid="budget-more"
                  >
                    <Ellipsis aria-hidden="true" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56">
                  <DropdownMenuItem
                    className="min-h-11 flex-col items-start gap-0"
                    onSelect={() => open({ kind: "close" })}
                    data-testid="budget-more-close"
                  >
                    <span className="flex items-center gap-2">
                      <LockKeyhole aria-hidden="true" />
                      Chốt kỳ
                    </span>
                    <span className="num type-caption text-muted-foreground">
                      Chốt được từ {fmtDate(vm.period.endExclusive, vm.today)}
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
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
      <BudgetSummary vm={vm} totals={vm.totals} />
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
          {closeProminent ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => open({ kind: "close" })}
              className="sm:hidden"
            >
              <LockKeyhole aria-hidden="true" />
              Chốt kỳ
            </Button>
          ) : null}
        </div>
      ) : closed ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => open({ kind: "adjust" })}>
            Điều chỉnh hạn mức
          </Button>
        </div>
      ) : null}

      {dialog?.kind === "transfer" ? (
        <TransferBudgetDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          initialFrom={dialog.from}
          initialTo={dialog.to}
        />
      ) : null}
      {dialog?.kind === "advance" ? (
        <AdvanceBudgetDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          initialCategoryId={dialog.categoryId}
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
