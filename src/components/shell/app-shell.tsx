"use client";

import type { AccountRef, CategoryRef } from "@/contracts";
import type { LocalDate } from "@/domain/dates";
import { TransactionSheet } from "@/components/transactions/transaction-sheet";
import type { TransactionActions } from "@/components/transactions/transaction-form";
import { AddTransactionButton, AddTransactionFab } from "./add-transaction-button";
import { AppSidebar } from "./app-sidebar";
import { MobileNav } from "./mobile-nav";
import { QuickAddProvider, useQuickAdd } from "./quick-add-context";
import { SkipLink } from "./skip-link";

function QuickAddSheet(props: { today: LocalDate; accounts: AccountRef[]; categories: CategoryRef[]; actions: TransactionActions }) {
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
      <div className="flex min-h-dvh">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="hidden justify-end px-6 pt-5 lg:flex desk:px-8">
            <AddTransactionButton />
          </div>
          <main
            id="noi-dung"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-4 pb-[calc(9rem+env(safe-area-inset-bottom))] outline-none md:px-6 lg:pt-0 lg:pb-12 desk:px-8"
          >
            {children}
          </main>
        </div>
      </div>
      <MobileNav />
      <AddTransactionFab />
      <QuickAddSheet today={today} accounts={accounts} categories={categories} actions={actions} />
    </QuickAddProvider>
  );
}
