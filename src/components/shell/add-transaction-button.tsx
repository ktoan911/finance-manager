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

/**
 * Nút nổi trên mobile (D26): tròn 56 px, chỉ có biểu tượng +, neo phải 16 px và cách mép trên thanh
 * dưới 12 px, nên không chồng lên nút Trợ lý ở giữa thanh. Vùng nội dung có đệm đáy (AppShell) đủ
 * để phần cuối trang cuộn lên trên nút, không bị che.
 */
export function AddTransactionFab() {
  const { openQuickAdd } = useQuickAdd();
  return (
    <Button
      type="button"
      onClick={openQuickAdd}
      data-testid="fab-add-transaction"
      aria-label="Thêm giao dịch"
      title="Thêm giao dịch"
      className="fixed right-4 bottom-[calc(4rem+env(safe-area-inset-bottom)+0.75rem)] z-30 size-14 rounded-full p-0 shadow-lg lg:hidden"
    >
      <Plus aria-hidden="true" className="size-6" strokeWidth={2.25} />
    </Button>
  );
}
