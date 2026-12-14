"use client";

import { useCallback, useState } from "react";

/**
 * Kích thước nội dung của phần tử (ResizeObserver). `{0,0}` trước lần đo đầu (và phía server),
 * nên phần tử nên tự giữ chiều cao bằng CSS để không nhảy bố cục.
 */
export function useElementSize<T extends HTMLElement>(): [
  (node: T | null) => void,
  { width: number; height: number },
] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const ref = useCallback((node: T | null) => {
    if (!node) return;
    const measure = (w: number, h: number) =>
      setSize((s) =>
        s.width === Math.round(w) && s.height === Math.round(h)
          ? s
          : { width: Math.round(w), height: Math.round(h) },
      );
    const rect = node.getBoundingClientRect();
    measure(rect.width, rect.height);
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box) measure(box.width, box.height);
    });
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}
