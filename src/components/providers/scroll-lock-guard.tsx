"use client";

import { useEffect } from "react";

/** Lớp phủ Radix đang mở (hộp thoại, ngăn kéo, menu, popover). */
const OPEN_LAYER =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [data-radix-popper-content-wrapper], [data-slot="sheet-content"][data-state="open"]';

/**
 * D42: lưới an toàn cho lỗi "đơ trang" trên iPhone — nếu một lớp phủ Radix đã đóng mà vẫn để lại
 * `pointer-events: none` hoặc khóa cuộn (`data-scroll-locked`) trên `<body>`, gỡ ra sau một nhịp.
 * Khi còn lớp phủ đang mở thì không đụng tới.
 */
export function ScrollLockGuard() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const body = document.body;
        const locked =
          body.style.pointerEvents === "none" || body.hasAttribute("data-scroll-locked");
        if (!locked || document.querySelector(OPEN_LAYER)) return;
        body.style.pointerEvents = "";
        body.removeAttribute("data-scroll-locked");
      }, 400);
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["style", "data-scroll-locked"],
    });
    window.addEventListener("pageshow", check);
    window.addEventListener("focus", check);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("pageshow", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  return null;
}
