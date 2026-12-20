"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;
const TOKYO_OFFSET_MS = 9 * 3_600_000; // Asia/Tokyo không có giờ mùa hè

/**
 * D47: số trên trang chủ tự cập nhật mà không cần tải lại. Ghi giao dịch trên chính trang này đã
 * làm trang vẽ lại ngay (server action + revalidate); thành phần này lo phần còn lại: ghi từ thiết
 * bị khác, quay lại tab/ứng dụng, và sang ngày mới lúc 0:00 giờ Tokyo. Chỉ làm mới khi trang đang
 * hiện, để không tốn truy vấn khi để tab chạy nền.
 */
export function LiveRefresh({
  updatedAt,
  intervalMs = 30_000,
  className,
}: {
  /** "HH:MM" giờ Tokyo lúc máy chủ tính số liệu. */
  updatedAt: string;
  intervalMs?: number;
  className?: string;
}) {
  const router = useRouter();

  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      last = Date.now();
      router.refresh();
    };
    const onReturn = () => {
      if (Date.now() - last > 5_000) refresh();
    };
    const timer = window.setInterval(refresh, intervalMs);
    const now = Date.now();
    const toMidnight = DAY_MS - ((now + TOKYO_OFFSET_MS) % DAY_MS) + 1_000;
    const midnight = window.setTimeout(refresh, toMidnight);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("online", onReturn);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(midnight);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, [router, intervalMs]);

  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1.5 type-caption text-muted-foreground",
        className,
      )}
      data-testid="live-refresh"
    >
      <span aria-hidden="true" className="relative flex size-2">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-positive opacity-60 motion-reduce:hidden" />
        <span className="relative inline-flex size-2 rounded-full bg-positive" />
      </span>
      Cập nhật {updatedAt}
    </span>
  );
}
