"use client";

import { useCallback, useSyncExternalStore } from "react";
import { useCurrency } from "@/components/providers/currency-provider";
import {
  APPROX_VND_EVENT,
  APPROX_VND_STORAGE_KEY,
  formatApproxVnd,
  parseApproxVndPref,
  type ApproxVndPref,
} from "@/lib/ui/approx-vnd";
import { cn } from "@/lib/utils";

function readRaw(): string | null {
  try {
    return window.localStorage.getItem(APPROX_VND_STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === APPROX_VND_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(APPROX_VND_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(APPROX_VND_EVENT, onChange);
  };
}

/**
 * D30: cài đặt quy đổi phụ ≈ ₫ của thiết bị này. Máy chủ và lần vẽ đầu luôn coi là tắt (không lệch
 * hydrate); sau khi hydrate mới đọc localStorage.
 */
export function useApproxVndPref(): [ApproxVndPref | null, (next: ApproxVndPref | null) => void] {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const pref = parseApproxVndPref(raw);
  const save = useCallback((next: ApproxVndPref | null) => {
    try {
      if (next) window.localStorage.setItem(APPROX_VND_STORAGE_KEY, JSON.stringify(next));
      else window.localStorage.removeItem(APPROX_VND_STORAGE_KEY);
    } catch {
      // Trình duyệt chặn lưu trữ: chỉ là tiện ích hiển thị, bỏ qua.
    }
    window.dispatchEvent(new Event(APPROX_VND_EVENT));
  }, []);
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
