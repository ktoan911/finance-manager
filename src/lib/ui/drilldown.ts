import {
  TIME_FILTER_PARAM_KEYS,
  timeFilterToSearchParams,
  transactionQueryToSearchParams,
  type TimeFilter,
  type TransactionType,
} from "@/contracts";
import type { DateRange } from "@/domain/dates";

/** Tham số URL lưu trang nguồn nội bộ khi drill-down ("Về Tổng quan"). */
export const BACK_PARAM = "back";

const SAFE_BASE = "http://so-tien.invalid";

/**
 * Chỉ chấp nhận đường dẫn nội bộ (FE-1, chống open redirect):
 * - bắt đầu bằng đúng một "/" (không "//", không "/\\");
 * - không có ký tự điều khiển, tab, CR/LF, khoảng trắng đầu/cuối hay "\\" (trình duyệt bỏ/đổi
 *   các ký tự này khi phân tích URL, "/\t/evil" sẽ thành "//evil");
 * - phân tích bằng `URL` với base cố định vẫn ở cùng origin và đường dẫn không bắt đầu "//".
 * Trả về dạng chuẩn hóa `pathname + search + hash`, hoặc `null`.
 */
export function safeBackHref(value: string | undefined | null): string | null {
  if (!value || value.length > 2048) return null;
  if (/[\u0000-\u001F\u007F\\]/.test(value) || value !== value.trim()) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  let url: URL;
  try {
    url = new URL(value, SAFE_BASE);
  } catch {
    return null;
  }
  if (url.origin !== SAFE_BASE || url.pathname.startsWith("//")) return null;
  // Chỉ quay về các trang của ứng dụng.
  if (!(url.pathname in PAGE_NAMES)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

export const PAGE_NAMES: Record<string, string> = {
  "/": "Trang chủ",
  "/tong-quan": "Tổng quan",
  "/giao-dich": "Giao dịch",
  "/ngan-sach": "Ngân sách",
  "/dong-tien": "Dòng tiền",
  "/tai-khoan": "Tài khoản",
  "/cai-dat": "Cài đặt",
  "/bao-cao": "Báo cáo",
  "/nguoi": "Chi hộ và chia tiền",
};

export function pageNameOf(href: string): string {
  const [path = "/", query = ""] = href.split("?");
  // D26: liên kết cũ "/?range=…" là Tổng quan (trang chủ chuyển hướng sang /tong-quan).
  if (path === "/" && hasTimeFilterParams(new URLSearchParams(query))) return "Tổng quan";
  return PAGE_NAMES[path] ?? "trang trước";
}

/** URL có tham số bộ lọc thời gian (`timeFilterToSearchParams`) không. */
export function hasTimeFilterParams(params: URLSearchParams): boolean {
  return TIME_FILTER_PARAM_KEYS.some((k) => params.has(k));
}

export function rangeToCustom(range: DateRange): TimeFilter {
  return { kind: "custom", start: range.start, endExclusive: range.endExclusive };
}

/** Liên kết sang Giao dịch với đúng bộ lọc (drill-down từ số liệu). */
export function transactionsHref(opts: {
  time: TimeFilter;
  categoryId?: string;
  accountId?: string;
  type?: TransactionType;
  back?: string;
}): string {
  const params = transactionQueryToSearchParams({
    time: opts.time,
    categoryId: opts.categoryId,
    accountId: opts.accountId,
    type: opts.type,
  });
  if (opts.back) params.set(BACK_PARAM, opts.back);
  return `/giao-dich?${params.toString()}`;
}

/** URL hiện tại của trang có bộ lọc thời gian (dùng làm `back`). */
export function pageHref(path: string, time: TimeFilter, extra?: Record<string, string>): string {
  const params = timeFilterToSearchParams(time);
  for (const [k, v] of Object.entries(extra ?? {})) params.set(k, v);
  return `${path}?${params.toString()}`;
}
