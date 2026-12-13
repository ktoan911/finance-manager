"use client";

import type { AccountRef, CategoryRef } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { TransactionSheet } from "@/components/transactions/transaction-sheet";
import type { TransactionActions } from "@/components/transactions/transaction-form";
import { AddTransactionFab } from "./add-transaction-button";
import { AppSidebar } from "./app-sidebar";
import { MobileNav } from "./mobile-nav";
import { QuickAddProvider, useQuickAdd } from "./quick-add-context";
import { SkipLink } from "./skip-link";

function QuickAddSheet(props: {
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: TransactionActions;
}) {
  const { open, setOpen } = useQuickAdd();
  return <TransactionSheet open={open} onOpenChange={setOpen} {...props} />;
}

/**
 * Vỏ ứng dụng: sidebar desktop, thanh dưới + nút "Thêm giao dịch" trên mobile, ngăn nhập nhanh.
 * Desktop đặt nút "Thêm giao dịch" ở góc phải trên cùng.
 */
export function AppShell({
  children,
  today,
  accounts,
  categories,
  actions,
}: {
  children: React.ReactNode;
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: TransactionActions;
}) {
  return (
    <QuickAddProvider>
      <SkipLink />
      {/*
        UI-3: dưới 1024 px khung là một cột cao đúng màn hình; chỉ vùng nội dung cuộn, còn dải nút
        "Thêm giao dịch" và thanh dưới nằm trong luồng ở đáy, nên nội dung kết thúc phía trên chúng
        (không bị đè). Từ 1024 px cuộn cả trang như cũ, có sidebar.
      */}
      <div className="flex h-dvh flex-col lg:h-auto lg:min-h-dvh lg:flex-row">
        <AppSidebar />
        <div
          data-scroll-root
          className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto scroll-pt-4 scroll-pb-4 lg:overflow-visible"
        >
          <main
            id="noi-dung"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-4 pb-6 outline-none md:px-6 lg:pt-8 lg:pb-12 desk:px-8"
          >
            {children}
          </main>
        </div>
        <AddTransactionFab />
        <MobileNav />
      </div>
      <QuickAddSheet today={today} accounts={accounts} categories={categories} actions={actions} />
    </QuickAddProvider>
  );
}
