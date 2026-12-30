"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { CategoryRef, Result } from "@/contracts";
import type {
  ArchiveGoalInput,
  CreateGoalInput,
  GoalMovementResult,
  GoalSummaryVM,
  HoldToGoalInput,
  ReleaseFromGoalInput,
  UpdateGoalInput,
} from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { BeforeAfter, SidePanel } from "@/components/cashflow/w2-ui";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type SubmitMoney,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDateFull } from "@/lib/ui/format";

export interface GoalActions {
  createGoal: (i: CreateGoalInput) => Promise<Result<GoalSummaryVM>>;
  updateGoal: (i: UpdateGoalInput) => Promise<Result<GoalSummaryVM>>;
  archiveGoal: (i: ArchiveGoalInput) => Promise<Result<GoalSummaryVM>>;
  holdToGoal: (i: HoldToGoalInput) => Promise<Result<GoalMovementResult>>;
  releaseFromGoal: (i: ReleaseFromGoalInput) => Promise<Result<GoalMovementResult>>;
}

export interface PeriodOption {
  start: LocalDate;
  label: string;
}

/** Tạo / Sửa quỹ (wave2-spec §2). `focusDate` mở thẳng ô hạn ("Đổi hạn mục tiêu"). */
export function GoalFormPanel({
  open,
  onOpenChange,
  goal,
  today,
  actions,
  onSaved,
  focusDate = false,
  prefill,
}: {
  /** UX #14: điền sẵn từ thẻ của trợ lý (name, targetAmount, targetDate, note). */
  prefill?: Record<string, string>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  goal: GoalSummaryVM | null;
  today: LocalDate;
  actions: Pick<GoalActions, "createGoal" | "updateGoal">;
  onSaved?: (g: GoalSummaryVM) => void;
  focusDate?: boolean;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [name, setName] = useState(prefill?.name ?? goal?.name ?? "");
  const [target, setTarget] = useState(
    prefill?.targetAmount ?? (goal?.targetAmount ? String(goal.targetAmount) : ""),
  );
  const [date, setDate] = useState<string>(prefill?.targetDate ?? goal?.targetDate ?? "");
  const [note, setNote] = useState(prefill?.note ?? goal?.note ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!name.trim()) v.name = ["Nhập tên quỹ."];
    const amountError = money.error(target);
    if (amountError) v.targetAmount = [amountError];
    if (date && (!isLocalDate(date) || date < today))
      v.targetDate = ["Hạn mục tiêu phải từ hôm nay trở đi."];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const common = {
      name: name.trim(),
      targetAmount: money.read(target) ?? 0,
      targetDate: date ? (date as LocalDate) : null,
      note: note.trim() || null,
    };
    const r = await form.run((_key, submitMoney) =>
      goal
        ? submitMoney(actions.updateGoal, { id: goal.id, ...common })
        : submitMoney(actions.createGoal, { ...common }),
    );
    if (r?.ok) {
      toast.success(goal ? "Đã cập nhật quỹ." : "Đã tạo quỹ.");
      onOpenChange(false);
      onSaved?.(r.data);
      router.refresh();
    } else focusFirstInvalid(ref.current);
  };

  return (
    <SidePanel
      open={open}
      onOpenChange={onOpenChange}
      title={goal ? "Sửa quỹ" : "Tạo quỹ"}
      testId="goal-form"
    >
      <form ref={ref} noValidate onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Tên quỹ" error={firstError(all, "name")}>
          {(p) => (
            <Input
              {...p}
              value={name}
              maxLength={80}
              placeholder="Ví dụ: Du lịch"
              onChange={(e) => setName(e.target.value)}
              autoFocus={!focusDate}
            />
          )}
        </Field>
        <Field label={money.label("Số tiền mục tiêu")} error={firstError(all, "targetAmount")}>
          {(p) => <MoneyInput {...p} value={target} onValueChange={setTarget} />}
        </Field>
        <Field
          label="Hạn mục tiêu (không bắt buộc)"
          hint="Có hạn thì xem được lịch góp theo kỳ."
          error={firstError(all, "targetDate")}
        >
          {(p) => (
            <DateInput
              {...p}
              className="num"
              value={date}
              autoFocus={focusDate}
              onValueChange={setDate}
            />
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
        <FormError message={form.formError} />
        <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
          <Button
            type="button"
            variant="outline"
            className="hidden sm:inline-flex"
            onClick={() => onOpenChange(false)}
          >
            Hủy
          </Button>
          <Button type="submit" disabled={form.pending} className="flex-1 sm:ml-auto sm:flex-none">
            {form.pending ? "Đang lưu…" : "Lưu quỹ"}
          </Button>
        </div>
      </form>
    </SidePanel>
  );
}

/**
 * Nạp / Rút quỹ: kỳ, nguồn/đích, số tiền, lý do; xem trước bằng `dryRun` (quỹ và còn tiêu được
 * trước → sau), cảnh báo âm, rồi xác nhận ghi thật với cùng `idempotencyKey`.
 */
export function GoalMovementPanel({
  open,
  onOpenChange,
  kind,
  goal,
  periods,
  categories,
  actions,
  prefill,
}: {
  /** UX #14: điền sẵn từ thẻ của trợ lý (amount, reason, fromCategoryId). */
  prefill?: Record<string, string>;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: "hold" | "release";
  goal: GoalSummaryVM;
  periods: PeriodOption[];
  categories: CategoryRef[];
  actions: Pick<GoalActions, "holdToGoal" | "releaseFromGoal">;
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const [periodStart, setPeriodStart] = useState<string>(periods[0]?.start ?? "");
  const [source, setSource] = useState(prefill?.fromCategoryId ?? "");
  const [amount, setAmount] = useState(
    prefill?.amount && /^\d+$/.test(prefill.amount) ? prefill.amount : "",
  );
  const [reason, setReason] = useState(prefill?.reason ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [preview, setPreview] = useState<GoalMovementResult | null>(null);
  const [confirm, setConfirm] = useState(false);
  const all = { ...form.fieldErrors, ...errors };
  const isHold = kind === "hold";
  const verb = isHold ? "Nạp" : "Rút";

  const call = (dryRun: boolean, key: string, submitMoney: SubmitMoney) => {
    const base = {
      idempotencyKey: key,
      goalId: goal.id,
      periodStart: periodStart as LocalDate,
      amount: money.read(amount) ?? 0,
      reason: reason.trim(),
      dryRun,
    };
    return isHold
      ? submitMoney(actions.holdToGoal, { ...base, fromCategoryId: source || null })
      : submitMoney(actions.releaseFromGoal, base);
  };

  const runPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (!periodStart || !reason.trim()) v.reason = ["Chọn kỳ ngân sách và nhập lý do."];
    const amountError = money.error(amount);
    if (amountError) v.amount = [amountError];
    else if (!isHold && (money.read(amount) ?? 0) > goal.held)
      v.amount = [`Quỹ đang giữ ${money.format(goal.held)}. Nhập số rút tối đa bằng số này.`];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((key, submitMoney) => call(true, key, submitMoney));
    if (r?.ok) setPreview(r.data);
    else {
      setPreview(null);
      focusFirstInvalid(ref.current);
    }
  };

  const commit = async () => {
    const r = await form.run((key, submitMoney) => call(false, key, submitMoney));
    if (r?.ok) {
      setConfirm(false);
      toast.success(`${isHold ? "Đã nạp" : "Đã rút"} ${money.format(money.read(amount) ?? 0)}.`);
      onOpenChange(false);
      router.refresh();
    } else {
      setConfirm(false);
      if (r && !r.ok && r.error.code === "CONFLICT")
        form.setFormError("Số dư quỹ vừa đổi. Xem lại nguồn và số tiền.");
      setPreview(null);
    }
  };

  const periodLabel = periods.find((p) => p.start === periodStart)?.label ?? "";
  const sourceName = source
    ? (categories.find((c) => c.id === source)?.name ?? "")
    : "Chưa phân bổ";

  return (
    <>
      <SidePanel
        open={open}
        onOpenChange={onOpenChange}
        title={`${isHold ? "Nạp quỹ" : "Rút quỹ"} · ${goal.name}`}
        testId="goal-movement"
      >
        <form ref={ref} noValidate onSubmit={runPreview} className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Tiền nạp được giữ cho mục tiêu. Chuyển giữa hai tài khoản là thao tác riêng trong Giao
            dịch.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Kỳ ngân sách">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={periodStart}
                  onChange={(e) => {
                    setPeriodStart(e.target.value);
                    setPreview(null);
                  }}
                >
                  {periods.map((o) => (
                    <option key={o.start} value={o.start}>
                      {o.label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {isHold ? (
              <Field label="Nguồn tiền" error={firstError(all, "fromCategoryId")}>
                {(p) => (
                  <NativeSelect
                    {...p}
                    value={source}
                    onChange={(e) => {
                      setSource(e.target.value);
                      setPreview(null);
                    }}
                  >
                    <option value="">Chưa phân bổ</option>
                    {categories
                      .filter((c) => !c.archived && c.kind === "expense")
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </NativeSelect>
                )}
              </Field>
            ) : (
              <Field label="Đích đến">
                {(p) => (
                  <NativeSelect {...p} value="unassigned" disabled>
                    <option value="unassigned">Chưa phân bổ</option>
                  </NativeSelect>
                )}
              </Field>
            )}
          </div>
          <Field label={money.label("Số tiền")} error={firstError(all, "amount")}>
            {(p) => (
              <MoneyInput
                {...p}
                value={amount}
                onValueChange={(v) => {
                  setAmount(v);
                  setPreview(null);
                }}
              />
            )}
          </Field>
          <Field label="Lý do" error={firstError(all, "reason")}>
            {(p) => (
              <Input
                {...p}
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {preview ? (
            <dl
              className="rounded-lg border border-border px-3 py-2"
              data-testid="goal-movement-preview"
            >
              <BeforeAfter
                label="Quỹ trước / sau"
                before={preview.heldBefore}
                after={preview.heldAfter}
              />
              <BeforeAfter
                label="Còn tiêu được trước / sau"
                before={preview.availableBefore}
                after={preview.availableAfter}
              />
            </dl>
          ) : null}
          {preview && preview.availableAfter < 0 ? (
            <Notice
              tone="negative"
              title={`Sau khi nạp, số còn tiêu được là ${money.format(preview.availableAfter)}.`}
              action={
                <a
                  href="/dong-tien?tab=ke-hoach"
                  className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  Xem khoản sắp phải trả
                </a>
              }
            />
          ) : null}
          <FormError message={form.formError} />
          <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3">
            <Button
              type="button"
              variant="outline"
              className="hidden sm:inline-flex"
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            {preview ? (
              <Button
                type="button"
                className="flex-1 sm:ml-auto sm:flex-none"
                onClick={() => setConfirm(true)}
                data-testid="goal-movement-next"
              >
                {preview.availableAfter < 0
                  ? `Vẫn nạp ${money.format(money.read(amount) ?? 0)}`
                  : `Xác nhận ${verb.toLowerCase()}`}
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={form.pending}
                className="flex-1 sm:ml-auto sm:flex-none"
                data-testid="goal-movement-preview-btn"
              >
                {form.pending ? "Đang tính dự báo…" : "Xem trước"}
              </Button>
            )}
          </div>
        </form>
      </SidePanel>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={
          isHold
            ? `Nạp ${money.format(money.read(amount) ?? 0)} vào ${goal.name}?`
            : `Rút ${money.format(money.read(amount) ?? 0)} khỏi ${goal.name}?`
        }
        cancelLabel="Quay lại"
        confirmLabel={`${verb} quỹ`}
        pending={form.pending}
        pendingLabel="Đang xác nhận…"
        error={form.formError}
        onConfirm={commit}
      >
        {isHold ? (
          <p className="num">
            Nguồn: {sourceName}. Quỹ sẽ giữ {money.format(preview?.heldAfter ?? 0)}.
          </p>
        ) : (
          <p className="num">Khoản này sẽ về Chưa phân bổ của kỳ {periodLabel}.</p>
        )}
      </ConfirmDialog>
    </>
  );
}

/** Lưu trữ quỹ: chặn khi còn giữ tiền hoặc còn danh mục chuyển dư vào quỹ. */
export function ArchiveGoalDialog({
  goal,
  rolloverSources,
  open,
  onOpenChange,
  archiveGoal,
}: {
  goal: GoalSummaryVM;
  rolloverSources: CategoryRef[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
  archiveGoal: GoalActions["archiveGoal"];
}) {
  const money = useMoney();
  const router = useRouter();
  const form = useActionForm();
  const blocked = goal.held > 0 || rolloverSources.length > 0;
  const run = async () => {
    if (blocked) return onOpenChange(false);
    const r = await form.run(() => archiveGoal({ id: goal.id, archived: true }));
    if (r?.ok) {
      toast.success("Đã lưu trữ quỹ.");
      onOpenChange(false);
      router.push("/quy-muc-tieu?loc=da-luu-tru");
      router.refresh();
    }
  };
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Lưu trữ ${goal.name}?`}
      confirmLabel={blocked ? "Đã hiểu" : "Lưu trữ"}
      cancelLabel="Hủy"
      pending={form.pending}
      error={form.formError}
      destructive={!blocked}
      onConfirm={run}
    >
      <p>Lịch sử quỹ vẫn xem được.</p>
      {goal.held > 0 ? (
        <p className="num font-medium text-warning">
          Quỹ còn giữ {money.format(goal.held)}. Rút hoặc xử lý số tiền đó trước.
        </p>
      ) : null}
      {rolloverSources.length > 0 ? (
        <p className="font-medium text-warning">
          {rolloverSources.length} danh mục còn chuyển dư vào quỹ này (
          {rolloverSources.map((c) => c.name).join(", ")}). Chọn đích mới ở Cài đặt trước khi lưu
          trữ.
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

export const goalDateLabel = (g: GoalSummaryVM) =>
  g.targetDate ? `Hạn ${fmtDateFull(g.targetDate)}` : "Chưa đặt hạn";
