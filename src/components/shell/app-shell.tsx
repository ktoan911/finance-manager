"use client";

import type { AccountRef, CategoryRef } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { TransactionSheet } from "@/components/transactions/transaction-sheet";
import type { TransactionActions } from "@/components/transactions/transaction-form";
import {
  AssistantInertFrame,
  AssistantProvider,
  type AssistantActions,
} from "@/components/assistant/assistant-panel";
import { AdvisorUndoProvider, type UndoAdvisorAction } from "@/components/advisor/auto-actions";
import { AddTransactionFab } from "./add-transaction-button";
import { AppSidebar } from "./app-sidebar";
import { MobileNav } from "./mobile-nav";
import { NavBadgesProvider } from "./nav-badges";
import { PwaShortcutLauncher } from "./pwa-shortcut-launcher";
import { useAiPrefill } from "@/hooks/use-ai-prefill";
import { QuickAddProvider, useQuickAdd } from "./quick-add-context";
import { DueRecurringSync, type SyncDueRecurring } from "./due-recurring-sync";
import { SkipLink } from "./skip-link";
import { OfflineQueueBanner } from "./offline-queue-banner";

function QuickAddSheet(props: {
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: TransactionActions;
}) {
  const { open, setOpen, prefill, openQuickAdd } = useQuickAdd();
  // UX #14: thẻ "Mở form điền sẵn" của trợ lý → mở ngăn thêm giao dịch/chuyển tiền đã điền sẵn.
  useAiPrefill(AI_QUICK_ADD_FORMS, (p) =>
    openQuickAdd({
      ...p,
      ...(p.form === "transfer"
        ? { type: "transfer", accountId: p.fromAccountId ?? p.accountId }
        : {}),
    }),
  );
  return <TransactionSheet open={open} onOpenChange={setOpen} prefill={prefill} {...props} />;
}

const AI_QUICK_ADD_FORMS = ["transaction", "transfer"] as const;

/**
 * Vỏ ứng dụng: sidebar desktop, thanh dưới + nút "Thêm giao dịch" trên mobile, ngăn nhập nhanh.
 * Desktop đặt nút "Thêm giao dịch" ở góc phải trên cùng. D26: trợ lý mở từ mọi trang (panel phải
 * trên desktop, toàn màn hình trên mobile); phần nền `inert` khi panel mở.
 */
export function AppShell({
  children,
  today,
  accounts,
  categories,
  actions,
  assistant,
  undoAdvisorAction,
  navBadges = {},
  syncDueRecurring,
}: {
  children: React.ReactNode;
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: TransactionActions;
  assistant: AssistantActions;
  /** D25b §4: hoàn tác việc AI tự làm (toast sau khi ghi giao dịch). */
  undoAdvisorAction?: UndoAdvisorAction;
  /** D36: số chưa đọc theo href (chấm đỏ trên sidebar/thanh dưới). */
  navBadges?: Readonly<Record<string, number>>;
  /** D67: ghi khoản định kỳ đến hạn lúc mở app. */
  syncDueRecurring?: SyncDueRecurring;
}) {
  return (
    <NavBadgesProvider badges={navBadges}>
      <AdvisorUndoProvider undo={undoAdvisorAction}>
        <AssistantProvider actions={assistant}>
          <QuickAddProvider>
            <AssistantInertFrame>
              <SkipLink />
              {syncDueRecurring ? <DueRecurringSync sync={syncDueRecurring} /> : null}
              {/*
        D42 (iPhone): cả trang cuộn bằng cuộn của tài liệu ở mọi cỡ màn hình — không còn khung
        cao đúng màn hình với vùng nội dung cuộn riêng (trên iOS, nhất là khi mở từ màn hình
        chính, vùng cuộn lồng hay "đơ" sau cú nảy đầu/cuối trang và lệch khi bàn phím bật). Thanh
        dưới và nút "Thêm giao dịch" CỐ ĐỊNH; nội dung có đệm đáy = thanh 4 rem + vùng an toàn +
        nút tròn. Đệm trên = vùng an toàn (tai thỏ) khi chạy toàn màn hình.
      */}
              <div className="flex min-h-dvh flex-col pt-[env(safe-area-inset-top)] lg:flex-row lg:pt-0">
                <AppSidebar />
                <div data-scroll-root className="flex min-w-0 flex-1 flex-col">
                  <main
                    id="noi-dung"
                    tabIndex={-1}
                    className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-4 pb-[calc(10rem+env(safe-area-inset-bottom))] outline-none md:px-6 lg:pt-8 lg:pb-12 desk:px-8"
                  >
                    <OfflineQueueBanner actions={actions} />
                    {children}
                  </main>
                </div>
                <AddTransactionFab />
                <MobileNav />
              </div>
            </AssistantInertFrame>
            <QuickAddSheet
              today={today}
              accounts={accounts}
              categories={categories}
              actions={actions}
            />
            <PwaShortcutLauncher />
          </QuickAddProvider>
        </AssistantProvider>
      </AdvisorUndoProvider>
    </NavBadgesProvider>
  );
}
