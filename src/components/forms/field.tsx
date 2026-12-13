"use client";

import { useId } from "react";
import { CURRENCY_CHANGED_MESSAGE } from "@/contracts/result";
import { cn } from "@/lib/utils";

export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
}

/**
 * Nhãn luôn nhìn thấy + mô tả + lỗi gắn bằng `aria-describedby`, `aria-invalid` khi lỗi
 * (typography-layout.md "Bàn phím và focus").
 */
export function Field({
  label,
  hint,
  error,
  className,
  children,
  labelClassName,
}: {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: string;
  className?: string;
  labelClassName?: string;
  children: (props: FieldControlProps) => React.ReactNode;
}) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className={cn("text-sm font-medium", labelClassName)}>
        {label}
      </label>
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined })}
      {hint ? (
        <p id={hintId} className="type-caption font-medium text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm font-medium text-negative">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const selectClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base aria-invalid:border-negative disabled:opacity-50";

export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(selectClass, className)} {...props} />;
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-negative/40 bg-negative-surface px-3 py-2 text-sm font-medium text-negative"
    >
      {message}
      {message.includes(CURRENCY_CHANGED_MESSAGE) ? (
        <button
          type="button"
          className="ml-2 min-h-8 underline underline-offset-2"
          onClick={() => window.location.reload()}
        >
          Tải lại
        </button>
      ) : null}
    </div>
  );
}
