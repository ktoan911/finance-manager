"use client";

import { useCallback } from "react";
import { usePreference } from "@/components/providers/preferences-provider";

/**
 * Thông báo "đã đóng" (UX #26), lưu trên Turso (D34) nên đóng một lần là ẩn trên mọi thiết bị.
 * Giá trị có sẵn từ server ngay lần vẽ đầu, không nháy.
 */
export function useDismissed(key: string): [boolean, () => void] {
  const [value, set] = usePreference("dismissed");
  const list = Array.isArray(value)
    ? (value as unknown[]).filter((k) => typeof k === "string")
    : [];
  const dismissed = list.includes(key);
  const dismiss = useCallback(() => {
    if (!dismissed) set([...list, key]);
  }, [dismissed, list, set, key]);
  return [dismissed, dismiss];
}
