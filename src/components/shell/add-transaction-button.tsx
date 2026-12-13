"use client";

import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
export function AddTransactionFab() {
  const { openQuickAdd } = useQuickAdd();
  return (
    <Button
      type="button"
      onClick={openQuickAdd}
      data-testid="fab-add-transaction"
      className={cn(
        "fixed right-4 z-40 h-12 rounded-full px-5 shadow-lg lg:hidden",
        "bottom-[calc(4rem+env(safe-area-inset-bottom)+0.5rem)]",
      )}
    >
      <Plus aria-hidden="true" className="size-5" />
      Thêm giao dịch
    </Button>
  );
}
