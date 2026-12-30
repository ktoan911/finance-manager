"use client";

import { showCurrencyChanged } from "@/hooks/use-action-form";

import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { RotateCw, Search } from "lucide-react";
import type {
  MatchPlannedItemInput,
  PlannedItemRef,
  PlannedItemResult,
  Result,
  UnmatchPlannedItemInput,
} from "@/contracts";
import type { MatchCandidatesQuery, MatchCandidatesVM, MatchCandidateVM } from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { Skeleton } from "@/components/ui/skeleton";
import { describeTransaction } from "@/components/transactions/transaction-list";
import { ChipGroup, SidePanel, StatusPill } from "@/components/cashflow/w2-ui";
import { RemainderChoice, compareAmounts, type RemainderMode } from "./remainder-choice";
import { fmtDate } from "@/lib/ui/format";
import { TRANSACTION_TYPE_UI } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

export interface MatchActions {
  findMatchCandidates: (q: MatchCandidatesQuery) => Promise<Result<MatchCandidatesVM>>;
  matchPlannedItem: (input: MatchPlannedItemInput) => Promise<Result<PlannedItemResult>>;
  unmatchPlannedItem: (input: UnmatchPlannedItemInput) => Promise<Result<PlannedItemResult>>;
}

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; vm: MatchCandidatesVM };

const candidateId = (c: MatchCandidateVM) => c.transaction?.id ?? c.plannedItem?.id ?? "";

/**
 * "Khớp với giao dịch" (wave2-spec §4): gợi ý bằng quy tắc thấy được, tìm thủ công theo khoảng
 * ngày/từ khóa, tác động lên dự báo, xác nhận. Nhiều ứng viên ngang nhau → để trống lựa chọn.
 */
export function MatchPanel({
  open,
  onOpenChange,
  planned,
  today,
  actions,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  planned: PlannedItemRef;
  today: LocalDate;
  actions: Pick<MatchActions, "findMatchCandidates" | "matchPlannedItem">;
}) {
  const money = useMoney();
  const router = useRouter();
  const moneyEpoch = useMoneyEpoch();
  const [mode, setMode] = useState<"suggest" | "search">("suggest");
  const [searchDays, setSearchDays] = useState(7);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState<{ searchDays: number; q: string }>({ searchDays: 7, q: "" });
  const [nonce, setNonce] = useState(0);
  const queryKey = `${query.searchDays}|${query.q}|${nonce}`;
  const [loaded, setLoaded] = useState<{ key: string; state: LoadState } | null>(null);
  const state: LoadState = loaded?.key === queryKey ? loaded.state : { kind: "loading" };
  const [selected, setSelected] = useState<string>("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [remainder, setRemainder] = useState<RemainderMode | null>(null);
  const [remainderDate, setRemainderDate] = useState("");
  const [remainderError, setRemainderError] = useState<string | null>(null);
  const [largeGapAsk, setLargeGapAsk] = useState(false);
  const listName = useId();
  const { findMatchCandidates } = actions;
  const load = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    findMatchCandidates({
      plannedItemId: planned.id,
      searchDays: query.searchDays,
      q: query.q || undefined,
    })
      .then((r) => {
        if (cancelled) return;
        if (r.ok) {
          setLoaded({ key: queryKey, state: { kind: "ready", vm: r.data } });
          setSelected((cur) => cur || r.data.autoSelectedId || "");
        } else setLoaded({ key: queryKey, state: { kind: "error", message: r.error.message } });
      })
      .catch(() => {
        if (!cancelled)
          setLoaded({ key: queryKey, state: { kind: "error", message: "Chưa tải được gợi ý." } });
      });
    return () => {
      cancelled = true;
    };
  }, [open, queryKey, query, planned.id, findMatchCandidates]);

  const all = state.kind === "ready" ? state.vm.candidates : [];
  const shown =
    mode === "suggest" ? all.filter((c) => c.amountMatches && !c.alreadyMatchedElsewhere) : all;
  const chosen = all.find((c) => candidateId(c) === selected) ?? null;
  const actual = chosen?.transaction
    ? Math.abs(chosen.transaction.signedAmount) || chosen.transaction.amount
    : null;
  const cmp = actual === null ? null : compareAmounts(planned.amount, actual);

  const confirm = async (acknowledged = false) => {
    if (!chosen?.transaction) {
      setError("Chọn một giao dịch để tiếp tục.");
      return;
    }
    if (cmp?.shortfall && !remainder) {
      setRemainderError("Chọn giữ phần còn lại hoặc đóng kế hoạch.");
      return;
    }
    // D20: lệch số tiền > 20% thì hỏi lại trước khi khớp.
    if (cmp?.large && !acknowledged) {
      setLargeGapAsk(true);
      return;
    }
    setLargeGapAsk(false);
    if (pending) return;
    setPending(true);
    setError(null);
    setRowError(null);
    try {
      const r = await actions.matchPlannedItem({
        moneyEpoch,
        plannedItemId: planned.id,
        transactionId: chosen.transaction.id,
        ...(cmp?.shortfall
          ? {
              remainder: remainder ?? undefined,
              remainderDate:
                remainder === "keep" && isLocalDate(remainderDate) ? remainderDate : undefined,
            }
          : {}),
      });
      if (r.ok) {
        toast.success("Đã khớp kế hoạch với giao dịch.", {
          action: {
            label: "Xem khoản sắp thu/chi",
            onClick: () => router.push("/dong-tien?tab=ke-hoach"),
          },
        });
        onOpenChange(false);
        router.refresh();
      } else if (showCurrencyChanged(r.error)) {
        setError(r.error.message);
      } else if (r.error.code === "CONFLICT") {
        setRowError({
          id: chosen.transaction.id,
          message: "Giao dịch này đã được khớp ở nơi khác.",
        });
        load();
      } else if (r.error.fieldErrors?.remainder)
        setRemainderError(r.error.fieldErrors.remainder[0]!);
      else
        setError(
          r.error.fieldErrors
            ? (Object.values(r.error.fieldErrors).flat()[0] ?? r.error.message)
            : r.error.message,
        );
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
      title="Khớp với giao dịch"
      testId="match-panel"
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={pending}
            className="hidden sm:inline-flex"
          >
            Hủy
          </Button>
          <Button
            type="button"
            onClick={() => void confirm()}
            disabled={pending || !chosen?.transaction}
            data-testid="match-confirm"
          >
            {pending ? "Đang xác nhận…" : "Xác nhận khớp"}
          </Button>
        </>
      }
    >
      <div
        className="rounded-lg border border-border bg-muted/50 p-3 text-sm"
        data-testid="match-source"
      >
        <p className="font-semibold">
          {planned.label} · <span className="num">{fmtDate(planned.date, today)}</span> ·{" "}
          <span className="num">{money.format(planned.amount)}</span>
        </p>
        <p className="text-muted-foreground">
          {planned.direction === "in" ? "Thu" : "Chi"} · {planned.account.name}
          {planned.overdue ? ` · Quá hạn từ ${fmtDate(planned.date, today)}` : ""}
        </p>
      </div>

      <ChipGroup
        label="Cách tìm"
        value={mode}
        onChange={setMode}
        options={[
          { value: "suggest", label: "Gợi ý" },
          { value: "search", label: "Tìm giao dịch" },
        ]}
      />

      {mode === "search" ? (
        <form
          className="grid grid-cols-[1fr_auto] items-end gap-2"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery({ searchDays, q: q.trim() });
          }}
        >
          <Field label="Từ khóa (cửa hàng, ghi chú)">
            {(p) => (
              <Input
                {...p}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                maxLength={100}
                autoFocus
              />
            )}
          </Field>
          <Button type="submit" variant="outline" aria-label="Tìm giao dịch">
            <Search aria-hidden="true" />
          </Button>
          <Field label="Khoảng ngày quanh ngày kế hoạch" className="col-span-2">
            {(p) => (
              <NativeSelect
                {...p}
                value={searchDays}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSearchDays(v);
                  setQuery({ searchDays: v, q: q.trim() });
                }}
              >
                {[3, 7, 14, 31, 62].map((d) => (
                  <option key={d} value={d}>
                    ± {d} ngày
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </form>
      ) : null}

      <section
        aria-label="Giao dịch ứng viên"
        aria-busy={state.kind === "loading"}
        className="flex flex-col gap-2"
      >
        {state.kind === "ready" ? (
          <p className="num type-caption font-medium text-muted-foreground">
            Tìm từ {fmtDate(state.vm.searchRange.start, today)} đến trước{" "}
            {fmtDate(state.vm.searchRange.endExclusive, today)}. Ưu tiên cùng ngày, sau đó ngày gần
            nhất.
          </p>
        ) : null}
        {state.kind === "loading" ? (
          <>
            <p role="status" className="sr-only">
              Đang tải gợi ý…
            </p>
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </>
        ) : state.kind === "error" ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-2 rounded-lg border border-negative/40 bg-negative-surface p-3 text-sm text-negative"
          >
            Chưa tải được gợi ý.
            <Button type="button" variant="outline" size="sm" onClick={load}>
              <RotateCw aria-hidden="true" />
              Thử lại
            </Button>
          </div>
        ) : shown.length === 0 ? (
          <p
            className="rounded-lg border border-dashed border-border p-3 text-sm"
            data-testid="match-empty"
          >
            {mode === "suggest"
              ? "Chưa có gợi ý. Chọn Tìm giao dịch để đổi khoảng ngày."
              : "Không có giao dịch khớp bộ lọc. Kiểm tra hoặc thêm giao dịch trong Giao dịch rồi thử lại."}
          </p>
        ) : (
          <fieldset>
            <legend className="sr-only">Chọn giao dịch để khớp</legend>
            {state.vm.autoSelectedId === null && shown.length > 1 && mode === "suggest" ? (
              <p className="mb-2 text-sm text-muted-foreground">
                Có nhiều giao dịch ngang nhau. Xem lý do từng dòng rồi chọn một giao dịch.
              </p>
            ) : null}
            <ul className="flex flex-col gap-2" data-testid="match-candidates">
              {shown.map((c) => {
                const id = candidateId(c);
                const t = c.transaction;
                const disabled = c.alreadyMatchedElsewhere;
                return (
                  <li key={id}>
                    <label
                      className={cn(
                        "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm",
                        selected === id ? "border-primary bg-accent" : "border-input bg-card",
                        disabled && "cursor-not-allowed opacity-70",
                      )}
                    >
                      <input
                        type="radio"
                        name={listName}
                        value={id}
                        checked={selected === id}
                        disabled={disabled}
                        onChange={() => {
                          setSelected(id);
                          setRemainder(null);
                          setRemainderError(null);
                          setError(null);
                        }}
                        className="mt-1 size-4 accent-[var(--primary)]"
                      />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex flex-wrap items-baseline justify-between gap-2 font-medium">
                          <span className="min-w-0 truncate">
                            <span className="num">{t ? fmtDate(t.date, today) : ""}</span> ·{" "}
                            {t ? describeTransaction(t) : c.plannedItem?.label}
                          </span>
                          <span className="num">
                            {money.format(t?.amount ?? c.plannedItem?.amount ?? 0)}
                          </span>
                        </span>
                        {t ? (
                          <span className="text-muted-foreground">
                            {t.toAccount
                              ? `${t.account.name} → ${t.toAccount.name}`
                              : t.account.name}{" "}
                            · {TRANSACTION_TYPE_UI[t.type].label}
                            {c.dayDiff !== 0 ? ` · lệch ${Math.abs(c.dayDiff)} ngày` : ""}
                          </span>
                        ) : null}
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
                        {disabled ? (
                          <StatusPill tone="warn">Đã được khớp ở nơi khác</StatusPill>
                        ) : null}
                        {rowError?.id === id ? (
                          <span role="alert" className="text-sm font-medium text-negative">
                            {rowError.message}
                          </span>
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

      {chosen?.transaction && cmp ? (
        <>
          <RemainderChoice
            planned={planned.amount}
            actual={actual!}
            plannedDate={planned.date}
            value={remainder}
            onChange={(v) => {
              setRemainder(v);
              setRemainderError(null);
            }}
            date={remainderDate}
            onDateChange={setRemainderDate}
            error={remainderError}
            today={today}
          />
          {cmp.large ? (
            <p
              role="status"
              className="num rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-sm font-medium text-warning"
            >
              Hai khoản lệch {cmp.pct}% ({money.format(Math.abs(cmp.gap))}). Kiểm tra đúng giao dịch
              trước khi khớp.
            </p>
          ) : null}
          <section
            aria-label="Tác động"
            className="rounded-lg border border-border p-3 text-sm"
            data-testid="match-impact"
          >
            <h3 className="font-semibold">Tác động lên dự báo</h3>
            <p className="num mt-1">
              {planned.label} · {fmtDate(planned.date, today)} · {planned.account.name} ·{" "}
              {money.format(planned.amount)}
              {" ↔ "}
              {fmtDate(chosen.transaction.date, today)} · {chosen.transaction.account.name} ·{" "}
              {money.format(actual!)}
            </p>
            <p className="num mt-1">
              {cmp.shortfall && remainder === "keep"
                ? `Khoản kế hoạch rời dự báo, phần còn lại ${money.format(cmp.gap)} vẫn dự kiến.`
                : `Khoản kế hoạch ${money.format(planned.amount)} ngày ${fmtDate(planned.date, today)} sẽ rời dự báo.`}
            </p>
            <Link
              href="/dong-tien?tab=ke-hoach"
              className="mt-1 inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
            >
              Xem khoản sắp thu/chi
            </Link>
          </section>
        </>
      ) : null}
      <ConfirmDialog
        open={largeGapAsk}
        onOpenChange={setLargeGapAsk}
        title="Hai khoản lệch nhiều. Vẫn khớp?"
        cancelLabel="Quay lại"
        confirmLabel="Vẫn khớp"
        pending={pending}
        pendingLabel="Đang xác nhận…"
        onConfirm={() => void confirm(true)}
      >
        {cmp ? (
          <p className="num">
            Kế hoạch {money.format(planned.amount)}, giao dịch {money.format(actual ?? 0)}: lệch{" "}
            {cmp.pct}
            %.
          </p>
        ) : null}
      </ConfirmDialog>
      <FormError message={error} />
    </SidePanel>
  );
}

/** Xác nhận "Bỏ khớp hai khoản này?" (wave2-spec §4 bước 2). */
export function UnmatchDialog({
  item,
  today,
  onOpenChange,
  unmatchPlannedItem,
}: {
  item: { plannedItemId: string; label: string; amount: number; date: LocalDate } | null;
  today: LocalDate;
  onOpenChange: (o: boolean) => void;
  unmatchPlannedItem: MatchActions["unmatchPlannedItem"];
}) {
  const money = useMoney();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    if (!item || pending) return;
    setPending(true);
    setError(null);
    try {
      const r = await unmatchPlannedItem({ plannedItemId: item.plannedItemId });
      if (r.ok) {
        toast.success("Đã bỏ khớp.");
        onOpenChange(false);
        router.refresh();
      } else setError(r.error.message);
    } catch {
      setError("Chưa xác nhận được kết quả. Thử lại để kiểm tra trạng thái thao tác.");
    } finally {
      setPending(false);
    }
  };
  return (
    <ConfirmDialog
      open={item !== null}
      onOpenChange={(o) => {
        if (!o) setError(null);
        onOpenChange(o);
      }}
      title="Bỏ khớp hai khoản này?"
      confirmLabel="Bỏ khớp"
      pendingLabel="Đang xác nhận…"
      pending={pending}
      destructive
      error={error}
      onConfirm={run}
    >
      {item ? (
        <>
          <p className="num">
            Khoản dự kiến {money.format(item.amount)} ngày {fmtDate(item.date, today)} sẽ trở lại dự
            báo nếu còn hiệu lực.
          </p>
          {item.date < today ? (
            <p className="num font-medium text-warning">
              Khoản này đã quá hạn từ {fmtDate(item.date, today)}.
            </p>
          ) : null}
          <p className="text-muted-foreground">Giao dịch thật vẫn xem được trong Giao dịch.</p>
        </>
      ) : null}
    </ConfirmDialog>
  );
}
