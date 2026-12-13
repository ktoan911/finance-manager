"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useReturnFocus } from "@/hooks/use-return-focus";
import { cn } from "@/lib/utils";

/**
 * Hộp thoại xác nhận thao tác nhạy cảm. Focus ban đầu vào nút Hủy/Quay lại
 * (typography-layout.md), Escape đóng.
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  children,
  cancelLabel = "Hủy",
  confirmLabel,
  pendingLabel,
  pending = false,
  destructive = false,
  onConfirm,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children?: React.ReactNode;
  cancelLabel?: string;
  confirmLabel: string;
  pendingLabel?: string;
  pending?: boolean;
  destructive?: boolean;
  onConfirm: () => void;
  error?: string | null;
}) {
  const onCloseAutoFocus = useReturnFocus(open);
  return (
    <AlertDialog open={open} onOpenChange={(o) => !pending && onOpenChange(o)}>
      <AlertDialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-cancel]")?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {children ? (
            <AlertDialogDescription asChild>
              <div className="flex flex-col gap-2 text-sm text-foreground">{children}</div>
            </AlertDialogDescription>
          ) : null}
        </AlertDialogHeader>
        {error ? (
          <p
            role="alert"
            className="rounded-lg border border-negative/40 bg-negative-surface px-3 py-2 text-sm font-medium text-negative"
          >
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel data-cancel disabled={pending}>
            {cancelLabel}
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              onConfirm();
            }}
            className={cn(
              destructive && "bg-destructive text-destructive-foreground hover:bg-destructive/90",
            )}
          >
            {pending ? (pendingLabel ?? "Đang lưu…") : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
