"use client";

import { useMoney } from "@/components/providers/currency-provider";
import { usePreferenceStore } from "@/components/providers/preferences-provider";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import type {
  AccountRef,
  CategoryRef,
  CreateTransactionInput,
  CreateTransferInput,
  Result,
  TransactionResult,
  TransactionRowVM,
  TransactionType,
  UpdateTransactionInput,
  UpdateTransferInput,
} from "@/contracts";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/forms/date-input";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { ACCOUNT_TYPE_UI, TRANSACTION_TYPE_ORDER, TRANSACTION_TYPE_UI } from "@/lib/ui/labels";
import {
  chipCategories,
  defaultAccountId,
  parseQuickAddMemory,
  rememberQuickAdd,
  type QuickAddMemory,
} from "@/lib/ui/quick-add-memory";
import { cn } from "@/lib/utils";
import type { OverspendActions } from "./overspend-prompt";

export interface TransactionActions {
  createTransaction: (input: CreateTransactionInput) => Promise<Result<TransactionResult>>;
  createTransfer: (input: CreateTransferInput) => Promise<Result<TransactionResult>>;
  updateTransaction: (input: UpdateTransactionInput) => Promise<Result<TransactionResult>>;
  updateTransfer: (input: UpdateTransferInput) => Promise<Result<TransactionResult>>;
  /** D54 · B2: có thì ghi xong khoản chi làm danh mục âm sẽ hỏi bù ngay. */
  transferBudget?: OverspendActions["transferBudget"];
  adjustBudget?: OverspendActions["adjustBudget"];
}

interface SplitLine {
  key: number;
  /** Id dòng tách đã lưu (khi sửa): giữ để backend không coi là bỏ dòng (D16.2). */
  id?: string;
  categoryId: string;
  amount: string;
}

type CategorizedType = "income" | "expense" | "refund";
const isCategorized = (t: TransactionType): t is CategorizedType =>
  t === "income" || t === "expense" || t === "refund";

const FEE_CATEGORY_NAME = "Phí giao dịch";

/**
 * UX #14: dữ liệu điền sẵn từ thẻ "Mở form điền sẵn" của trợ lý (`?ai=1&form=transaction…`).
 * Mọi trường là chuỗi từ URL; người dùng vẫn xem và bấm Lưu.
 */
export interface TransactionPrefill {
  type?: string;
  date?: string;
  amount?: string;
  accountId?: string;
  toAccountId?: string;
  categoryId?: string;
  merchant?: string;
  note?: string;
}

function withPrefill<T extends ReturnType<typeof baseState>>(
  state: T,
  prefill: TransactionPrefill | undefined,
): T {
  if (!prefill) return state;
  const type = TRANSACTION_TYPE_ORDER.find((t) => t === prefill.type && t !== "refund");
  const amount =
    prefill.amount && /^-?\d+$/.test(prefill.amount)
      ? String(Math.abs(Number(prefill.amount)))
      : undefined;
  const splits =
    prefill.categoryId || amount
      ? [
          {
            ...(state.splits[0] ?? { key: 0, categoryId: "", amount: "" }),
            ...(prefill.categoryId ? { categoryId: prefill.categoryId } : {}),
            ...(amount && state.splits.length <= 1 ? { amount } : {}),
          },
          ...state.splits.slice(1),
        ]
      : state.splits;
  return {
    ...state,
    ...(type ? { type } : {}),
    ...(prefill.date && /^\d{4}-\d{2}-\d{2}$/.test(prefill.date) ? { date: prefill.date } : {}),
    ...(amount ? { amount } : {}),
    ...(prefill.accountId ? { accountId: prefill.accountId } : {}),
    ...(prefill.toAccountId ? { toAccountId: prefill.toAccountId } : {}),
    ...(prefill.merchant !== undefined ? { merchant: prefill.merchant.slice(0, 100) } : {}),
    ...(prefill.note !== undefined ? { note: prefill.note.slice(0, 500) } : {}),
    splits,
  };
}

function initialState(
  initial: TransactionRowVM | undefined,
  today: LocalDate,
  defaults: { accountId: string } = { accountId: "" },
  prefill?: TransactionPrefill,
) {
  return withPrefill(baseState(initial, today, defaults), prefill);
}

function baseState(
  initial: TransactionRowVM | undefined,
  today: LocalDate,
  defaults: { accountId: string } = { accountId: "" },
) {
  if (!initial) {
    return {
      type: "expense" as TransactionType,
      date: today as string,
      amount: "",
      // UX #8: chọn sẵn tài khoản lần trước (hoặc tài khoản đầu) để lần đầu bấm Lưu không lỗi.
      accountId: defaults.accountId,
      merchant: "",
      note: "",
      splits: [{ key: 0, categoryId: "", amount: "" }] as SplitLine[],
      toAccountId: "",
      fee: "",
      feeCategoryId: "",
      direction: "increase" as "increase" | "decrease",
    };
  }
  return {
    type: initial.type,
    date: initial.date as string,
    amount: String(Math.abs(initial.amount)),
    accountId: initial.account.id,
    merchant: initial.merchant ?? "",
    note: initial.note ?? "",
    splits:
      initial.splits.length > 0
        ? initial.splits.map((s, i) => ({
            key: i,
            id: s.id,
            categoryId: s.category.id,
            amount: String(s.amount),
          }))
        : [{ key: 0, categoryId: "", amount: "" }],
    toAccountId: initial.toAccount?.id ?? "",
    fee: initial.fee ? String(initial.fee.amount) : "",
    feeCategoryId: initial.fee?.category.id ?? "",
    direction: (initial.type === "adjustment" && initial.amount < 0 ? "decrease" : "increase") as
      | "increase"
      | "decrease",
  };
}

/**
 * Form thêm/sửa giao dịch (design-spec mục 4 "Thêm và sửa giao dịch"):
 * A thu/chi/hoàn (tách dòng, tổng còn lệch theo thời gian thực), B chuyển nội bộ có phí,
 * C điều chỉnh số dư. Gọi server action qua props; mỗi lần mở có một `idempotencyKey`.
 */
export function TransactionForm({
  initial,
  today,
  accounts,
  categories,
  actions,
  onSaved,
  onQueued,
  onCancel,
  onDirtyChange,
  prefill,
}: {
  /** UX #14: điền sẵn từ thẻ của trợ lý. */
  prefill?: TransactionPrefill;
  initial?: TransactionRowVM;
  today: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  actions: TransactionActions;
  onSaved: (result: TransactionResult, mode: "create" | "edit") => void;
  /** D56: mất mạng, khoản ghi đã vào hàng đợi trên máy. */
  onQueued?: () => void;
  onCancel: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const money = useMoney();
  const mode = initial ? "edit" : "create";
  // UX #8: nhớ tài khoản và danh mục lần trước (chỉ khi thêm mới; form chỉ dựng phía client).
  const prefs = usePreferenceStore();
  const [memory] = useState<QuickAddMemory | null>(() =>
    initial ? null : parseQuickAddMemory(prefs.get("quick-add")),
  );
  const [defaults] = useState(() => ({
    accountId: initial
      ? ""
      : defaultAccountId(
          accounts.filter((a) => !a.archived),
          memory?.accountId ?? null,
        ),
  }));
  const [state, setState] = useState(() => initialState(initial, today, defaults, prefill));
  // D45: bỏ loại "Hoàn tiền" khi thêm giao dịch; chỉ còn hiện khi sửa một khoản hoàn tiền cũ.
  const typeOptions = TRANSACTION_TYPE_ORDER.filter(
    (t) => t !== "refund" || initial?.type === "refund",
  );
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});
  const nextKey = useRef(state.splits.length);
  const formRef = useRef<HTMLFormElement>(null);
  const splitsErrorId = useId();
  const [detachItems, setDetachItems] = useState<string[] | null>(null);
  const form = useActionForm();

  const activeAccounts = accounts.filter(
    (a) => !a.archived || a.id === initial?.account.id || a.id === initial?.toAccount?.id,
  );
  // D27: tài khoản vay/nợ không có trong ô chọn chung; sửa giao dịch đang trỏ tới thì vẫn giữ.
  for (const ref of [initial?.account, initial?.toAccount]) {
    if (ref && !activeAccounts.some((a) => a.id === ref.id)) activeAccounts.push(ref);
  }
  const expenseCategories = categories.filter(
    (c) =>
      c.kind === "expense" && (!c.archived || initial?.splits.some((s) => s.category.id === c.id)),
  );
  const incomeCategories = categories.filter(
    (c) =>
      c.kind === "income" && (!c.archived || initial?.splits.some((s) => s.category.id === c.id)),
  );
  const lineCategories = state.type === "income" ? incomeCategories : expenseCategories;

  const dirty = useMemo(
    () => JSON.stringify(state) !== JSON.stringify(initialState(initial, today, defaults)),
    [state, initial, today, defaults],
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const errors: FieldErrors = { ...form.fieldErrors, ...clientErrors };
  const err = (key: string) => firstError(errors, key);

  const set = <K extends keyof typeof state>(key: K, value: (typeof state)[K]) => {
    setState((s) => ({ ...s, [key]: value }));
    setClientErrors((e) => {
      const { [key as string]: _removed, ...rest } = e;
      return rest;
    });
  };

  const total = money.read(state.amount);
  const multi = state.splits.length > 1;
  const allocated = multi
    ? state.splits.reduce((sum, l) => sum + (money.read(l.amount) ?? 0), 0)
    : (total ?? 0);
  const diff = (total ?? 0) - allocated;
  const feeValue = money.read(state.fee);
  const typeLocked = (t: TransactionType) => {
    if (!initial) return false;
    if (isCategorized(initial.type)) return !isCategorized(t);
    return t !== initial.type;
  };

  const changeType = (t: TransactionType) => {
    if (typeLocked(t)) return;
    setState((s) => {
      const kindChanged = (s.type === "income") !== (t === "income");
      return {
        ...s,
        type: t,
        splits: kindChanged ? s.splits.map((l) => ({ ...l, categoryId: "" })) : s.splits,
      };
    });
    setClientErrors({});
  };

  const addLine = () => {
    setState((s) => {
      const lines = s.splits.length === 1 ? [{ ...s.splits[0]!, amount: s.amount }] : s.splits;
      return { ...s, splits: [...lines, { key: nextKey.current++, categoryId: "", amount: "" }] };
    });
  };
  const removeLine = (key: number) => {
    setState((s) => {
      const lines = s.splits.filter((l) => l.key !== key);
      return { ...s, splits: lines.length > 0 ? lines : s.splits };
    });
  };
  const setLine = (key: number, patch: Partial<SplitLine>) =>
    setState((s) => ({
      ...s,
      splits: s.splits.map((l) => (l.key === key ? { ...l, ...patch } : l)),
    }));

  function validate(): FieldErrors {
    const e: FieldErrors = {};
    const add = (k: string, m: string) => (e[k] ??= []).push(m);
    if (!isLocalDate(state.date)) add("date", "Nhập ngày hợp lệ, ví dụ 13/12/2026.");
    if (state.type === "adjustment") {
      const m = money.error(state.amount);
      if (m) add("amount", m);
      if (!state.accountId) add("accountId", "Chọn tài khoản đang dùng.");
      return e;
    }
    const m = money.error(state.amount);
    if (m) add("amount", m);
    if (state.type === "transfer") {
      if (!state.accountId) add("fromAccountId", "Chọn tài khoản đang dùng.");
      if (!state.toAccountId) add("toAccountId", "Chọn tài khoản đang dùng.");
      if (state.accountId && state.accountId === state.toAccountId)
        add("toAccountId", "Chọn hai tài khoản khác nhau.");
      if (state.fee.trim() !== "") {
        const fe = money.error(state.fee, { allowZero: true });
        if (fe) add("fee.amount", `Nhập phí là số nguyên ${money.unitWord} từ 0 trở lên.`);
        else if ((feeValue ?? 0) > 0 && !state.feeCategoryId)
          add("fee.categoryId", "Chọn danh mục cho khoản phí.");
      }
      return e;
    }
    if (!state.accountId) add("accountId", "Chọn tài khoản đang dùng.");
    state.splits.forEach((l, i) => {
      if (!l.categoryId) {
        add(
          `splits.${i}.categoryId`,
          state.type === "refund"
            ? "Chọn danh mục chi nhận khoản hoàn tiền."
            : `Chọn danh mục cho dòng ${i + 1}.`,
        );
      }
      if (multi) {
        const lm = money.error(l.amount);
        if (lm) add(`splits.${i}.amount`, lm);
      }
    });
    if (multi && total !== null && diff !== 0)
      add("splits", "Tổng các dòng phải bằng số tiền giao dịch.");
    return e;
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    await submit(false);
  }

  async function submit(confirmDetach: boolean) {
    if (form.pending) return;
    const v = validate();
    setClientErrors(v);
    if (Object.keys(v).length > 0) {
      focusFirstInvalid(formRef.current);
      return;
    }
    const amount = total ?? 0;
    const date = state.date as LocalDate;
    const note = state.note.trim() || null;
    const result = await form.run<TransactionResult>(async (idempotencyKey, submitMoney) => {
      if (state.type === "transfer") {
        const fee =
          (feeValue ?? 0) > 0 ? { amount: feeValue!, categoryId: state.feeCategoryId } : null;
        const base = {
          date,
          fromAccountId: state.accountId,
          toAccountId: state.toAccountId,
          amount,
          fee,
          note,
        };
        return initial
          ? submitMoney(actions.updateTransfer, {
              id: initial.id,
              expectedUpdatedAt: initial.updatedAt,
              ...base,
            })
          : submitMoney(actions.createTransfer, { idempotencyKey, ...base });
      }
      if (state.type === "adjustment") {
        const signed = state.direction === "decrease" ? -amount : amount;
        const base = {
          type: "adjustment" as const,
          date,
          accountId: state.accountId,
          amount: signed,
          note,
        };
        return initial
          ? submitMoney(actions.updateTransaction, {
              id: initial.id,
              expectedUpdatedAt: initial.updatedAt,
              ...base,
            })
          : submitMoney(actions.createTransaction, { idempotencyKey, ...base });
      }
      const keepId = (l: SplitLine) => (initial && l.id ? { id: l.id } : {});
      const splits = multi
        ? state.splits.map((l) => ({
            ...keepId(l),
            categoryId: l.categoryId,
            amount: money.read(l.amount) ?? 0,
          }))
        : [{ ...keepId(state.splits[0]!), categoryId: state.splits[0]!.categoryId, amount }];
      const base = {
        type: state.type as CategorizedType,
        date,
        accountId: state.accountId,
        amount,
        splits,
        merchant: state.merchant.trim() || null,
        note,
      };
      return initial
        ? submitMoney(actions.updateTransaction, {
            id: initial.id,
            expectedUpdatedAt: initial.updatedAt,
            ...base,
            ...(confirmDetach ? { confirmDetach: true } : {}),
          })
        : submitMoney(actions.createTransaction, { idempotencyKey, ...base });
    });
    if (!result) return;
    // D56: mất mạng → khoản đã vào hàng đợi trên máy, tự gửi khi có mạng.
    if (!result.ok && result.error.code === "OFFLINE_QUEUED") {
      onQueued?.();
      return;
    }
    if (result.ok) {
      setDetachItems(null);
      if (memory && isCategorized(state.type)) {
        prefs.set(
          "quick-add",
          rememberQuickAdd(memory, {
            accountId: state.accountId,
            kind: state.type === "income" ? "income" : "expense",
            categoryIds: state.splits.map((l) => l.categoryId),
          }),
        );
      } else if (memory && state.accountId) {
        prefs.set("quick-add", { ...memory, accountId: state.accountId });
      }
      onSaved(result.data, mode);
      return;
    }
    // D16.2: dòng bị bỏ đang có chia tiền/hoàn tiền liên kết → hỏi trước khi gỡ.
    const detach = result.error.fieldErrors?.detach;
    if (result.error.code === "CONFLICT" && detach && detach.length > 0 && !confirmDetach) {
      form.setFieldErrors({});
      setDetachItems(detach.map(describeDetach));
      return;
    }
    focusFirstInvalid(formRef.current);
  }

  /** Thay id kỹ thuật trong thông báo của máy chủ bằng tên danh mục của dòng. */
  function describeDetach(raw: string): string {
    let text = raw;
    for (const sp of initial?.splits ?? []) {
      text = text.split(sp.id).join(`dòng ${sp.category.name} (${money.format(sp.amount)})`);
    }
    return text.replace(/^Hoàn tiền \S+ liên kết /, "Khoản hoàn tiền liên kết với ");
  }

  const accountOptions = (placeholder: string) => (
    <>
      <option value="">{placeholder}</option>
      {activeAccounts.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name} · {ACCOUNT_TYPE_UI[a.type].label}
        </option>
      ))}
    </>
  );

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      aria-busy={form.pending}
    >
      {/* UI-9: thân form cuộn riêng; thanh lưu nằm ngoài vùng cuộn, đủ chỗ cho viền focus. */}
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 pb-6">
        {/* Loại giao dịch: nhóm nút (desktop) / danh sách chọn (mobile) dùng chung trạng thái */}
        <fieldset className="hidden sm:block">
          <legend className="mb-1.5 text-sm font-medium">Loại giao dịch</legend>
          <div role="radiogroup" aria-label="Loại giao dịch" className="flex flex-wrap gap-1.5">
            {typeOptions.map((t) => {
              const Icon = TRANSACTION_TYPE_UI[t].icon;
              const selected = state.type === t;
              return (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={typeLocked(t)}
                  onClick={() => changeType(t)}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium disabled:opacity-40",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-card hover:bg-muted",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4" />
                  {TRANSACTION_TYPE_UI[t].label}
                </button>
              );
            })}
          </div>
        </fieldset>
        <Field label="Loại giao dịch" className="sm:hidden">
          {(p) => (
            <NativeSelect
              {...p}
              value={state.type}
              onChange={(e) => changeType(e.target.value as TransactionType)}
            >
              {typeOptions.map((t) => (
                <option key={t} value={t} disabled={typeLocked(t)}>
                  {TRANSACTION_TYPE_UI[t].label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label={money.label("Số tiền")}
            error={err("amount")}
            hint={!err("amount") ? money.hint : undefined}
          >
            {(p) => (
              <MoneyInput
                {...p}
                name="amount"
                value={state.amount}
                onValueChange={(v) => set("amount", v)}
                placeholder="0"
                autoFocus
              />
            )}
          </Field>
          <Field
            label="Ngày giao dịch"
            error={err("date")}
            hint={
              // D46: ghi trước cho ngày sau thì số dư (và Tiết kiệm tự do) chỉ đổi khi tới ngày đó.
              !err("date") && state.date > today
                ? "Ngày sau hôm nay: số dư tài khoản chỉ đổi khi tới ngày này."
                : undefined
            }
          >
            {(p) => (
              <DateInput
                {...p}
                name="date"
                value={state.date}
                onValueChange={(v) => set("date", v)}
                className="num"
              />
            )}
          </Field>
        </div>

        {isCategorized(state.type) ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Tài khoản" error={err("accountId")}>
                {(p) => (
                  <NativeSelect
                    {...p}
                    name="accountId"
                    value={state.accountId}
                    onChange={(e) => set("accountId", e.target.value)}
                  >
                    {accountOptions("Chọn tài khoản")}
                  </NativeSelect>
                )}
              </Field>
              <Field label="Cửa hàng (không bắt buộc)" error={err("merchant")}>
                {(p) => (
                  <Input
                    {...p}
                    name="merchant"
                    value={state.merchant}
                    maxLength={100}
                    placeholder="Ví dụ: Quán cơm A"
                    onChange={(e) => set("merchant", e.target.value)}
                  />
                )}
              </Field>
            </div>

            <fieldset
              className="flex flex-col gap-3 rounded-xl border border-border p-3"
              aria-describedby={err("splits") ? splitsErrorId : undefined}
              aria-invalid={err("splits") ? true : undefined}
              tabIndex={err("splits") ? -1 : undefined}
            >
              <legend className="px-1 text-sm font-medium">Danh mục</legend>
              {state.type === "refund" ? (
                <p className="type-caption font-medium text-muted-foreground">
                  Giảm tiền đã chi của danh mục trong kỳ nhận lại.
                </p>
              ) : null}
              {!multi && mode === "create" ? (
                // UX #8: chạm một lần để chọn danh mục hay dùng; danh sách đủ vẫn ở ô chọn bên dưới.
                <div
                  role="group"
                  aria-label="Hay dùng"
                  className="flex flex-wrap gap-1.5"
                  data-testid="category-chips"
                >
                  {chipCategories(
                    lineCategories,
                    memory?.recent[state.type === "income" ? "income" : "expense"] ?? [],
                  ).map((c) => {
                    const selected = state.splits[0]?.categoryId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          const key = state.splits[0]!.key;
                          setLine(key, { categoryId: selected ? "" : c.id });
                          setClientErrors((e) => {
                            const { ["splits.0.categoryId"]: _removed, ...rest } = e;
                            return rest;
                          });
                        }}
                        className={cn(
                          "inline-flex min-h-10 items-center rounded-full border px-3 text-sm font-medium",
                          selected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input bg-card hover:bg-muted",
                        )}
                      >
                        {c.name}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {state.splits.map((line, i) => (
                <div
                  key={line.key}
                  className={cn(
                    "grid items-start gap-2",
                    multi ? "grid-cols-[1fr_8rem_auto]" : "grid-cols-1",
                  )}
                >
                  <Field
                    label={multi ? `Danh mục dòng ${i + 1}` : "Danh mục"}
                    labelClassName={cn(!multi && "sr-only")}
                    error={err(`splits.${i}.categoryId`)}
                  >
                    {(p) => (
                      <NativeSelect
                        {...p}
                        value={line.categoryId}
                        onChange={(e) => setLine(line.key, { categoryId: e.target.value })}
                      >
                        <option value="">Chọn danh mục</option>
                        {lineCategories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </Field>
                  {multi ? (
                    <>
                      <Field label={`Số tiền dòng ${i + 1}`} error={err(`splits.${i}.amount`)}>
                        {(p) => (
                          <MoneyInput
                            {...p}
                            value={line.amount}
                            onValueChange={(v) => setLine(line.key, { amount: v })}
                          />
                        )}
                      </Field>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="mt-7"
                        aria-label={`Xóa dòng ${i + 1}`}
                        onClick={() => removeLine(line.key)}
                      >
                        <X aria-hidden="true" />
                      </Button>
                    </>
                  ) : null}
                </div>
              ))}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={addLine}
                  disabled={state.splits.length >= 20}
                >
                  <Plus aria-hidden="true" />
                  Tách thêm dòng
                </Button>
                {multi ? (
                  <p
                    className="num text-sm font-medium"
                    aria-live="polite"
                    data-testid="split-summary"
                  >
                    Đã chia {money.format(allocated)}
                    {" · "}
                    {diff > 0 ? (
                      <span className="text-warning">Còn phải chia {money.format(diff)}</span>
                    ) : diff < 0 ? (
                      <span className="text-negative">Chia vượt {money.format(-diff)}</span>
                    ) : (
                      <span className="text-positive">Đã chia đủ</span>
                    )}
                  </p>
                ) : null}
              </div>
              {err("splits") ? (
                <p id={splitsErrorId} role="alert" className="text-sm font-medium text-negative">
                  {err("splits")}
                </p>
              ) : null}
            </fieldset>
          </>
        ) : null}

        {state.type === "transfer" ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Từ tài khoản" error={err("fromAccountId")}>
                {(p) => (
                  <NativeSelect
                    {...p}
                    name="fromAccountId"
                    value={state.accountId}
                    onChange={(e) => set("accountId", e.target.value)}
                  >
                    {accountOptions("Chọn tài khoản")}
                  </NativeSelect>
                )}
              </Field>
              <Field label="Đến tài khoản" error={err("toAccountId")}>
                {(p) => (
                  <NativeSelect
                    {...p}
                    name="toAccountId"
                    value={state.toAccountId}
                    onChange={(e) => set("toAccountId", e.target.value)}
                  >
                    {accountOptions("Chọn tài khoản")}
                  </NativeSelect>
                )}
              </Field>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Phí chuyển (không bắt buộc)"
                error={err("fee.amount")}
                hint="Phí được ghi thành khoản chi riêng."
              >
                {(p) => (
                  <MoneyInput
                    {...p}
                    value={state.fee}
                    onValueChange={(v) => {
                      set("fee", v);
                      if (!state.feeCategoryId) {
                        const feeCat = expenseCategories.find((c) => c.name === FEE_CATEGORY_NAME);
                        if (feeCat) setState((s) => ({ ...s, fee: v, feeCategoryId: feeCat.id }));
                      }
                    }}
                  />
                )}
              </Field>
              {(feeValue ?? 0) > 0 ? (
                <Field label="Danh mục phí" error={err("fee.categoryId")}>
                  {(p) => (
                    <NativeSelect
                      {...p}
                      value={state.feeCategoryId}
                      onChange={(e) => set("feeCategoryId", e.target.value)}
                    >
                      <option value="">Chọn danh mục</option>
                      {expenseCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
              ) : null}
            </div>
            {total !== null ? (
              <p className="num rounded-lg bg-muted px-3 py-2 text-sm" aria-live="polite">
                Tổng tiền rời tài khoản nguồn{" "}
                <strong>{money.format(total + (feeValue ?? 0))}</strong>
              </p>
            ) : null}
          </>
        ) : null}

        {state.type === "adjustment" ? (
          <>
            <Field label="Tài khoản" error={err("accountId")}>
              {(p) => (
                <NativeSelect
                  {...p}
                  name="accountId"
                  value={state.accountId}
                  onChange={(e) => set("accountId", e.target.value)}
                >
                  {accountOptions("Chọn tài khoản")}
                </NativeSelect>
              )}
            </Field>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Hướng điều chỉnh</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["increase", "decrease"] as const).map((d) => (
                  <label
                    key={d}
                    className={cn(
                      "flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm font-medium",
                      state.direction === d ? "border-primary bg-accent" : "border-input bg-card",
                    )}
                  >
                    <input
                      type="radio"
                      name="direction"
                      value={d}
                      checked={state.direction === d}
                      onChange={() => set("direction", d)}
                      className="size-4 accent-[var(--primary)]"
                    />
                    {d === "increase" ? "Tăng số dư" : "Giảm số dư"}
                  </label>
                ))}
              </div>
              <p className="mt-1.5 type-caption font-medium text-muted-foreground">
                Số tiền sẽ cập nhật số dư tài khoản. Báo cáo chi tiêu giữ theo giao dịch thu, chi và
                hoàn tiền.
              </p>
            </fieldset>
          </>
        ) : null}

        <Field label="Ghi chú (không bắt buộc)" error={err("note")}>
          {(p) => (
            <Input
              {...p}
              name="note"
              value={state.note}
              maxLength={500}
              placeholder="Ví dụ: Bữa trưa"
              onChange={(e) => set("note", e.target.value)}
            />
          )}
        </Field>

        <FormError message={form.formError} />
      </div>

      <div className="flex shrink-0 gap-2 border-t border-border bg-popover px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          className="hidden sm:inline-flex"
        >
          Hủy
        </Button>
        <Button
          type="submit"
          disabled={form.pending}
          className="flex-1 sm:ml-auto sm:flex-none"
          data-testid="submit-transaction"
        >
          {form.pending ? "Đang lưu…" : "Lưu giao dịch"}
        </Button>
      </div>
      <ConfirmDialog
        open={detachItems !== null}
        onOpenChange={(o) => !o && setDetachItems(null)}
        title="Gỡ liên kết khi lưu?"
        cancelLabel="Quay lại chỉnh sửa"
        confirmLabel="Gỡ liên kết và lưu"
        pending={form.pending}
        destructive
        onConfirm={() => void submit(true)}
        error={form.formError}
      >
        <p>
          Các dòng bị bỏ hoặc đổi loại đang có liên kết sau. Lưu thay đổi sẽ gỡ các liên kết này:
        </p>
        <ul className="list-disc pl-5" data-testid="detach-list">
          {(detachItems ?? []).map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      </ConfirmDialog>
    </form>
  );
}
