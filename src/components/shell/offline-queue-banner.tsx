"use client";

/**
 * D56: dải báo các khoản ghi lúc mất mạng còn chờ gửi; có mạng là tự gửi (idempotent), không gửi
 * được vì máy chủ từ chối thì cho xem lý do và xóa.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { CloudOff, RefreshCw, Trash2 } from "lucide-react";
import type { TransactionActions } from "@/components/transactions/transaction-form";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import {
  OFFLINE_QUEUE_EVENT,
  flushQueue,
  parseSnapshot,
  queueSnapshot,
  queuedItems,
  removeQueued,
} from "@/lib/offline-queue";

function subscribeQueue(cb: () => void) {
  window.addEventListener(OFFLINE_QUEUE_EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(OFFLINE_QUEUE_EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}
function subscribeOnline(cb: () => void) {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
}

export function OfflineQueueBanner({
  actions,
}: {
  actions: Pick<TransactionActions, "createTransaction" | "createTransfer">;
}) {
  const money = useMoney();
  const router = useRouter();
  const raw = useSyncExternalStore(subscribeQueue, queueSnapshot, () => "[]");
  const items = useMemo(() => parseSnapshot(raw), [raw]);
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const flush = useCallback(async () => {
    if (busy.current || queuedItems().length === 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    busy.current = true;
    setSending(true);
    try {
      const r = await flushQueue(actions);
      if (r.sent > 0) {
        toast.success(`Đã gửi ${r.sent} khoản ghi lúc mất mạng.`);
        router.refresh();
      }
    } finally {
      busy.current = false;
      setSending(false);
    }
  }, [actions, router]);

  useEffect(() => {
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    const first = window.setTimeout(() => void flush(), 0);
    const t = window.setInterval(() => void flush(), 30_000);
    return () => {
      window.removeEventListener("online", onOnline);
      window.clearTimeout(first);
      window.clearInterval(t);
    };
  }, [flush]);

  if (items.length === 0 && online) return null;
  const failed = items.filter((x) => x.lastError);
  const waiting = items.length - failed.length;

  return (
    <div
      className="mx-auto mb-3 flex w-full max-w-5xl flex-col gap-2 rounded-xl border border-warning/50 bg-warning-surface p-3 text-sm"
      role="status"
      data-testid="offline-queue"
    >
      <p className="flex flex-wrap items-center gap-2 font-medium">
        <CloudOff aria-hidden="true" className="size-4" />
        {!online ? "Đang mất mạng. " : ""}
        {waiting > 0
          ? `${waiting} khoản ghi đang chờ gửi lên${online ? "" : " khi có mạng"}.`
          : !online
            ? "Vẫn ghi được giao dịch mới: app lưu tạm và tự gửi khi có mạng."
            : ""}
        {online && waiting > 0 ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void flush()}
            disabled={sending}
          >
            <RefreshCw aria-hidden="true" className={sending ? "animate-spin" : ""} />
            Gửi ngay
          </Button>
        ) : null}
      </p>
      {failed.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {failed.map((x) => {
            const input = x.input as { amount?: number; date?: string; merchant?: string | null };
            return (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="num">
                  {input.date} ·{" "}
                  {input.merchant ?? (x.kind === "transfer" ? "Chuyển" : "Giao dịch")}{" "}
                  {typeof input.amount === "number" ? money.format(Math.abs(input.amount)) : ""}:
                  không gửi được ({x.lastError}). Ghi lại bằng tay rồi xóa khoản này.
                </span>
                <Button type="button" size="sm" variant="ghost" onClick={() => removeQueued(x.id)}>
                  <Trash2 aria-hidden="true" />
                  Xóa
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
