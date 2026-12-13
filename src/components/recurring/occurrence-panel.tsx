"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { AccountRef } from "@/contracts";
import type { RecurringOccurrenceVM, RecurringRuleVM } from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { SidePanel, StatusPill } from "@/components/cashflow/w2-ui";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { ACCOUNT_TYPE_UI } from "@/lib/ui/labels";
import { occurrenceStatus } from "./labels";
import type { RecurringActions } from "./recurring-form";

/** Chi tiết một lần đến hạn: Sửa lần này, Bỏ qua lần này, Dùng lại lịch gốc, Sửa cả chuỗi. */
export function OccurrencePanel({
  open,
  onOpenChange,
  rule,
  occurrence,
  today,
  accounts,
  actions,
  onEditSeries,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  rule: RecurringRuleVM;
  occurrence: RecurringOccurrenceVM;
  today: LocalDate;
  accounts: AccountRef[];
  actions: Pick<RecurringActions, "modifyOccurrence" | "skipOccurrence" | "restoreOccurrence">;
  onEditSeries: () => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const formRef = useRef<HTMLFormElement>(null);
  const [editing, setEditing] = useState(false);
  const [date, setDate] = useState<string>(occurrence.date);
  const [amount, setAmount] = useState(String(occurrence.amount));
  const [accountId, setAccountId] = useState(
    occurrence.account.archived ? "" : occurrence.account.id,
  );
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(occurrence.confirmed);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [confirm, setConfirm] = useState<"skip" | "restore" | null>(null);
  const [confirmPending, setConfirmPending] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const all = { ...form.fieldErrors, ...errors };
  const ref = { ruleId: rule.id, originalDate: occurrence.originalDate };
  const canChange = occurrence.status !== "matched" && occurrence.status !== "cancelled";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!isLocalDate(date)) v.date = ["Chọn ngày đến hạn."];
    const m = money.error(amount);
    if (m) v.amount = [m];
    if (!accountId) v.accountId = ["Chọn tài khoản đang dùng."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(formRef.current);
    const r = await form.run((_key, submitMoney) =>
      submitMoney(actions.modifyOccurrence, {
        ...ref,
        date: date as LocalDate,
        amount: money.read(amount) ?? undefined,
        accountId,
        note: note.trim() || undefined,
        confirmed: rule.direction === "in" ? confirmed : undefined,
      }),
    );
    if (r?.ok) {
      toast.success(`Đã lưu lần ngày ${fmtDate(date as LocalDate, today)}.`);
      onOpenChange(false);
      router.refresh();
    } else focusFirstInvalid(formRef.current);
  };

  const runConfirm = async () => {
    if (!confirm) return;
    setConfirmPending(true);
    setConfirmError(null);
    try {
      const r =
        confirm === "skip"
          ? await actions.skipOccurrence(ref)
          : await actions.restoreOccurrence(ref);
      if (r.ok) {
        toast.success(
          confirm === "skip"
            ? `Đã bỏ qua lần ngày ${fmtDate(occurrence.date, today)}.`
            : "Đã dùng lại lịch gốc.",
        );
        setConfirm(null);
        onOpenChange(false);
        router.refresh();
      } else setConfirmError(r.error.message);
    } catch {
      setConfirmError("Chưa xác nhận được kết quả. Thử lại để kiểm tra trạng thái thao tác.");
    } finally {
      setConfirmPending(false);
    }
  };

  return (
    <>
      <SidePanel
        open={open}
        onOpenChange={onOpenChange}
        title={`${rule.name} · ${fmtDate(occurrence.date, today)}`}
        testId="occurrence-panel"
      >
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Nguồn</dt>
          <dd>Từ lịch {rule.name}</dd>
          <dt className="text-muted-foreground">Ngày</dt>
          <dd className="num">
            {fmtDate(occurrence.date, today)}
            {occurrence.date !== occurrence.originalDate
              ? ` (gốc ${fmtDate(occurrence.originalDate, today)})`
              : ""}
          </dd>
          <dt className="text-muted-foreground">Số tiền</dt>
          <dd className="num font-semibold">
            {money.format(rule.direction === "out" ? -occurrence.amount : occurrence.amount, {
              sign: rule.direction === "in" ? "always" : "auto",
            })}
          </dd>
          <dt className="text-muted-foreground">Tài khoản</dt>
          <dd>{occurrence.account.name}</dd>
          <dt className="text-muted-foreground">Trạng thái</dt>
          <dd className="flex flex-wrap gap-1">
            {occurrenceStatus(occurrence, rule, today).map((s) => (
              <StatusPill key={s.text} tone={s.tone}>
                {s.text}
              </StatusPill>
            ))}
            {occurrenceStatus(occurrence, rule, today).length === 0 ? (
              <StatusPill>Theo lịch</StatusPill>
            ) : null}
          </dd>
        </dl>
        {occurrence.account.archived ? (
          <Notice
            tone="warning"
            title={`Tài khoản ${occurrence.account.name} đã lưu trữ. Chọn tài khoản đang dùng để tiếp tục.`}
          />
        ) : null}
        {rule.direction === "in" && !occurrence.confirmed ? (
          <p className="text-sm text-muted-foreground">
            Khoản thu chưa xác nhận sẽ xuất hiện trong Kế hoạch. Sau khi xác nhận, khoản này được
            cộng vào dự báo.
          </p>
        ) : null}

        {canChange ? (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={editing ? "secondary" : "outline"}
              aria-expanded={editing}
              onClick={() => setEditing((v) => !v)}
              data-testid="occ-edit"
            >
              Sửa lần này
            </Button>
            {occurrence.status !== "skipped" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirm("skip")}
                data-testid="occ-skip"
              >
                Bỏ qua lần này
              </Button>
            ) : null}
            {occurrence.status === "modified" || occurrence.status === "skipped" ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirm("restore")}
                data-testid="occ-restore"
              >
                Dùng lại lịch gốc
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={onEditSeries} data-testid="occ-series">
              Sửa cả chuỗi
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Lần này đã khớp nên giữ trong lịch sử.</p>
        )}

        {editing ? (
          <form
            ref={formRef}
            noValidate
            onSubmit={save}
            className="flex flex-col gap-3 rounded-lg border border-border p-3"
            aria-label="Sửa lần này"
          >
            <div className="grid grid-cols-2 gap-3">
              <Field label="Ngày" error={firstError(all, "date")}>
                {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
              </Field>
              <Field label={money.label("Số tiền")} error={firstError(all, "amount")}>
                {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
              </Field>
            </div>
            <Field label="Tài khoản" error={firstError(all, "accountId")}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                >
                  <option value="">Chọn tài khoản</option>
                  {accounts
                    .filter((a) => !a.archived && a.type !== "credit_card")
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {ACCOUNT_TYPE_UI[a.type].label}
                      </option>
                    ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Ghi chú (không bắt buộc)">
              {(p) => (
                <Textarea
                  {...p}
                  value={note}
                  maxLength={500}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
            {rule.direction === "in" ? (
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  className="size-4 accent-[var(--primary)]"
                />
                Đã xác nhận
              </label>
            ) : null}
            <FormError message={form.formError} />
            <Button type="submit" disabled={form.pending} className="self-end">
              {form.pending ? "Đang lưu…" : "Lưu lần này"}
            </Button>
          </form>
        ) : null}
      </SidePanel>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => {
          if (!o) {
            setConfirm(null);
            setConfirmError(null);
          }
        }}
        title={
          confirm === "skip"
            ? `Bỏ qua khoản ${rule.name} ngày ${fmtDate(occurrence.date, today)}?`
            : `Dùng lại lịch gốc cho ngày ${fmtDate(occurrence.originalDate, today)}?`
        }
        cancelLabel={confirm === "skip" ? "Quay lại" : "Hủy"}
        confirmLabel={confirm === "skip" ? "Bỏ qua lần này" : "Dùng lại lịch gốc"}
        pendingLabel="Đang lưu…"
        pending={confirmPending}
        destructive={confirm === "skip"}
        error={confirmError}
        onConfirm={runConfirm}
      >
        {confirm === "skip" ? (
          <p>Khoản này sẽ rời dự báo.</p>
        ) : (
          <p className="num">
            Xem ngày và số tiền sau khi áp dụng: {fmtDate(occurrence.originalDate, today)} ·{" "}
            {money.format(rule.amount)}.
          </p>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Tạm dừng / Tiếp tục / Kết thúc lịch: mốc hiệu lực + bảng xem trước ảnh hưởng. */
export function RuleLifecycleDialog({
  rule,
  action,
  onOpenChange,
  today,
  actions,
}: {
  rule: RecurringRuleVM;
  action: "pause" | "resume" | "end" | null;
  onOpenChange: (o: boolean) => void;
  today: LocalDate;
  actions: Pick<
    RecurringActions,
    "pauseRecurringRule" | "resumeRecurringRule" | "endRecurringRule"
  >;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const [date, setDate] = useState<string>(rule.startDate > today ? rule.startDate : today);
  const [dateError, setDateError] = useState<string | undefined>();
  const loading = false;
  // Máy chủ chỉ xem trước "Sửa cả chuỗi"; ảnh hưởng của tạm dừng/tiếp tục/kết thúc tính từ các lần đã biết.
  const affected = isLocalDate(date)
    ? rule.upcoming.filter((o) =>
        action === "end"
          ? o.originalDate > date && (o.status === "scheduled" || o.status === "modified")
          : action === "resume"
            ? o.originalDate >= date && o.status === "paused"
            : o.originalDate >= date && (o.status === "scheduled" || o.status === "modified"),
      )
    : [];
  const keptMatched = rule.upcoming.filter((o) => o.status === "matched");
  const preview = { affectedCount: affected.length, before: affected, keptMatched };
  const load = () => router.refresh();

  const d = isLocalDate(date) ? fmtDate(date, today) : "—";
  const n = preview?.affectedCount ?? 0;
  const title =
    action === "pause"
      ? `Tạm dừng lịch ${rule.name} từ ${d}?`
      : action === "resume"
        ? `Tiếp tục lịch ${rule.name} từ ${d}?`
        : `Kết thúc lịch ${rule.name} vào ${d}?`;

  const submit = async () => {
    if (!isLocalDate(date)) {
      setDateError("Chọn ngày hiệu lực.");
      return;
    }
    if (action === "end" && date < rule.startDate) {
      setDateError("Ngày kết thúc phải từ ngày bắt đầu trở đi.");
      return;
    }
    setDateError(undefined);
    const r = await form.run(() =>
      action === "pause"
        ? actions.pauseRecurringRule({ ruleId: rule.id, from: date })
        : action === "resume"
          ? actions.resumeRecurringRule({ ruleId: rule.id, from: date })
          : actions.endRecurringRule({ ruleId: rule.id, endDate: date }),
    );
    if (r?.ok) {
      toast.success(
        action === "pause"
          ? "Đã tạm dừng lịch."
          : action === "resume"
            ? "Đã tiếp tục lịch."
            : "Đã kết thúc lịch.",
      );
      onOpenChange(false);
      router.refresh();
    } else if (r && !r.ok && r.error.code === "CONFLICT") {
      form.setFormError("Lịch vừa thay đổi. Xem lại danh sách các lần bị ảnh hưởng.");
      load();
    }
  };

  return (
    <ResponsiveDialog
      open={action !== null}
      onOpenChange={onOpenChange}
      title={title}
      testId="rule-lifecycle"
      initialFocus="[data-cancel]"
    >
      <Field label="Ngày hiệu lực" error={dateError}>
        {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
      </Field>
      <section
        aria-live="polite"
        aria-busy={loading}
        className="rounded-lg border border-border p-3 text-sm"
      >
        {loading ? (
          <p>Đang tính dự báo…</p>
        ) : action === "pause" ? (
          <p className="num">{n} khoản tương lai sẽ rời dự báo.</p>
        ) : action === "resume" ? (
          <p className="num">Xem {n} lần sẽ xuất hiện lại.</p>
        ) : (
          <p>Các lần sau ngày này sẽ rời dự báo.</p>
        )}
        {preview && preview.before.length > 0 ? (
          <ul className="num mt-2 flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground">
            {preview.before.slice(0, 8).map((o) => (
              <li key={o.key}>
                {fmtDate(o.date, today)} · {money.format(o.amount)}
              </li>
            ))}
          </ul>
        ) : null}
        {preview && preview.keptMatched.length > 0 ? (
          <p className="num mt-1">
            {preview.keptMatched.length} lần đã khớp vẫn giữ trong lịch sử.
          </p>
        ) : null}
      </section>
      <FormError message={form.formError} />
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="outline"
          data-cancel
          onClick={() => onOpenChange(false)}
          disabled={form.pending}
        >
          Hủy
        </Button>
        <Button
          type="button"
          variant={action === "end" ? "destructive" : "default"}
          onClick={submit}
          disabled={form.pending}
          data-testid="lifecycle-confirm"
        >
          {form.pending ? "Đang lưu…" : action === "end" ? "Kết thúc lịch" : "Xác nhận"}
        </Button>
      </div>
    </ResponsiveDialog>
  );
}
