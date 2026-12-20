"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeftRight, CalendarClock, Ellipsis, History, House, LockKeyhole } from "lucide-react";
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
import { cn } from "@/lib/utils";
import { fmtDate, fmtRange } from "@/lib/ui/format";
import { JarTransferButton, type JarActions } from "@/components/jars/jar-transfer-dialog";
import type { BudgetActions } from "./budget-actions";
import {
  AdjustBudgetDialog,
  AdvanceBudgetDialog,
  BaseLimitDialog,
  CoverOverspendDialog,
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
import { FixedCostsDialog, type FixedSchedules } from "./fixed-costs-dialog";
import type { AccountRef } from "@/contracts";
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
  | { kind: "cover"; categoryId: string }
  | ({ kind: "adjust"; categoryId?: string | null; flagIds?: string[] } & AiFill)
  | { kind: "history" }
  | { kind: "close" }
  | { kind: "fixed" }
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
  jarActions,
  fixedSchedules = {},
  accounts = [],
}: {
  vm: BudgetPeriodVM;
  payDay: number;
  actions: BudgetActions;
  filter: React.ReactNode;
  initialHistoryOpen?: boolean;
  /** D29: "Chuyển giữa các hũ" (hạn mức danh mục ↔ Chưa phân bổ/tiết kiệm ↔ quỹ). */
  jarActions?: JarActions;
  /** D50: lịch trả định kỳ đang chạy theo danh mục chi. */
  fixedSchedules?: FixedSchedules;
  /** D50: tài khoản để chọn nơi trả khi đặt ngày trả cho khoản cố định. */
  accounts?: AccountRef[];
}) {
  const money = useMoney();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [dialog, setDialog] = useState<OpenDialog>(initialHistoryOpen ? { kind: "history" } : null);
  const [dialogKey, setDialogKey] = useState(0);
  const ctx: BudgetContext = { vm, payDay, actions };
  const closed = vm.period.status === "closed";
  const notCreated = vm.period.status === "not_created";
  const overspent = vm.lines.filter((l) => l.remaining < 0 || (l.remaining === 0 && l.spent > 0));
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
    else if (p.dialog === "fixed") open({ kind: "fixed" });
  });

  const onRowAction = (action: BudgetRowAction, categoryId: string | null) => {
    if (action === "base" && categoryId) open({ kind: "base", categoryId });
    else if (action === "cover" && categoryId) open({ kind: "cover", categoryId });
    else if (action === "adjust") open({ kind: "adjust", categoryId });
    else if (action === "transfer") open({ kind: "transfer", to: categoryId });
    else if (action === "advance") open({ kind: "advance", categoryId });
  };

  // D48: khoản cố định hàng tháng (nhóm "Cố định" của danh mục).
  const fixedLines = vm.lines.filter((l) => l.category.spendingGroup === "fixed");
  const fixedTotal = fixedLines.reduce((s, l) => s + l.adjustedLimit, 0);
  const unscheduled = fixedLines.filter((l) => !fixedSchedules[l.category.id]?.length);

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
      {/* D40: danh mục chi lố / đã hết ⇒ chọn bù từ Tiết kiệm tự do hoặc trừ vào tháng sau. */}
      {!closed && !notCreated && overspent.length > 0 ? (
        <section
          aria-label="Danh mục chi lố"
          data-testid="overspent-banner"
          className="flex flex-col gap-2 rounded-xl border border-warning/50 bg-warning-surface p-4"
        >
          <p className="text-sm font-semibold text-warning">
            {overspent.some((l) => l.remaining < 0)
              ? "Có danh mục đã chi lố."
              : "Có danh mục đã dùng hết hạn mức."}
          </p>
          <p className="text-xs text-muted-foreground">
            Trong kỳ cứ để âm; tới ngày lương, bước Nhận lương sẽ hỏi bù từ Tiết kiệm tự do hay trừ
            vào tháng mới. Muốn bù ngay thì bấm danh mục.
          </p>
          <ul className="flex flex-wrap gap-2">
            {overspent.map((l) => (
              <li key={l.category.id}>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="bg-card"
                  onClick={() => open({ kind: "cover", categoryId: l.category.id })}
                >
                  {l.category.name}
                  <span className="num font-semibold">
                    {l.remaining < 0 ? `lố ${money.format(-l.remaining)}` : "hết"}
                  </span>
                  · Bù
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {actions.setSpendingGroups ? (
        <section
          aria-label="Khoản cố định hàng tháng"
          data-testid="fixed-costs"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-4 py-3"
        >
          <House aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <p className="min-w-0 flex-1 text-sm">
            <span className="font-semibold">Khoản cố định hàng tháng</span>
            {fixedLines.length > 0 ? (
              <>
                <span className="num block text-muted-foreground">
                  <span className="font-semibold text-foreground">{money.format(fixedTotal)}</span>{" "}
                  dành sẵn mỗi kỳ, không tính vào tiền tiêu hằng ngày
                </span>
                <span className="mt-1 flex flex-wrap gap-1.5" data-testid="fixed-costs-items">
                  {fixedLines.map((l) => {
                    const sch = fixedSchedules[l.category.id]?.[0];
                    return (
                      <span
                        key={l.category.id}
                        className={cn(
                          "num inline-flex items-center rounded-full border px-2 py-0.5 text-xs",
                          sch
                            ? "border-border bg-muted/50"
                            : "border-warning/50 bg-warning-surface",
                        )}
                      >
                        {l.category.name}
                        <span className="ml-1 text-muted-foreground">
                          · {sch ? sch.frequencyLabel.toLowerCase() : "chưa có ngày trả"}
                        </span>
                      </span>
                    );
                  })}
                </span>
                {unscheduled.length > 0 ? (
                  <span className="mt-1 block text-xs font-medium text-warning">
                    {unscheduled.map((l) => l.category.name).join(", ")} chưa có ngày trả nên chưa
                    hiện ở Dòng tiền. Bấm Sửa để đặt ngày trả.
                  </span>
                ) : null}
              </>
            ) : (
              <span className="block text-muted-foreground">
                Chưa chọn khoản nào. Chọn tiền nhà, điện thoại… để “Hôm nay còn tiêu được” chính xác
                hơn.
              </span>
            )}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => open({ kind: "fixed" })}
            data-testid="open-fixed-costs"
          >
            {fixedLines.length > 0 ? "Sửa" : "Chọn khoản cố định"}
          </Button>
        </section>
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
          {/* D29 + D30: "Chuyển giữa các hũ" là lối chính (danh mục, Chưa phân bổ/tiết kiệm, quỹ).
              Giữ "Chuyển hạn mức danh mục" (chỉ trong kỳ, kiểm số nguồn đổi giữa chừng) vì menu
              từng dòng, hộp thoại chốt kỳ (bù thâm hụt) và form điền sẵn của trợ lý mở hộp thoại này. */}
          <Button
            type="button"
            variant="outline"
            onClick={() => open({ kind: "transfer" })}
            data-testid="open-transfer-budget"
          >
            <ArrowLeftRight aria-hidden="true" />
            Chuyển hạn mức danh mục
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

      {/* D31: Mẫu ngân sách hạ cấp thành liên kết phụ; phân bổ chính là đề xuất của trợ lý (D25b). */}
      <p className="text-sm text-muted-foreground">
        Muốn chia theo cách khác (phong bì, phân bổ về 0, trích quỹ trước…)?{" "}
        <Link
          href={`/ngan-sach/phuong-phap?range=${vm.period.mode === "calendar_month" ? "month" : "payPeriod"}&anchor=${vm.period.start}`}
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
          data-testid="open-budget-methods"
        >
          Các cách chia khác
        </Link>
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
      {dialog?.kind === "cover" ? (
        <CoverOverspendDialog
          key={dialogKey}
          ctx={ctx}
          open
          onOpenChange={close}
          categoryId={dialog.categoryId}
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
      {dialog?.kind === "fixed" && actions.setSpendingGroups ? (
        <FixedCostsDialog
          key={dialogKey}
          vm={vm}
          action={actions.setSpendingGroups}
          schedules={fixedSchedules}
          accounts={accounts}
          open
          onOpenChange={close}
        />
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
