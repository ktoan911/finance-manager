"use client";

import { useCallback } from "react";
import { usePreference } from "@/components/providers/preferences-provider";
import { useCurrency } from "@/components/providers/currency-provider";
import { formatApproxVnd, parseApproxVndPref, type ApproxVndPref } from "@/lib/ui/approx-vnd";
import { cn } from "@/lib/utils";

/** D30/D34: cài đặt quy đổi phụ ≈ ₫, lưu trên Turso (đồng bộ mọi thiết bị). */
export function useApproxVndPref(): [ApproxVndPref | null, (next: ApproxVndPref | null) => void] {
  const [value, set] = usePreference("approx-vnd");
  const pref = parseApproxVndPref(
    value === undefined || value === null ? null : JSON.stringify(value),
  );
  const save = useCallback((next: ApproxVndPref | null) => set(next), [set]);
  return [pref, save];
}

/**
 * "≈ 5.100.000 ₫" nhỏ cạnh một số chính (D30). Chỉ hiện khi sổ ở JPY và người dùng đã bật ở
 * Cài đặt → Đơn vị tiền. Mặc định không vẽ gì.
 */
export function ApproxVnd({
  value,
  className,
  testId = "approx-vnd",
}: {
  value: number;
  className?: string;
  testId?: string;
}) {
  const currency = useCurrency();
  const [pref] = useApproxVndPref();
  if (currency !== "JPY" || !pref?.enabled) return null;
  const text = formatApproxVnd(value, pref);
  if (!text) return null;
  return (
    <span
      data-testid={testId}
      className={cn(
        "num type-caption font-medium whitespace-nowrap text-muted-foreground",
        className,
      )}
    >
      {text}
    </span>
  );
}
