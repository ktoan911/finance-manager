"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { RotateCw } from "lucide-react";
import type { TransactionRowVM } from "@/contracts";
import type { MatchCandidatesVM } from "@/contracts/wave2";
import type { LocalDate } from "@/domain/dates";
import { formatYen } from "@/domain/money";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FormError } from "@/components/forms/field";
import { SidePanel, StatusPill } from "@/components/cashflow/w2-ui";
import { fmtDate } from "@/lib/ui/format";
import { TRANSACTION_TYPE_UI } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";
import type { MatchActions } from "./match-panel";

type Loaded = { ok: true; vm: MatchCandidatesVM } | { ok: false; message: string };

/**
 * "Khớp với kế hoạch" từ chi tiết giao dịch (wave2-spec §4): gợi ý khoản kế hoạch cùng hướng, gần
 * ngày; khớp xong khoản dự kiến rời dự báo. Dùng `getMatchCandidates({ transactionId })`.
 */
export function TransactionMatchPanel({
  open,
  onOpenChange,
  transaction,
  today,
  actions,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  transaction: TransactionRowVM;
  today: LocalDate;
  actions: Pick<MatchActions, "findMatchCandidates" | "matchPlannedItem">;
}) {
  const router = useRouter();
  const [nonce, setNonce] = useState(0);
  const [loaded, setLoaded] = useState<{ key: number; data: Loaded } | null>(null);
  const [selected, setSelected] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const name = useId();
  const { findMatchCandidates } = actions;
  const state = loaded?.key === nonce ? loaded.data : null;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    findMatchCandidates({ transactionId: transaction.id, searchDays: 31 })
      .then((r) => {
        if (cancelled) return;
        setLoaded({
          key: nonce,
          data: r.ok ? { ok: true, vm: r.data } : { ok: false, message: r.error.message },
        });
        if (r.ok) setSelected((cur) => cur || r.data.autoSelectedId || "");
      })
      .catch(
        () =>
          !cancelled &&
          setLoaded({ key: nonce, data: { ok: false, message: "Chưa tải được gợi ý." } }),
      );
    return () => {
      cancelled = true;
    };
  }, [open, nonce, transaction.id, findMatchCandidates]);

  const candidates = state?.ok ? state.vm.candidates.filter((c) => c.plannedItem) : [];
  const chosen = candidates.find((c) => c.plannedItem!.id === selected);

  const confirm = async () => {
    if (!chosen?.plannedItem) {
      setError("Chọn một khoản kế hoạch để tiếp tục.");
      return;
    }
    setPending(true);
    setError(null);
    try {
      const r = await actions.matchPlannedItem({
        plannedItemId: chosen.plannedItem.id,
        transactionId: transaction.id,
      });
      if (r.ok) {
        toast.success("Đã khớp kế hoạch với giao dịch.", {
          action: { label: "Xem dự báo đã cập nhật", onClick: () => router.push("/dong-tien") },
        });
        onOpenChange(false);
        router.refresh();
      } else if (r.error.code === "CONFLICT") {
        setError("Giao dịch này đã được khớp ở nơi khác.");
        setNonce((n) => n + 1);
      } else setError(r.error.message);
    } catch {
      setError("Chưa xác nhận được liên kết. Thử lại để kiểm tra trạng thái thao tác.");
    } finally {
      setPending(false);
    }
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title="Khớp với kế hoạch"
      testId="transaction-match-panel"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="hidden sm:inline-flex"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Hủy
          </Button>
          <Button type="button" onClick={confirm} disabled={pending} data-testid="tx-match-confirm">
            {pending ? "Đang xác nhận…" : "Xác nhận khớp"}
          </Button>
        </>
      }
    >
      <div className="rounded-lg border border-border bg-muted/50 p-3 text-sm">
        <p className="font-semibold">
          <span className="num">{fmtDate(transaction.date, today)}</span> ·{" "}
          {transaction.merchant ?? transaction.note ?? TRANSACTION_TYPE_UI[transaction.type].label}{" "}
          · <span className="num">{formatYen(transaction.amount)}</span>
        </p>
        <p className="text-muted-foreground">
          {TRANSACTION_TYPE_UI[transaction.type].label} ·{" "}
          {transaction.toAccount
            ? `${transaction.account.name} → ${transaction.toAccount.name}`
            : transaction.account.name}
        </p>
      </div>
      <section
        aria-label="Khoản kế hoạch ứng viên"
        aria-busy={state === null}
        className="flex flex-col gap-2"
      >
        {state === null ? (
          <>
            <p role="status" className="sr-only">
              Đang tải gợi ý…
            </p>
            <Skeleton className="h-16 w-full" />
          </>
        ) : !state.ok ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 rounded-lg border border-negative/40 bg-negative-surface p-3 text-sm text-negative"
          >
            Chưa tải được gợi ý.
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setNonce((n) => n + 1)}
            >
              <RotateCw aria-hidden="true" />
              Thử lại
            </Button>
          </div>
        ) : candidates.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-3 text-sm">
            Chưa có khoản kế hoạch phù hợp trong khoảng {fmtDate(state.vm.searchRange.start, today)}
            –{fmtDate(state.vm.searchRange.endExclusive, today)}. Thêm kế hoạch ở Dòng tiền nếu cần.
          </p>
        ) : (
          <fieldset>
            <legend className="sr-only">Chọn khoản kế hoạch để khớp</legend>
            <ul className="flex flex-col gap-2">
              {candidates.map((c) => {
                const p = c.plannedItem!;
                return (
                  <li key={p.id}>
                    <label
                      className={cn(
                        "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm",
                        selected === p.id ? "border-primary bg-accent" : "border-input bg-card",
                      )}
                    >
                      <input
                        type="radio"
                        name={name}
                        checked={selected === p.id}
                        onChange={() => setSelected(p.id)}
                        disabled={c.alreadyMatchedElsewhere}
                        className="mt-1 size-4 accent-[var(--primary)]"
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap justify-between gap-2 font-medium">
                          <span>
                            <span className="num">{fmtDate(p.date, today)}</span> · {p.label}
                          </span>
                          <span className="num">{formatYen(p.amount)}</span>
                        </span>
                        <span className="text-muted-foreground">
                          {p.account.name}
                          {p.overdue ? ` · Quá hạn từ ${fmtDate(p.date, today)}` : ""}
                        </span>
                        {c.reasons.map((r) => (
                          <span
                            key={r}
                            className={cn(
                              "type-caption font-medium",
                              c.amountMatches ? "text-muted-foreground" : "text-warning",
                            )}
                          >
                            {r}
                          </span>
                        ))}
                        {c.alreadyMatchedElsewhere ? (
                          <StatusPill tone="warn">Đã được khớp ở nơi khác</StatusPill>
                        ) : null}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </fieldset>
        )}
      </section>
      {chosen?.plannedItem ? (
        <p className="num text-sm">
          Khoản kế hoạch {formatYen(chosen.plannedItem.amount)} ngày{" "}
          {fmtDate(chosen.plannedItem.date, today)} sẽ rời dự báo.
        </p>
      ) : null}
      <FormError message={error} />
    </SidePanel>
  );
}
