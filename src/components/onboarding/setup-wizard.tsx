"use client";

import { CurrencyProvider, useMoney } from "@/components/providers/currency-provider";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import {
  CURRENCIES,
  CURRENCY_DEFAULTS,
  DEFAULT_CURRENCY,
  formatMoney,
  type Currency,
} from "@/domain/money";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { CalendarDays, Plus, Tag, Wallet, X } from "lucide-react";
import {
  ACCOUNT_TYPES,
  DEFAULT_CATEGORIES,
  defaultIncludeInCashflow,
  type UserAccountType,
  type BudgetMode,
  type CategoryKind,
  type CompleteOnboardingInput,
  type OnboardingResult,
  type Result,
} from "@/contracts";
import {
  isLocalDate,
  calendarMonthContaining,
  payPeriodContaining,
  type LocalDate,
} from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtRange } from "@/lib/ui/format";
import { ACCOUNT_TYPE_UI, CURRENCY_NAMES } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

interface AccountRow {
  key: number;
  type: UserAccountType;
  name: string;
  date: string;
  balance: string;
  include: boolean;
}

interface CategoryRow {
  key: number;
  enabled: boolean;
  name: string;
  kind: CategoryKind;
  spendingGroup: CompleteOnboardingInput["categories"][number]["spendingGroup"];
  limit: string;
  policy: "carry" | "return_unassigned";
}

const STEPS = ["Kỳ lương", "Tài khoản", "Danh mục"] as const;
const STEP_ICONS = [CalendarDays, Wallet, Tag];

type WizardProps = {
  today: LocalDate;
  moneyEpoch: number;
  alreadyCompleted: boolean;
  completeOnboarding: (input: CompleteOnboardingInput) => Promise<Result<OnboardingResult>>;
};

/**
 * Thiết lập ban đầu: đơn vị tiền (D18), ngày lương, số dư đầu từng tài khoản, danh mục + chính
 * sách phần dư. Đơn vị nháp bọc toàn bộ wizard để mọi ô tiền và ví dụ đổi theo lựa chọn.
 */
export function SetupWizard(props: WizardProps) {
  const [currency, setCurrency] = useState<Currency>(DEFAULT_CURRENCY);
  return (
    <CurrencyProvider currency={currency} moneyEpoch={props.moneyEpoch}>
      <SetupWizardSteps {...props} onCurrencyChange={setCurrency} />
    </CurrencyProvider>
  );
}

function SetupWizardSteps({
  today,
  alreadyCompleted,
  completeOnboarding,
  onCurrencyChange,
}: WizardProps & { onCurrencyChange: (c: Currency) => void }) {
  const money = useMoney();
  const [pendingCurrency, setPendingCurrency] = useState<Currency | null>(null);
  const router = useRouter();
  const form = useActionForm();
  const ref = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(-1);
  const [payDay, setPayDay] = useState("25");
  const [mode, setMode] = useState<BudgetMode>("pay_period");
  const nextKey = useRef(100);
  const [accounts, setAccounts] = useState<AccountRow[]>([
    { key: 1, type: "bank", name: "Ngân hàng chính", date: today, balance: "", include: true },
  ]);
  const [categories, setCategories] = useState<CategoryRow[]>(() =>
    DEFAULT_CATEGORIES.map((c, i) => ({
      key: i,
      enabled: true,
      name: c.name,
      kind: c.kind,
      spendingGroup: c.spendingGroup,
      limit: c.defaultLimit != null ? String(c.defaultLimit) : "",
      policy: c.rolloverPolicy === "return_unassigned" ? "return_unassigned" : "carry",
    })),
  );
  const [errors, setErrors] = useState<FieldErrors>({});
  const [stepError, setStepError] = useState<string | null>(null);
  // Người dùng đã nhập số dư hoặc sửa hạn mức mẫu → đổi đơn vị cần hỏi trước.
  const hasDraftAmounts =
    accounts.some((a) => a.balance.trim() !== "") ||
    categories.some((c) => {
      const tpl = DEFAULT_CATEGORIES[c.key];
      const def = tpl?.defaultLimit != null ? String(tpl.defaultLimit) : "";
      return !tpl || c.limit !== def;
    });
  const all = { ...form.fieldErrors, ...errors };

  useEffect(() => {
    if (step >= 0) headingRef.current?.focus();
  }, [step]);

  const pd = Number(payDay);
  const previewRange =
    Number.isInteger(pd) && pd >= 1 && pd <= 31
      ? mode === "pay_period"
        ? payPeriodContaining(today, pd)
        : calendarMonthContaining(today)
      : null;

  const validate = (s: number): FieldErrors => {
    const e: FieldErrors = {};
    if (s === 0 && !previewRange) e.payDay = ["Chọn một ngày từ 1 đến 31."];
    if (s === 1) {
      accounts.forEach((a, i) => {
        if (!a.name.trim()) e[`accounts.${i}.name`] = ["Nhập tên tài khoản."];
        if (!isLocalDate(a.date))
          e[`accounts.${i}.openingDate`] = ["Nhập ngày hợp lệ, ví dụ 13/12/2026."];
        if (money.error(a.balance, { allowZero: true }) && a.balance.trim() !== "") {
          e[`accounts.${i}.openingBalance`] = [
            a.type === "credit_card"
              ? "Nhập dư nợ từ 0 trở lên."
              : `Nhập số dư đầu bằng số nguyên ${money.unitWord}, kể cả 0.`,
          ];
        }
      });
    }
    if (s === 2) {
      categories.forEach((c, i) => {
        if (!c.enabled) return;
        if (!c.name.trim()) e[`categories.${i}.name`] = ["Nhập tên danh mục."];
        if (c.kind === "expense" && c.limit.trim() && money.error(c.limit, { allowZero: true })) {
          e[`categories.${i}.defaultLimit`] = [
            `Nhập hạn mức là số nguyên ${money.unitWord} từ 0 trở lên.`,
          ];
        }
      });
    }
    return e;
  };

  const next = () => {
    const v = validate(step);
    setErrors(v);
    if (step === 1 && accounts.length === 0) {
      setStepError("Thêm ít nhất một tài khoản để bắt đầu ghi giao dịch.");
      return;
    }
    if (Object.keys(v).length) {
      setStepError("Kiểm tra các trường được đánh dấu.");
      return focusFirstInvalid(ref.current);
    }
    setStepError(null);
    setStep((s) => s + 1);
  };

  const finish = async () => {
    const v = validate(2);
    setErrors(v);
    const chosen = categories.filter((c) => c.enabled);
    if (Object.keys(v).length || !chosen.some((c) => c.kind === "expense")) {
      setStepError(
        Object.keys(v).length
          ? "Kiểm tra các trường được đánh dấu."
          : "Chọn hoặc thêm ít nhất một danh mục chi để tiếp tục.",
      );
      return focusFirstInvalid(ref.current);
    }
    setStepError(null);
    const r = await form.run((_key, submitMoney) =>
      submitMoney(completeOnboarding, {
        payDay: pd,
        budgetMode: mode,
        currency: money.currency,
        accounts: accounts.map((a) => {
          const raw = money.read(a.balance) ?? 0;
          return {
            name: a.name.trim(),
            type: a.type,
            openingBalance: a.type === "credit_card" ? -raw : raw,
            openingDate: a.date as LocalDate,
            includeInCashflow: a.include,
          };
        }),
        categories: chosen.map((c) => ({
          name: c.name.trim(),
          kind: c.kind,
          spendingGroup: c.kind === "expense" ? (c.spendingGroup ?? "flexible") : null,
          rolloverPolicy: c.policy,
          defaultLimit: c.kind === "expense" && c.limit.trim() ? money.read(c.limit) : null,
        })),
      }),
    );
    if (r?.ok) {
      toast.success("Đã hoàn tất thiết lập.");
      router.push("/");
      router.refresh();
    } else if (r && !r.ok) {
      setStepError(
        r.error.code === "CONFLICT"
          ? "Bạn đã hoàn tất thiết lập. Mở Cài đặt để sửa ngày lương hoặc danh mục, hoặc mở Tài khoản để cập nhật tài khoản."
          : "Chưa lưu được thiết lập. Dữ liệu bạn đang nhập vẫn còn.",
      );
    }
  };

  const setAccount = (key: number, patch: Partial<AccountRow>) =>
    setAccounts((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const setCategory = (key: number, patch: Partial<CategoryRow>) =>
    setCategories((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  if (step === -1) {
    return (
      <div className="flex flex-col gap-6">
        {alreadyCompleted ? (
          <Notice tone="info" title="Bạn đã hoàn tất thiết lập.">
            Mở{" "}
            <Link
              href="/cai-dat"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Cài đặt
            </Link>{" "}
            để sửa ngày lương hoặc danh mục, hoặc mở{" "}
            <Link
              href="/tai-khoan"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Tài khoản
            </Link>{" "}
            để cập nhật tài khoản.
          </Notice>
        ) : null}
        <div className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-6 lg:flex-row lg:items-center lg:justify-between lg:p-8">
          <div className="flex flex-col gap-2">
            <h1 className="type-page font-bold lg:type-page-lg">Chào mừng đến Sổ Tiền</h1>
            <p className="text-muted-foreground">
              Đặt ngày lương, thêm tài khoản và chọn danh mục để bắt đầu.
            </p>
          </div>
          <Button size="lg" onClick={() => setStep(0)} data-testid="start-setup">
            Bắt đầu thiết lập
          </Button>
        </div>
        <ol className="grid gap-3 sm:grid-cols-3">
          {STEPS.map((s, i) => {
            const Icon = STEP_ICONS[i]!;
            return (
              <li
                key={s}
                className="flex items-center gap-3 rounded-xl border border-border bg-card p-4"
              >
                <span
                  aria-hidden="true"
                  className="flex size-14 items-center justify-center rounded-xl bg-accent text-accent-foreground"
                >
                  <Icon className="size-7" strokeWidth={1.75} />
                </span>
                <span className="font-medium">
                  {i + 1}. {s}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5 lg:p-8"
      data-testid="setup-wizard"
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-muted-foreground">Bước {step + 1}/3</p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="type-page font-bold outline-none lg:type-page-lg"
        >
          {STEPS[step]}
        </h1>
        <ol className="mt-2 flex gap-2" aria-label="Các bước">
          {STEPS.map((s, i) => (
            <li
              key={s}
              aria-current={i === step ? "step" : undefined}
              className={cn("h-1.5 flex-1 rounded-full", i <= step ? "bg-primary" : "bg-muted")}
            >
              <span className="sr-only">{s}</span>
            </li>
          ))}
        </ol>
      </div>

      {step === 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <fieldset className="sm:col-span-2" data-testid="currency-choice">
            <legend className="mb-1.5 text-sm font-medium">Đơn vị tiền</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {CURRENCIES.map((c) => (
                <label
                  key={c}
                  className={cn(
                    "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3",
                    money.currency === c ? "border-primary bg-accent" : "border-input bg-card",
                  )}
                >
                  <input
                    type="radio"
                    name="currency"
                    value={c}
                    checked={money.currency === c}
                    onChange={() => {
                      if (c === money.currency) return;
                      // Đã nhập số vào bản nháp → hỏi trước (copy-vi-currency "Đổi trong bản nháp").
                      if (hasDraftAmounts) setPendingCurrency(c);
                      else onCurrencyChange(c);
                    }}
                    className="mt-1 size-4 accent-[var(--primary)]"
                  />
                  <span className="text-sm">
                    <span className="block font-medium">{CURRENCY_NAMES[c]}</span>
                    <span className="num text-muted-foreground">
                      Cách hiển thị: {formatMoney(CURRENCY_DEFAULTS[c].exampleAmount, c)}.
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <p className="mt-1.5 type-caption font-medium text-muted-foreground">
              Sổ Tiền dùng một đơn vị tiền cho toàn bộ sổ.
            </p>
          </fieldset>
          <Field
            label="Ngày nhận lương"
            hint="Ví dụ: 25 · Nếu tháng có ít ngày hơn, Sổ Tiền dùng ngày cuối tháng."
            error={firstError(all, "payDay")}
          >
            {(p) => (
              <Input
                {...p}
                type="number"
                inputMode="numeric"
                min={1}
                max={31}
                className="num"
                value={payDay}
                onChange={(e) => setPayDay(e.target.value)}
              />
            )}
          </Field>
          <Field label="Kỳ ngân sách">
            {(p) => (
              <NativeSelect
                {...p}
                value={mode}
                onChange={(e) => setMode(e.target.value as BudgetMode)}
              >
                <option value="pay_period">Kỳ lương</option>
                <option value="calendar_month">Tháng dương lịch</option>
              </NativeSelect>
            )}
          </Field>
          {previewRange ? (
            <p
              className="num rounded-lg bg-muted px-3 py-2 text-sm sm:col-span-2"
              aria-live="polite"
            >
              Kỳ xem trước: <strong>{fmtRange(previewRange, today)}</strong>.
            </p>
          ) : null}
        </div>
      ) : null}

      {step === 1 ? (
        <div className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Thêm số dư đầu của từng tài khoản vào đúng ngày bạn ghi nhận số dư đó.
          </p>
          {accounts.map((a, i) => {
            const card = a.type === "credit_card";
            return (
              <fieldset
                key={a.key}
                className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-[10rem_1fr_10rem_10rem_auto]"
              >
                <legend className="px-1 text-sm font-medium">Tài khoản {i + 1}</legend>
                <Field label="Loại tài khoản">
                  {(p) => (
                    <NativeSelect
                      {...p}
                      value={a.type}
                      onChange={(e) => {
                        const t = e.target.value as UserAccountType;
                        setAccount(a.key, { type: t, include: defaultIncludeInCashflow(t) });
                      }}
                    >
                      {ACCOUNT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {ACCOUNT_TYPE_UI[t].label}
                        </option>
                      ))}
                    </NativeSelect>
                  )}
                </Field>
                <Field label="Tên tài khoản" error={firstError(all, `accounts.${i}.name`)}>
                  {(p) => (
                    <Input
                      {...p}
                      value={a.name}
                      maxLength={60}
                      placeholder="Ví dụ: Ngân hàng chính"
                      onChange={(e) => setAccount(a.key, { name: e.target.value })}
                    />
                  )}
                </Field>
                <Field label="Ngày số dư" error={firstError(all, `accounts.${i}.openingDate`)}>
                  {(p) => (
                    <DateInput
                      {...p}
                      className="num"
                      value={a.date}
                      onValueChange={(v) => setAccount(a.key, { date: v })}
                    />
                  )}
                </Field>
                <Field
                  label={money.label(card ? "Dư nợ đầu" : "Số dư đầu")}
                  error={firstError(all, `accounts.${i}.openingBalance`)}
                >
                  {(p) => (
                    <MoneyInput
                      {...p}
                      value={a.balance}
                      placeholder={card ? "12000" : "5000"}
                      onValueChange={(v) => setAccount(a.key, { balance: v })}
                    />
                  )}
                </Field>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="self-end"
                  aria-label={`Xóa tài khoản ${i + 1}`}
                  onClick={() => setAccounts((rows) => rows.filter((r) => r.key !== a.key))}
                  disabled={accounts.length <= 1}
                >
                  <X aria-hidden="true" />
                </Button>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm sm:col-span-5">
                  <input
                    type="checkbox"
                    checked={a.include}
                    onChange={(e) => setAccount(a.key, { include: e.target.checked })}
                    className="size-4 accent-[var(--primary)]"
                  />
                  Tính vào dòng tiền
                </label>
              </fieldset>
            );
          })}
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setAccounts((rows) => [
                  ...rows,
                  {
                    key: nextKey.current++,
                    type: "cash",
                    name: "",
                    date: today,
                    balance: "",
                    include: true,
                  },
                ])
              }
              disabled={accounts.length >= 20}
            >
              <Plus aria-hidden="true" />
              Thêm tài khoản
            </Button>
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Chọn danh mục và cách xử lý phần dư cuối kỳ. Bạn có thể sửa trong Cài đặt.
          </p>
          <h2 className="font-semibold">Danh mục mẫu</h2>
          <ul className="flex flex-col gap-2">
            {categories.map((c, i) => (
              <li
                key={c.key}
                className={cn(
                  "grid items-end gap-3 rounded-xl border border-border p-3 sm:grid-cols-[auto_1fr_9rem_14rem]",
                  !c.enabled && "opacity-60",
                )}
              >
                <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={c.enabled}
                    onChange={(e) => setCategory(c.key, { enabled: e.target.checked })}
                    className="size-4 accent-[var(--primary)]"
                    aria-label={`Dùng danh mục ${c.name || i + 1}`}
                  />
                  <span className="sm:sr-only">Dùng</span>
                </label>
                <Field
                  label={c.kind === "income" ? "Tên danh mục (Thu)" : "Tên danh mục"}
                  error={firstError(all, `categories.${i}.name`)}
                >
                  {(p) => (
                    <Input
                      {...p}
                      value={c.name}
                      maxLength={60}
                      disabled={!c.enabled}
                      onChange={(e) => setCategory(c.key, { name: e.target.value })}
                    />
                  )}
                </Field>
                {c.kind === "expense" ? (
                  <>
                    <Field
                      label="Hạn mức mặc định"
                      error={firstError(all, `categories.${i}.defaultLimit`)}
                    >
                      {(p) => (
                        <MoneyInput
                          {...p}
                          value={c.limit}
                          disabled={!c.enabled}
                          onValueChange={(v) => setCategory(c.key, { limit: v })}
                        />
                      )}
                    </Field>
                    <Field label="Cách xử lý phần dư">
                      {(p) => (
                        <NativeSelect
                          {...p}
                          value={c.policy}
                          disabled={!c.enabled}
                          onChange={(e) =>
                            setCategory(c.key, { policy: e.target.value as CategoryRow["policy"] })
                          }
                        >
                          <option value="carry">Giữ sang kỳ kế tiếp</option>
                          <option value="return_unassigned">Trả về Chưa phân bổ</option>
                          <option value="to_goal" disabled>
                            Chuyển vào quỹ mục tiêu · Sắp có
                          </option>
                        </NativeSelect>
                      )}
                    </Field>
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground sm:col-span-2">
                    Danh mục thu không có hạn mức.
                  </p>
                )}
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setCategories((rows) => [
                  ...rows,
                  {
                    key: nextKey.current++,
                    enabled: true,
                    name: "",
                    kind: "expense",
                    spendingGroup: "flexible",
                    limit: "",
                    policy: "carry",
                  },
                ])
              }
            >
              <Plus aria-hidden="true" />
              Thêm danh mục
            </Button>
          </div>
          <p className="type-caption font-medium text-muted-foreground">
            Chuyển vào quỹ mục tiêu · Sắp có: khi Quỹ mục tiêu mở ở Đợt 2, bạn có thể chuyển phần dư
            của danh mục vào quỹ.
          </p>
        </div>
      ) : null}

      <FormError message={stepError ?? form.formError} />
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-between">
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setStepError(null);
            setStep((s) => s - 1);
          }}
          disabled={form.pending}
        >
          Quay lại
        </Button>
        {step < 2 ? (
          <Button type="button" onClick={next} data-testid="setup-next">
            Tiếp tục
          </Button>
        ) : (
          <Button type="button" onClick={finish} disabled={form.pending} data-testid="setup-finish">
            {form.pending ? "Đang lưu…" : "Hoàn tất thiết lập"}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={pendingCurrency !== null}
        onOpenChange={(o) => !o && setPendingCurrency(null)}
        title="Đổi đơn vị cho bản nháp?"
        cancelLabel="Quay lại"
        confirmLabel="Đổi đơn vị cho bản nháp"
        onConfirm={() => {
          if (pendingCurrency) onCurrencyChange(pendingCurrency);
          setPendingCurrency(null);
        }}
      >
        <p>Các số dư và hạn mức bạn đã nhập sẽ giữ nguyên con số và dùng đơn vị mới.</p>
      </ConfirmDialog>
    </div>
  );
}
