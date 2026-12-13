import {
  timeFilterToSearchParams,
  transactionQueryToSearchParams,
  type TimeFilter,
  type TransactionType,
} from "@/contracts";
import type { DateRange } from "@/domain/dates";

/** Tham số URL lưu trang nguồn nội bộ khi drill-down ("Về Tổng quan"). */
export const BACK_PARAM = "back";

/** Chỉ chấp nhận đường dẫn nội bộ ("/…", không "//"), tránh mở chuyển hướng ra ngoài. */
export function safeBackHref(value: string | undefined | null): string | null {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\"))
    return null;
  return value;
}

export const PAGE_NAMES: Record<string, string> = {
  "/": "Tổng quan",
  "/giao-dich": "Giao dịch",
  "/ngan-sach": "Ngân sách",
  "/dong-tien": "Dòng tiền",
  "/tai-khoan": "Tài khoản",
  "/cai-dat": "Cài đặt",
  "/bao-cao": "Báo cáo",
  "/nguoi": "Chi hộ và chia tiền",
};

export function pageNameOf(href: string): string {
  const path = href.split("?")[0] ?? "/";
  return PAGE_NAMES[path] ?? "trang trước";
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
