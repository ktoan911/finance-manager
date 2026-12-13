"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useQuickAdd } from "./quick-add-context";

/** Nút "Thêm giao dịch" ở góc phải header (desktop) hoặc trong trạng thái trống. */
export function AddTransactionButton({
  className,
  variant = "default",
  label = "Thêm giao dịch",
}: {
  className?: string;
  variant?: "default" | "outline";
  label?: string;
}) {
  const { openQuickAdd } = useQuickAdd();
  return (
    <Button type="button" variant={variant} onClick={openQuickAdd} className={className}>
      <Plus aria-hidden="true" />
      {label}
    </Button>
  );
}

/** Nút nổi trên mobile: neo phải 16 px, trên thanh dưới 8 px. */
/**
 * Nút nổi trên mobile (UI-3): nằm trong một dải riêng ngay trên thanh dưới (cao 60 px, nền trang),
 * nên nội dung cuộn kết thúc phía trên dải thay vì bị nút đè. Nút cao 48 px, cách phải 16 px,
 * cách thanh dưới 8 px.
 */
export function AddTransactionFab() {
  const { openQuickAdd } = useQuickAdd();
  return (
    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 flex h-[3.75rem] items-end justify-end border-t border-border/60 bg-background/95 px-4 pb-2 backdrop-blur lg:hidden">
      <Button
        type="button"
        onClick={openQuickAdd}
        data-testid="fab-add-transaction"
        className="h-12 rounded-full px-5 shadow-md"
      >
        <Plus aria-hidden="true" className="size-5" />
        Thêm giao dịch
      </Button>
    </div>
  );
}
