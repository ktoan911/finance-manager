import { TIME_FILTER_PARAM_KEYS } from "@/contracts/time-filter";

/**
 * D31: Tổng quan đã gộp vào Trang chủ. `/tong-quan` (mọi tham số) và URL cũ của Tổng quan
 * `/?range=…` (có tham số bộ lọc thời gian) chuyển hướng 307 về `/`. Trả đường dẫn đích hoặc null.
 * Chạy ở `src/proxy.ts` để có mã 307 thật (redirect trong trang chạy sau khi đã stream layout).
 */
export function legacyRedirectTarget(pathname: string, search: URLSearchParams): string | null {
  if (pathname === "/tong-quan" || pathname === "/tong-quan/") return "/";
  if (pathname === "/" && TIME_FILTER_PARAM_KEYS.some((k) => search.has(k))) return "/";
  return null;
}
