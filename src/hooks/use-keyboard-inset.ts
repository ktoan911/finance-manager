"use client";

import { useEffect, useState } from "react";

/**
 * iPhone (Safari/PWA): bàn phím ảo không làm nhỏ layout viewport, nên ngăn kéo dính đáy màn hình
 * (`position: fixed; bottom: 0`) bị bàn phím che mất ô đang nhập. Đọc `visualViewport` để biết
 * bàn phím chiếm bao nhiêu và vùng còn nhìn thấy cao bao nhiêu.
 */
export function useKeyboardInset(active: boolean): { inset: number; visibleHeight: number | null } {
  const [state, setState] = useState<{ inset: number; visibleHeight: number | null }>({
    inset: 0,
    visibleHeight: null,
  });
  useEffect(() => {
    const vv = typeof window === "undefined" ? null : window.visualViewport;
    if (!active || !vv) return;
    const update = () => {
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      // Dưới ~80px là thanh công cụ trình duyệt co giãn, không phải bàn phím.
      setState(
        inset > 80
          ? { inset, visibleHeight: Math.round(vv.height) }
          : { inset: 0, visibleHeight: null },
      );
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      setState({ inset: 0, visibleHeight: null });
    };
  }, [active]);
  return state;
}
