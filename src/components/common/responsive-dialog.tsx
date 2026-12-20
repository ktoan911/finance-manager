"use client";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useKeyboardInset } from "@/hooks/use-keyboard-inset";
import { useReturnFocus } from "@/hooks/use-return-focus";
import { cn } from "@/lib/utils";

/**
 * Hộp thoại thao tác: giữa màn hình trên desktop, bảng trượt dưới (cao tối đa 92 dvh, cuộn riêng)
 * trên mobile. Focus bị giữ bên trong; Escape đóng.
 */
export function ResponsiveDialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  testId,
  initialFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  testId?: string;
  /** Selector phần tử nhận focus đầu tiên (mặc định: trường đầu tiên). */
  initialFocus?: string;
}) {
  const onCloseAutoFocus = useReturnFocus(open);
  // Điện thoại: ngăn kéo dính đáy nâng lên trên bàn phím và co lại cho vừa phần còn nhìn thấy.
  const keyboard = useKeyboardInset(open);
  const sheetStyle: React.CSSProperties | undefined =
    keyboard.inset > 0 && keyboard.visibleHeight !== null
      ? { bottom: keyboard.inset, maxHeight: keyboard.visibleHeight - 8 }
      : undefined;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={onCloseAutoFocus}
        data-testid={testId}
        style={sheetStyle}
        onFocusCapture={(e) => {
          // Ô vừa chạm vào có thể nằm dưới bàn phím: đợi bàn phím mở xong rồi cuộn ô vào giữa.
          const el = e.target as HTMLElement;
          if (!el.matches("input, textarea, select")) return;
          window.setTimeout(() => el.scrollIntoView({ block: "center", behavior: "smooth" }), 300);
        }}
        onOpenAutoFocus={(e) => {
          if (!initialFocus) return;
          const el = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(initialFocus);
          if (el) {
            e.preventDefault();
            el.focus();
          }
        }}
        className={cn(
          "max-h-[92dvh] gap-4 overflow-y-auto p-5 sm:max-w-lg",
          "max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none max-sm:pb-[calc(1.25rem+env(safe-area-inset-bottom))]",
          className,
        )}
      >
        <DialogHeader className="pr-10">
          <DialogTitle className="type-block font-[650] lg:type-block-lg">{title}</DialogTitle>
          {description ? (
            <DialogDescription className="text-sm text-muted-foreground">
              {description}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{title}</DialogDescription>
          )}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
