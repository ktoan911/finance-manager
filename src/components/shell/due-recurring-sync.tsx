"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import { useMoney } from "@/components/providers/currency-provider";

export type SyncDueRecurring = () => Promise<
  Result<{ recorded: { name: string; amount: number }[]; failed: { name: string }[] }>
>;

/** Mở lại app sau chừng này thì kiểm tra lại (app trên điện thoại có thể mở suốt nhiều ngày). */
const RECHECK_MS = 60 * 60 * 1000;

/** D67: lúc mở app, ghi các khoản định kỳ đã đến hạn mà cron sáng chưa ghi. */
export function DueRecurringSync({ sync }: { sync: SyncDueRecurring }) {
  const router = useRouter();
  const money = useMoney();
  const last = useRef(0);
  const latest = useRef({ router, money, sync });
  useEffect(() => {
    latest.current = { router, money, sync };
  });
  useEffect(() => {
    const run = async () => {
      if (document.visibilityState !== "visible" || Date.now() - last.current < RECHECK_MS) return;
      last.current = Date.now();
      const { router, money, sync } = latest.current;
      try {
        const r = await sync();
        if (!r.ok) return;
        if (r.data.recorded.length > 0) {
          toast.success(
            `Đã tự ghi: ${r.data.recorded.map((x) => `${x.name} ${money.format(x.amount)}`).join(", ")}.`,
          );
          router.refresh();
        }
        if (r.data.failed.length > 0)
          toast.error(
            `Chưa tự ghi được: ${r.data.failed.map((x) => x.name).join(", ")}. Kiểm tra tài khoản và danh mục của lịch.`,
          );
      } catch {
        // Mất mạng: lần mở sau thử lại.
        last.current = 0;
      }
    };
    void run();
    document.addEventListener("visibilitychange", run);
    return () => document.removeEventListener("visibilitychange", run);
  }, []);
  return null;
}
