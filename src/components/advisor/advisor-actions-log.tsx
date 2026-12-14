"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Bot, Undo2 } from "lucide-react";
import { toast } from "sonner";
import type { AdvisorActionVM } from "@/contracts/advisor";
import { formatDateVi, tokyoDateOf } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import type { UndoAdvisorAction } from "./auto-actions";

const TIME = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Tokyo",
  hour: "2-digit",
  minute: "2-digit",
});

/** "13/12 · 11:40" theo giờ Tokyo (D12: dd/MM, có năm khi khác năm hiện tại). */
function when(ms: number): string {
  const day = tokyoDateOf(ms);
  const year = Number(tokyoDateOf(Date.now()).slice(0, 4));
  return `${formatDateVi(day, { referenceYear: year })} · ${TIME.format(ms)}`;
}

/**
 * D25b §4 "AI đã làm gần đây": nhật ký việc AI tự làm (tự phân bổ, nạp quỹ khi có tiền, tự bù
 * chi lố) kèm lý do, số tiền và nút Hoàn tác một chạm. Việc chỉ báo (không bù) không hoàn tác.
 */
export function AdvisorActionsLog({
  actions: initial,
  undo,
  className,
}: {
  actions: AdvisorActionVM[];
  undo: UndoAdvisorAction;
  className?: string;
}) {
  const router = useRouter();
  const id = useId();
  const [actions, setActions] = useState(initial);
  const [busy, setBusy] = useState<string | null>(null);
  if (actions.length === 0) return null;

  async function onUndo(a: AdvisorActionVM) {
    setBusy(a.id);
    try {
      const res = await undo({ id: a.id });
      if (res.ok) {
        setActions((list) => list.map((x) => (x.id === a.id ? res.data : x)));
        toast.success("Đã hoàn tác.");
        router.refresh();
      } else toast.error(res.error.message);
    } catch {
      toast.error("Chưa hoàn tác được. Thử lại nhé.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      aria-labelledby={`${id}-h`}
      data-testid="advisor-actions"
      className={
        "flex flex-col gap-2 rounded-xl border border-border bg-card p-4 lg:p-5 " +
        (className ?? "")
      }
    >
      <h2
        id={`${id}-h`}
        className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"
      >
        <Bot aria-hidden="true" className="size-4 text-primary" />
        AI đã làm gần đây
      </h2>
      <ul className="flex flex-col divide-y divide-border">
        {actions.slice(0, 5).map((a) => (
          <li key={a.id} className="flex flex-col gap-1 py-2" data-testid="advisor-action">
            <p className="num text-sm font-medium">
              {a.href ? (
                <Link href={a.href} className="underline-offset-4 hover:underline">
                  {a.title}
                </Link>
              ) : (
                a.title
              )}
            </p>
            <p className="type-caption text-muted-foreground">{a.reason}</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="num type-caption text-muted-foreground">{when(a.createdAt)}</span>
              {a.undoneAt ? (
                <span className="type-caption font-medium text-muted-foreground">Đã hoàn tác</span>
              ) : a.undoable ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  disabled={busy !== null}
                  onClick={() => void onUndo(a)}
                  aria-label={`Hoàn tác: ${a.title}`}
                >
                  <Undo2 aria-hidden="true" />
                  {busy === a.id ? "Đang hoàn tác…" : "Hoàn tác"}
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
