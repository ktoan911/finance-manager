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
import { SkipLink } from "./skip-link";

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
}) {
  return (
    <NavBadgesProvider badges={navBadges}>
      <AdvisorUndoProvider undo={undoAdvisorAction}>
        <AssistantProvider actions={assistant}>
          <QuickAddProvider>
            <AssistantInertFrame>
              <SkipLink />
              {/*
        UI-3/D26: dưới 1024 px khung là một cột cao đúng màn hình; chỉ vùng nội dung cuộn. Thanh
        dưới CỐ ĐỊNH ở đáy màn hình (fixed, không trôi theo trang kể cả khi trình duyệt điện thoại
        kéo cả trang/nảy), nên nội dung có đệm đáy = thanh 4 rem + vùng an toàn + nút tròn "Thêm
        giao dịch" nổi phía trên thanh. Từ 1024 px cuộn cả trang, có sidebar.
      */}
              <div className="flex h-dvh flex-col lg:h-auto lg:min-h-dvh lg:flex-row">
                <AppSidebar />
                <div
                  data-scroll-root
                  className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto overscroll-contain scroll-pt-4 scroll-pb-40 lg:overflow-visible lg:overscroll-auto lg:scroll-pb-4"
                >
                  <main
                    id="noi-dung"
                    tabIndex={-1}
                    className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-4 pb-[calc(10rem+env(safe-area-inset-bottom))] outline-none md:px-6 lg:pt-8 lg:pb-12 desk:px-8"
                  >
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
