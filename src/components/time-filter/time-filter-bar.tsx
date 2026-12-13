"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import {
  shiftTimeFilter,
  TIME_FILTER_LABELS,
  timeFilterToSearchParams,
  type TimeFilter,
  type TimeFilterNavVM,
} from "@/contracts";
import { rangeContains, type DateRange, type LocalDate, type PeriodKind } from "@/domain/dates";
import { cn } from "@/lib/utils";
import { fmtRange } from "@/lib/ui/format";

const navBtn =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg border border-input bg-card text-foreground hover:bg-muted";

/**
 * Bộ lọc thời gian dùng chung (design-spec "Điều hướng và bộ lọc"): ngay dưới tên trang.
 * Trạng thái nằm trên URL (`?range=payPeriod&anchor=…`); trước/sau là liên kết nên nút Back
 * của trình duyệt quay về đúng khoảng cũ.
 */
export function TimeFilterBar({
  filter,
  range,
  today,
  payDay,
  nav,
  kinds = ["payPeriod", "month", "quarter", "year"],
  className,
  children,
}: {
  filter: TimeFilter;
  range: DateRange;
  today: LocalDate;
  payDay: number;
  /** Điều hướng do backend tính (D4c). */
  nav?: TimeFilterNavVM;
  kinds?: readonly PeriodKind[];
  className?: string;
  /** Phần thêm cuối hàng (ví dụ "Về Tổng quan"). */
  children?: React.ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const ctx = { payDay };

  const hrefFor = (next: TimeFilter) => {
    const params = new URLSearchParams(searchParams.toString());
    params.delete("page");
    params.delete("day");
    timeFilterToSearchParams(next, params);
    return `${pathname}?${params.toString()}`;
  };

  // FE-6 (D4c): trước/sau lấy từ backend (kỳ đã lưu / lịch lương theo lịch sử), không tự tính
  // theo ngày lương hiện tại. Chỉ khoảng tùy chọn (hoặc VM chưa có `nav`) mới dịch ở client.
  const prevHref =
    nav && filter.kind !== "custom"
      ? hrefFor({ kind: filter.kind, anchor: nav.prevAnchor })
      : hrefFor(shiftTimeFilter(filter, -1, ctx));
  const nextHref =
    nav && filter.kind !== "custom"
      ? hrefFor({ kind: filter.kind, anchor: nav.nextAnchor })
      : hrefFor(shiftTimeFilter(filter, 1, ctx));
  const isCurrent = rangeContains(range, today);
  const currentKind: PeriodKind =
    filter.kind === "custom" ? (kinds[0] ?? "payPeriod") : filter.kind;
  const currentHref = hrefFor({ kind: currentKind, anchor: today });
  const label = fmtRange(range, today);

  return (
    <div
      role="group"
      aria-label="Khoảng thời gian"
      className={cn("flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center", className)}
    >
      <label className="sr-only" htmlFor="time-filter-kind">
        Khoảng thời gian
      </label>
      <select
        id="time-filter-kind"
        value={filter.kind}
        onChange={(e) => {
          const kind = e.target.value as PeriodKind;
          const anchor = isCurrent ? today : range.start;
          startTransition(() => router.push(hrefFor({ kind, anchor })));
        }}
        className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm font-medium sm:w-40"
      >
        {kinds.map((k) => (
          <option key={k} value={k}>
            {TIME_FILTER_LABELS[k]}
          </option>
        ))}
        {filter.kind === "custom" ? <option value="custom">Khoảng tùy chọn</option> : null}
      </select>

      <div className="flex items-center gap-2">
        <Link href={prevHref} className={navBtn} aria-label="Khoảng trước" scroll={false}>
          <ChevronLeft aria-hidden="true" className="size-5" />
        </Link>
        <p
          className="num min-w-36 flex-1 text-center text-base font-semibold sm:flex-none"
          aria-live="polite"
          data-testid="time-filter-range"
        >
          <span className="sr-only">Đang xem </span>
          {label}
        </p>
        <Link href={nextHref} className={navBtn} aria-label="Khoảng sau" scroll={false}>
          <ChevronRight aria-hidden="true" className="size-5" />
        </Link>
        {pending ? (
          <Loader2 aria-hidden="true" className="size-4 animate-spin text-muted-foreground" />
        ) : null}
      </div>
      <p role="status" className="sr-only">
        {pending ? `Đang cập nhật số liệu cho ${label}…` : ""}
      </p>
      {!isCurrent || filter.kind === "custom" ? (
        <Link
          href={currentHref}
          className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Về kỳ hiện tại
        </Link>
      ) : null}
      {children}
    </div>
  );
}
