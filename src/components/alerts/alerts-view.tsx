"use client";

import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import type { CategoryRef, Result } from "@/contracts";
import type {
  AlertScope,
  AlertThresholdInput,
  AlertThresholdType,
  AlertThresholdVM,
  AlertVM,
  DismissAlertInput,
} from "@/contracts/wave3";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { EmptyState } from "@/components/states/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  showCurrencyChanged,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { cn } from "@/lib/utils";
import { alertSentence, LEVEL_LABELS, scopeLabel, thresholdLabel } from "./alert-text";

export interface AlertActions {
  createAlertThreshold: (input: AlertThresholdInput) => Promise<Result<AlertThresholdVM>>;
  updateAlertThreshold: (input: {
    id: string;
    moneyEpoch: number;
    value?: number;
    enabled?: boolean;
  }) => Promise<Result<AlertThresholdVM>>;
  deleteAlertThreshold: (input: { id: string }) => Promise<Result<{ id: string }>>;
  dismissAlert: (input: DismissAlertInput) => Promise<Result<AlertVM>>;
  restoreAlert: (input: DismissAlertInput) => Promise<Result<AlertVM>>;
}

export function LevelBadge({ level }: { level: AlertVM["level"] }) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        "h-6 text-sm",
        level === "exceeded" && "bg-negative-surface text-negative",
        level === "reached" && "bg-warning-surface text-warning",
      )}
    >
      {LEVEL_LABELS[level]}
    </Badge>
  );
}

/** Cảnh báo theo ngưỡng (wave3-spec §5). */
export function AlertsView({
  alerts,
  thresholds,
  categories,
  modeLabel,
  actions,
}: {
  alerts: AlertVM[];
  thresholds: AlertThresholdVM[];
  categories: CategoryRef[];
  modeLabel: string;
  actions: AlertActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const moneyEpoch = useMoneyEpoch();
  const [adding, setAdding] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [deleting, setDeleting] = useState<AlertThresholdVM | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const alertByThreshold = new Map(alerts.map((a) => [a.threshold.id, a]));

  const call = async <T,>(fn: () => Promise<Result<T>>, ok: string): Promise<boolean> => {
    setBusy(true);
    try {
      const r = await fn();
      if (r.ok) {
        toast.success(ok);
        router.refresh();
        return true;
      }
      if (!showCurrencyChanged(r.error)) toast.error(`Chưa lưu được thay đổi. ${r.error.message}`);
    } catch {
      toast.error("Chưa lưu được thay đổi.");
    } finally {
      setBusy(false);
    }
    return false;
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex justify-end">
        <Button
          type="button"
          onClick={() => {
            setFormKey((k) => k + 1);
            setAdding(true);
          }}
        >
          <Plus aria-hidden="true" />
          Thêm cảnh báo
        </Button>
      </div>

      {adding ? (
        <AlertForm
          key={formKey}
          categories={categories}
          modeLabel={modeLabel}
          alerts={alerts}
          actions={actions}
          onCancel={() => setAdding(false)}
          onDone={() => {
            toast.success("Đã lưu cảnh báo.");
            setAdding(false);
            router.refresh();
          }}
        />
      ) : null}

      {thresholds.length === 0 ? (
        <EmptyState title="Chưa có cảnh báo theo ngưỡng." />
      ) : (
        <ul className="flex flex-col gap-3" data-testid="alerts-list">
          {thresholds.map((t) => {
            const a = alertByThreshold.get(t.id);
            return (
              <li
                key={t.id}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {scopeLabel(t)} ·{" "}
                    {t.thresholdType === "percent"
                      ? "Tỷ lệ đã chi"
                      : t.scope === "cashflow"
                        ? "Số dư dưới"
                        : "Số tiền đã chi"}{" "}
                    {thresholdLabel(t, money.currency)}
                  </p>
                  <span className="flex items-center gap-2">
                    {a && t.enabled ? <LevelBadge level={a.level} /> : null}
                    {!t.enabled ? (
                      <Badge variant="outline" className="h-6 text-sm">
                        Đã tắt
                      </Badge>
                    ) : null}
                    {a?.dismissed ? (
                      <Badge variant="outline" className="h-6 text-sm">
                        Đã ẩn
                      </Badge>
                    ) : null}
                  </span>
                </div>
                {a && t.enabled ? (
                  <p className="num text-sm">
                    {alertSentence(a, money.currency)}
                    <span className="block text-caption font-medium text-muted-foreground">
                      Kỳ {a.period.label}
                      {a.firstReachedAt
                        ? ` · đạt ngưỡng lúc ${new Date(a.firstReachedAt).toLocaleString("vi-VN", { timeZone: "Asia/Tokyo" })}`
                        : ""}
                    </span>
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      call(
                        () =>
                          actions.updateAlertThreshold({
                            id: t.id,
                            enabled: !t.enabled,
                            moneyEpoch,
                          }),
                        "Đã lưu cảnh báo.",
                      )
                    }
                  >
                    {t.enabled ? "Tắt" : "Bật"}
                    <span className="sr-only"> cảnh báo {scopeLabel(t)}</span>
                  </Button>
                  {a?.alertKey && a.level !== "below" ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        call(
                          () =>
                            (a.dismissed ? actions.restoreAlert : actions.dismissAlert)({
                              alertKey: a.alertKey!,
                              idempotencyKey: crypto.randomUUID(),
                            }),
                          a.dismissed ? "Đã hiện lại cảnh báo." : "Đã ẩn cảnh báo kỳ này.",
                        )
                      }
                    >
                      {a.dismissed ? "Hiện lại" : "Ẩn kỳ này"}
                    </Button>
                  ) : null}
                  {t.scope !== "cashflow" ? (
                    <Button asChild variant="ghost">
                      <Link href="/ngan-sach">Xem ngân sách</Link>
                    </Button>
                  ) : (
                    <Button asChild variant="ghost">
                      <Link href="/dong-tien">Xem dòng tiền</Link>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    aria-label={`Xóa cảnh báo ${scopeLabel(t)}`}
                    onClick={() => {
                      setDeleteError(null);
                      setDeleting(t);
                    }}
                  >
                    <Trash2 aria-hidden="true" />
                    Xóa
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title="Xóa cảnh báo này?"
        confirmLabel="Xóa"
        destructive
        pending={busy}
        error={deleteError}
        onConfirm={async () => {
          if (!deleting) return;
          const ok = await call(
            () => actions.deleteAlertThreshold({ id: deleting.id }),
            "Đã xóa cảnh báo.",
          );
          if (ok) setDeleting(null);
          else setDeleteError("Chưa lưu được thay đổi.");
        }}
      >
        {deleting ? (
          <p>
            Cảnh báo ngưỡng {thresholdLabel(deleting, money.currency)} sẽ thôi hiển thị cho{" "}
            {scopeLabel(deleting)}.
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

function AlertForm({
  categories,
  modeLabel,
  alerts,
  actions,
  onCancel,
  onDone,
}: {
  categories: CategoryRef[];
  modeLabel: string;
  alerts: AlertVM[];
  actions: AlertActions;
  onCancel: () => void;
  onDone: () => void;
}) {
  const money = useMoney();
  const form = useActionForm();
  const ref = useRef<HTMLFormElement>(null);
  const usable = categories.filter((c) => !c.archived && c.kind === "expense");
  const [scope, setScope] = useState<AlertScope>("category");
  const [categoryId, setCategoryId] = useState("");
  const [type, setType] = useState<AlertThresholdType>("percent");
  const [value, setValue] = useState("80");
  const [enabled, setEnabled] = useState(true);
  const [errors, setErrors] = useState<FieldErrors>({});
  const all = { ...form.fieldErrors, ...errors };
  const effectiveType: AlertThresholdType = scope === "cashflow" ? "amount" : type;
  const numeric = effectiveType === "percent" ? Number(value) : money.read(value);
  const sample = alerts.find(
    (a) =>
      a.threshold.scope === scope &&
      (scope !== "category" || a.threshold.category?.id === categoryId),
  );
  const limitNotPositive =
    sample?.adjustedLimit !== undefined &&
    sample?.adjustedLimit !== null &&
    sample.adjustedLimit <= 0;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const v: FieldErrors = {};
    if (scope === "category" && !categoryId) v.categoryId = ["Chọn danh mục đang dùng."];
    if (!numeric || numeric <= 0 || !Number.isInteger(numeric))
      v.value = ["Nhập ngưỡng lớn hơn 0."];
    else if (effectiveType === "percent" && numeric > 1000) v.value = ["Tỷ lệ từ 1% đến 1000%"];
    setErrors(v);
    if (Object.keys(v).length) return focusFirstInvalid(ref.current);
    const r = await form.run((_key, submitMoney) =>
      submitMoney(actions.createAlertThreshold, {
        scope,
        categoryId: scope === "category" ? categoryId : null,
        thresholdType: effectiveType,
        value: numeric!,
        enabled,
      }),
    );
    if (r?.ok) onDone();
    else focusFirstInvalid(ref.current);
  };

  return (
    <form
      ref={ref}
      noValidate
      onSubmit={submit}
      aria-label="Thêm cảnh báo"
      className="grid gap-3 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end"
    >
      <Field label="Phạm vi">
        {(p) => (
          <NativeSelect
            {...p}
            value={scope}
            onChange={(e) => setScope(e.target.value as AlertScope)}
          >
            <option value="category">Danh mục</option>
            <option value="total">Toàn bộ ngân sách</option>
            <option value="cashflow">Số dư thấp nhất dự kiến</option>
          </NativeSelect>
        )}
      </Field>
      {scope === "category" ? (
        <Field label="Danh mục" error={firstError(all, "categoryId")}>
          {(p) => (
            <NativeSelect {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Chọn danh mục</option>
              {usable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      ) : null}
      {scope !== "cashflow" ? (
        <Field label="Loại ngưỡng" error={firstError(all, "thresholdType")}>
          {(p) => (
            <NativeSelect
              {...p}
              value={type}
              onChange={(e) => {
                setType(e.target.value as AlertThresholdType);
                setValue("");
              }}
            >
              <option value="percent">Tỷ lệ đã chi</option>
              <option value="amount">Số tiền đã chi</option>
            </NativeSelect>
          )}
        </Field>
      ) : null}
      <Field
        label={effectiveType === "percent" ? "Ngưỡng (%)" : money.label("Ngưỡng")}
        error={firstError(all, "value")}
      >
        {(p) =>
          effectiveType === "percent" ? (
            <Input
              {...p}
              inputMode="numeric"
              className="num"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          ) : (
            <MoneyInput {...p} value={value} onValueChange={setValue} />
          )
        }
      </Field>
      <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-4">
        Kỳ ngân sách: {modeLabel}.{" "}
        {limitNotPositive && effectiveType === "percent"
          ? "Hạn mức hiện tại chưa dương. Chọn ngưỡng theo số tiền để nhận cảnh báo."
          : sample && sample.adjustedLimit !== null && effectiveType === "percent" && numeric
            ? `Ví dụ: ${scopeLabel(sample.threshold)} đã chi ${money.format(sample.spent)} / ${money.format(sample.adjustedLimit)}, ngưỡng ${numeric}% = ${money.format(Math.round((sample.adjustedLimit * numeric) / 100))}.`
            : `Ví dụ: Ăn ngoài đã chi ${money.format(24000)} / ${money.format(30000)}, đạt ngưỡng 80%.`}
      </p>
      <label className="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="size-4 accent-[var(--primary)]"
        />
        <span className="text-sm">Bật</span>
      </label>
      <div className="sm:col-span-2 lg:col-span-4">
        <FormError message={form.formError ? `Chưa lưu được thay đổi. ${form.formError}` : null} />
      </div>
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4 lg:justify-end">
        <Button type="button" variant="outline" onClick={onCancel}>
          Hủy
        </Button>
        <Button type="submit" disabled={form.pending}>
          {form.pending ? "Đang lưu…" : "Lưu cảnh báo"}
        </Button>
      </div>
    </form>
  );
}
