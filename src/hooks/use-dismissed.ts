"use client";

import { useCallback, useSyncExternalStore } from "react";

const EVENT = "so-tien:dismissed-change";
const PREFIX = "so-tien:dismiss:";

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(PREFIX + key) === "1";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

/**
 * Thông báo "đã đóng" nhớ trên thiết bị (localStorage, UX #26). Máy chủ và lần vẽ đầu coi như ĐÃ
 * đóng để người đã đóng không thấy thông báo nháy lên rồi biến mất; người chưa đóng thấy nó ngay
 * sau khi hydrate. Trình duyệt chặn lưu trữ thì thông báo vẫn đóng được trong phiên hiện tại.
 */
export function useDismissed(key: string): [boolean, () => void] {
  const dismissed = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => true,
  );
  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(PREFIX + key, "1");
    } catch {
      // bỏ qua: vẫn phát sự kiện để ẩn trong phiên này nếu đọc lại được
    }
    window.dispatchEvent(new Event(EVENT));
  }, [key]);
  return [dismissed, dismiss];
}
