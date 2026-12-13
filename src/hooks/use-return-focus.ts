"use client";

import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

/**
 * FE-2: hộp thoại mở bằng state (không có `Dialog.Trigger`) thì Radix không biết trả focus về đâu.
 * Ghi lại phần tử đang focus lúc hộp thoại mở, rồi trả focus về đó khi đóng hoặc khi hộp thoại bị
 * gỡ khỏi cây. Dùng: `const onCloseAutoFocus = useReturnFocus(open)`.
 */
export function useReturnFocus(open: boolean) {
  const opener = useRef<HTMLElement | null>(null);

  // Layout effect chạy trước khi Radix chuyển focus vào hộp thoại (FocusScope dùng useEffect).
  useLayoutEffect(() => {
    if (!open || opener.current !== null) return;
    const el = document.activeElement;
    if (el instanceof HTMLElement && el !== document.body) opener.current = el;
  }, [open]);

  const restore = useCallback(() => {
    const el = opener.current;
    opener.current = null;
    if (el && el.isConnected) el.focus();
  }, []);

  // Hộp thoại bị gỡ khỏi cây (render có điều kiện): trả focus sau khi Radix dọn xong.
  useEffect(() => {
    return () => {
      const el = opener.current;
      if (!el) return;
      setTimeout(() => {
        if (
          el.isConnected &&
          (document.activeElement === document.body || document.activeElement === null)
        ) {
          el.focus();
        }
      }, 0);
    };
  }, []);

  useEffect(() => {
    if (!open && opener.current) restore();
  }, [open, restore]);

  return useCallback(
    (event: Event) => {
      if (opener.current) {
        event.preventDefault();
        restore();
      }
    },
    [restore],
  );
}
