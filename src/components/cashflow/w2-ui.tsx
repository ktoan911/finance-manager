"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

/**
 * Ngăn bên Đợt 2: bên phải 480–560 px trên desktop, toàn màn hình trên mobile có nút "Quay lại".
 * Focus bị giữ bên trong; đóng trả focus về phần tử đã mở (Radix FocusScope). `guardClose` trả
 * `true` để chặn đóng (form bẩn → hỏi bỏ thay đổi).
 */
export function SidePanel({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  testId,
  guardClose,
  wide = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testId?: string;
  guardClose?: () => boolean;
  wide?: boolean;
}) {
  const requestClose = () => {
    if (guardClose?.()) return;
    onOpenChange(false);
  };
  return (
    <Sheet open={open} onOpenChange={(o) => (o ? onOpenChange(true) : requestClose())}>
      <SheetContent
        side="right"
        data-testid={testId}
        onEscapeKeyDown={(e) => {
          if (guardClose?.()) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (guardClose?.()) e.preventDefault();
        }}
        className={cn(
          "w-full gap-0 overflow-y-auto data-[side=right]:w-full",
          wide
            ? "sm:max-w-[640px] data-[side=right]:sm:max-w-[640px]"
            : "sm:max-w-[540px] data-[side=right]:sm:max-w-[540px]",
        )}
      >
        <SheetHeader className="flex-row items-center gap-2 border-b border-border pr-14">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="sm:hidden"
            onClick={requestClose}
            aria-label="Quay lại"
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
          <div className="min-w-0">
            <SheetTitle className="type-block font-[650] lg:type-block-lg">{title}</SheetTitle>
            {description ? (
              <SheetDescription className="text-sm text-muted-foreground">
                {description}
              </SheetDescription>
            ) : (
              <SheetDescription className="sr-only">{title}</SheetDescription>
            )}
          </div>
        </SheetHeader>
        <div className="flex flex-1 flex-col gap-4 p-4">{children}</div>
        {footer ? (
          <div className="sticky bottom-0 flex flex-col-reverse gap-2 border-t border-border bg-popover p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:flex-row sm:justify-end">
            {footer}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

/** Tab điều hướng bằng liên kết (giữ trạng thái trên URL), `aria-current="page"` cho tab đang mở. */
export function LinkTabs({
  label,
  items,
  className,
}: {
  label: string;
  items: { href: string; label: string; active: boolean; testId?: string }[];
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn("overflow-x-auto", className)}>
      <ul className="inline-flex min-w-full gap-1 rounded-lg bg-muted p-1 sm:min-w-0">
        {items.map((it) => (
          <li key={it.href} className="flex-1 sm:flex-none">
            <Link
              href={it.href}
              scroll={false}
              data-testid={it.testId}
              aria-current={it.active ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center justify-center rounded-md px-4 text-sm font-medium whitespace-nowrap text-muted-foreground hover:text-foreground",
                it.active && "bg-card text-foreground shadow-sm",
              )}
            >
              {it.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Nút chọn dạng chip (aria-pressed), vùng chạm ≥ 44 px. */
export function ChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-11 rounded-lg border px-3 text-sm font-medium",
            value === o.value
              ? "border-primary bg-accent text-accent-foreground"
              : "border-input bg-card text-foreground hover:bg-muted",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Dòng "Nhãn  trước → sau" (số tiền). */
export function BeforeAfter({
  label,
  before,
  after,
  testId,
  negativeIsBad = true,
}: {
  label: React.ReactNode;
  before: number | null;
  after: number | null;
  testId?: string;
  negativeIsBad?: boolean;
}) {
  const money = useMoney();
  const fmt = (v: number | null) => (v === null ? "—" : money.format(v));
  return (
    <div
      className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-1"
      data-testid={testId}
    >
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="num inline-flex items-center gap-1.5 font-semibold">
        <span className={cn(negativeIsBad && (before ?? 0) < 0 && "text-negative")}>
          {fmt(before)}
        </span>
        <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
        <span className="sr-only">sau:</span>
        <span className={cn(negativeIsBad && (after ?? 0) < 0 && "text-negative")}>
          {fmt(after)}
        </span>
      </dd>
    </div>
  );
}

const PILL_TONES = {
  neutral: "border-border text-muted-foreground",
  info: "border-forecast/40 text-forecast",
  warn: "border-warning/50 text-warning",
  negative: "border-negative/50 text-negative",
  positive: "border-positive/50 text-positive",
} as const;

/** Nhãn trạng thái luôn có chữ (không chỉ màu). */
export function StatusPill({
  tone = "neutral",
  children,
  className,
}: {
  tone?: keyof typeof PILL_TONES;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Badge variant="outline" className={cn("h-6 bg-card", PILL_TONES[tone], className)}>
      {children}
    </Badge>
  );
}

/** Khối tiêu đề phần + hành động. */
export function SectionHeader({
  title,
  actions,
  level = 2,
  id,
}: {
  title: string;
  actions?: React.ReactNode;
  level?: 2 | 3;
  id?: string;
}) {
  const H = level === 2 ? "h2" : "h3";
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <H id={id} className="type-block font-[650] lg:type-block-lg">
        {title}
      </H>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export const linkClass =
  "inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline";

/** Câu thông báo khi máy chủ trả NOT_IMPLEMENTED vẫn giữ dữ liệu đang nhập (copy-vi). */
export const KEEP_INPUT_HINT = "Dữ liệu đang nhập vẫn còn.";
