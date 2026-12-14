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
import { Banknote, CalendarDays, ChevronDown, Plus, Tag, Wallet } from "lucide-react";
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
import type {
  CardOverviewVM,
  CardPaymentMonth,
  CreateRecurringRuleInput,
  RecurringRuleResult,
  SetCardScheduleInput,
} from "@/contracts/wave2";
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
import { suggestLimits } from "@/lib/onboarding/suggest-limits";
import { ACCOUNT_TYPE_UI, CURRENCY_NAMES } from "@/lib/ui/labels";
import { cn } from "@/lib/utils";

interface AccountRow {
  key: number;
  type: UserAccountType;
  name: string;
  date: string;
  balance: string;
  include: boolean;
  /** UX #7: lịch thẻ (chỉ thẻ tín dụng); để trống = cài sau ở trang thẻ. */
  closingDay: string;
  paymentDay: string;
  paymentMonth: CardPaymentMonth;
  /** Khóa dòng tài khoản trả thẻ trong bản nháp. */
  paymentAccountKey: string;
}

const newAccount = (
  key: number,
  type: UserAccountType,
  name: string,
  date: string,
): AccountRow => ({
  key,
  type,
  name,
  date,
  balance: "",
  include: defaultIncludeInCashflow(type),
  closingDay: "",
  paymentDay: "",
  paymentMonth: "next_month",
  paymentAccountKey: "",
});

const dayValid = (v: string) => {
  const n = Number(v);
  return v.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 31;
};

interface CategoryRow {
  key: number;
  enabled: boolean;
  name: string;
  kind: CategoryKind;
  spendingGroup: CompleteOnboardingInput["categories"][number]["spendingGroup"];
  limit: string;
  policy: "carry" | "return_unassigned";
}

// UX #7: thêm bước Lương (lịch lương định kỳ + gợi ý hạn mức 50/30/20); lịch thẻ hỏi ngay ở
// bước Tài khoản.
const STEPS = ["Kỳ lương", "Tài khoản", "Lương", "Danh mục"] as const;
const STEP_ICONS = [CalendarDays, Wallet, Banknote, Tag];
const LAST = STEPS.length - 1;

type WizardProps = {
  today: LocalDate;
  moneyEpoch: number;
  /** Đơn vị hiện tại của sổ: đổi đơn vị khi hoàn tất làm moneyEpoch tăng 1 (D23). */
  initialCurrency: Currency;
  alreadyCompleted: boolean;
  completeOnboarding: (input: CompleteOnboardingInput) => Promise<Result<OnboardingResult>>;
  createRecurringRule: (input: CreateRecurringRuleInput) => Promise<Result<RecurringRuleResult>>;
  setCardSchedule: (input: SetCardScheduleInput) => Promise<Result<CardOverviewVM>>;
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
  moneyEpoch,
  initialCurrency,
  alreadyCompleted,
  completeOnboarding,
  createRecurringRule,
  setCardSchedule,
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
    newAccount(1, "bank", "Ngân hàng chính", today),
  ]);
  const [salary, setSalary] = useState("");
  const [salaryAccountKey, setSalaryAccountKey] = useState("1");
  /** Người dùng đã tự sửa hạn mức → không ghi đè bằng gợi ý theo lương. */
  const [limitsTouched, setLimitsTouched] = useState(false);
  const [suggestedFor, setSuggestedFor] = useState<number | null>(null);
  const [categories, setCategories] = useState<CategoryRow[]>(() =>
    DEFAULT_CATEGORIES.map((c, i) => ({
      key: i,
      enabled: !c.optional,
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
  /** Tài khoản nhận lương / trả thẻ: mọi tài khoản trừ thẻ tín dụng. */
  const payableAccounts = accounts.filter((a) => a.type !== "credit_card");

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
        if (a.type === "credit_card" && (a.closingDay.trim() || a.paymentDay.trim())) {
          if (!dayValid(a.closingDay)) e[`accounts.${i}.closingDay`] = ["Chọn ngày chốt 1–31."];
          if (!dayValid(a.paymentDay)) e[`accounts.${i}.paymentDay`] = ["Chọn ngày trích 1–31."];
          else if (
            a.paymentMonth === "same_month" &&
            dayValid(a.closingDay) &&
            !(Number(a.closingDay) <= 27 && Number(a.paymentDay) > Number(a.closingDay))
          )
            e[`accounts.${i}.paymentDay`] = [
              "Trích cùng tháng cần ngày chốt ≤ 27 và ngày trích sau ngày chốt.",
            ];
          if (!payableAccounts.some((p) => String(p.key) === a.paymentAccountKey))
            e[`accounts.${i}.paymentAccountId`] = ["Chọn tài khoản trả thẻ."];
        }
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
    if (s === 2 && salary.trim()) {
      const m = money.error(salary);
      if (m) e.salary = [m];
      else if (!payableAccounts.some((p) => String(p.key) === salaryAccountKey))
        e.salaryAccountId = ["Chọn tài khoản nhận lương."];
    }
    if (s === 3) {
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
    // UX #7: rời bước Lương → gợi ý hạn mức theo 50/30/20 (nếu chưa tự sửa).
    const salaryValue = money.read(salary);
    if (step === 2 && salaryValue && !limitsTouched) {
      const suggested = suggestLimits(
        categories
          .filter((c) => c.kind === "expense")
          .map((c) => ({
            key: c.key,
            spendingGroup: c.spendingGroup ?? "flexible",
            weight: DEFAULT_CATEGORIES[c.key]?.defaultLimit ?? null,
          })),
        salaryValue,
        // Bước làm tròn hạn mức như bộ tính tư vấn: ¥500 / 50.000 ₫.
        money.currency === "VND" ? 50_000 : 500,
      );
      setCategories((rows) =>
        rows.map((r) => (suggested.has(r.key) ? { ...r, limit: String(suggested.get(r.key)) } : r)),
      );
      setSuggestedFor(salaryValue);
    }
    setStep((s) => s + 1);
  };

  const finish = async () => {
    const v = validate(LAST);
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
      const warnings = await createSchedules(r.data);
      if (warnings.length > 0) {
        toast.warning(`Đã hoàn tất thiết lập. ${warnings.join(" ")}`);
      } else {
        toast.success("Đã hoàn tất thiết lập.");
      }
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

  /**
   * UX #7: sau khi thiết lập xong, tạo lịch lương định kỳ và lịch các thẻ. Lỗi ở bước này không
   * hủy thiết lập: báo lại để người dùng thêm sau ở Dòng tiền hoặc trang thẻ.
   */
  async function createSchedules(result: OnboardingResult): Promise<string[]> {
    const warnings: string[] = [];
    const idOf = (key: string) => {
      const i = accounts.findIndex((a) => String(a.key) === key);
      return i >= 0 ? result.accountIds[i] : undefined;
    };
    const salaryValue = money.read(salary);
    const chosen = categories.filter((c) => c.enabled);
    const incomeIndex = chosen.findIndex((c) => c.kind === "income");
    const salaryAccountId = idOf(salaryAccountKey);
    if (salaryValue && salaryAccountId) {
      try {
        const res = await createRecurringRule({
          // Đổi đơn vị khi hoàn tất làm moneyEpoch tăng 1 (D23).
          moneyEpoch: moneyEpoch + (money.currency !== initialCurrency ? 1 : 0),
          idempotencyKey: crypto.randomUUID(),
          kind: "salary",
          name: "Lương",
          amount: salaryValue,
          accountId: salaryAccountId,
          categoryId: incomeIndex >= 0 ? (result.categoryIds[incomeIndex] ?? null) : null,
          frequency: { kind: "payday" },
          startDate: today,
        });
        if (!res.ok) warnings.push(`Chưa tạo được lịch lương: ${res.error.message}`);
      } catch {
        warnings.push("Chưa tạo được lịch lương.");
      }
    }
    for (const [i, a] of accounts.entries()) {
      if (a.type !== "credit_card" || !dayValid(a.closingDay) || !dayValid(a.paymentDay)) continue;
      const cardId = result.accountIds[i];
      const payId = idOf(a.paymentAccountKey);
      if (!cardId || !payId) continue;
      try {
        const res = await setCardSchedule({
          cardAccountId: cardId,
          closingDay: Number(a.closingDay),
          paymentDay: Number(a.paymentDay),
          paymentMonth: a.paymentMonth,
          paymentAccountId: payId,
          effectiveFrom: a.date as LocalDate,
        });
        if (!res.ok) warnings.push(`Chưa cài được lịch thẻ ${a.name}: ${res.error.message}`);
      } catch {
        warnings.push(`Chưa cài được lịch thẻ ${a.name}.`);
      }
    }
    if (warnings.length > 0) warnings.push("Bạn có thể thêm lại ở Dòng tiền hoặc trang thẻ.");
    return warnings;
  }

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
              Đặt ngày lương, thêm tài khoản và lương thực nhận, chọn danh mục để bắt đầu.
            </p>
          </div>
          <Button size="lg" onClick={() => setStep(0)} data-testid="start-setup">
            Bắt đầu thiết lập
          </Button>
        </div>
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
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
        <p className="text-sm font-medium text-muted-foreground">
          Bước {step + 1}/{STEPS.length}
        </p>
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
            Nhập số dư hiện tại của từng tài khoản. Thẻ tín dụng: nhập dư nợ và lịch trả để Sổ Tiền
            trừ đúng khoản phải trả.
          </p>
          {accounts.map((a, i) => {
            const card = a.type === "credit_card";
            const err = (k: string) => firstError(all, `accounts.${i}.${k}`);
            return (
              <fieldset
                key={a.key}
                className="flex flex-col gap-3 rounded-xl border border-border p-3"
                data-testid="setup-account"
              >
                <legend className="sr-only">Tài khoản {i + 1}</legend>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium" aria-hidden="true">
                    Tài khoản {i + 1}
                  </span>
                  {/* UX #17: nút xóa có chữ, nằm cùng hàng tiêu đề. */}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="text-negative"
                    aria-label={`Xóa tài khoản ${i + 1}`}
                    onClick={() => setAccounts((rows) => rows.filter((r) => r.key !== a.key))}
                    disabled={accounts.length <= 1}
                  >
                    Xóa
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-[10rem_1fr_11rem]">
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
                  <Field label="Tên tài khoản" error={err("name")}>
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
                  <Field
                    label={money.label(card ? "Dư nợ đầu" : "Số dư đầu")}
                    error={err("openingBalance")}
                    className="col-span-2 sm:col-span-1"
                  >
                    {(p) => (
                      <MoneyInput
                        {...p}
                        value={a.balance}
                        placeholder="0"
                        onValueChange={(v) => setAccount(a.key, { balance: v })}
                      />
                    )}
                  </Field>
                </div>
                {card ? (
                  <div
                    className="grid grid-cols-2 gap-3 rounded-lg bg-muted/60 p-3 sm:grid-cols-4"
                    data-testid="setup-card-schedule"
                  >
                    <p className="col-span-2 text-sm font-medium sm:col-span-4">
                      Lịch thẻ{" "}
                      <span className="font-normal text-muted-foreground">
                        (để trống nếu chưa biết)
                      </span>
                    </p>
                    <Field label="Ngày chốt" error={err("closingDay")}>
                      {(p) => (
                        <Input
                          {...p}
                          inputMode="numeric"
                          className="num"
                          placeholder="15"
                          value={a.closingDay}
                          onChange={(e) =>
                            setAccount(a.key, {
                              closingDay: e.target.value.replace(/\D/g, "").slice(0, 2),
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field label="Ngày trích" error={err("paymentDay")}>
                      {(p) => (
                        <Input
                          {...p}
                          inputMode="numeric"
                          className="num"
                          placeholder="10"
                          value={a.paymentDay}
                          onChange={(e) =>
                            setAccount(a.key, {
                              paymentDay: e.target.value.replace(/\D/g, "").slice(0, 2),
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field label="Trích vào">
                      {(p) => (
                        <NativeSelect
                          {...p}
                          value={a.paymentMonth}
                          onChange={(e) =>
                            setAccount(a.key, { paymentMonth: e.target.value as CardPaymentMonth })
                          }
                        >
                          <option value="next_month">Tháng sau</option>
                          <option value="same_month">Cùng tháng</option>
                        </NativeSelect>
                      )}
                    </Field>
                    <Field label="Trả từ tài khoản" error={err("paymentAccountId")}>
                      {(p) => (
                        <NativeSelect
                          {...p}
                          value={a.paymentAccountKey}
                          onChange={(e) => setAccount(a.key, { paymentAccountKey: e.target.value })}
                        >
                          <option value="">Chọn tài khoản</option>
                          {payableAccounts.map((pa) => (
                            <option key={pa.key} value={String(pa.key)}>
                              {pa.name || "Tài khoản chưa đặt tên"}
                            </option>
                          ))}
                        </NativeSelect>
                      )}
                    </Field>
                  </div>
                ) : null}
                {/* UX #17: ngày số dư (mặc định hôm nay) và tùy chọn dòng tiền gom vào "Tùy chọn". */}
                <details className="group text-sm" open={Boolean(err("openingDate"))}>
                  <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
                    <ChevronDown
                      aria-hidden="true"
                      className="size-4 transition-transform group-open:rotate-180"
                    />
                    Tùy chọn
                  </summary>
                  <div className="grid gap-3 pt-2 sm:grid-cols-[11rem_1fr] sm:items-end">
                    <Field label="Ngày số dư" error={err("openingDate")}>
                      {(p) => (
                        <DateInput
                          {...p}
                          className="num"
                          value={a.date}
                          onValueChange={(v) => setAccount(a.key, { date: v })}
                        />
                      )}
                    </Field>
                    <label className="flex min-h-11 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={a.include}
                        onChange={(e) => setAccount(a.key, { include: e.target.checked })}
                        className="size-4 accent-[var(--primary)]"
                      />
                      Tính vào dòng tiền
                    </label>
                  </div>
                </details>
              </fieldset>
            );
          })}
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                setAccounts((rows) => [...rows, newAccount(nextKey.current++, "cash", "", today)])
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
        <div className="flex flex-col gap-4" data-testid="setup-salary">
          <p className="text-sm text-muted-foreground">
            Lương thực nhận (sau thuế và bảo hiểm) là cơ sở để Sổ Tiền và trợ lý chia thu nhập mỗi
            kỳ. Sổ Tiền tạo lịch lương định kỳ vào ngày {pd || "nhận lương"} và gợi ý hạn mức theo
            50/30/20. Bỏ trống nếu muốn nhập sau.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label={money.label("Lương thực nhận mỗi kỳ")}
              error={firstError(all, "salary")}
              hint={!firstError(all, "salary") ? money.hint : undefined}
            >
              {(p) => (
                <MoneyInput {...p} value={salary} placeholder="0" onValueChange={setSalary} />
              )}
            </Field>
            <Field label="Tài khoản nhận lương" error={firstError(all, "salaryAccountId")}>
              {(p) => (
                <NativeSelect
                  {...p}
                  value={salaryAccountKey}
                  onChange={(e) => setSalaryAccountKey(e.target.value)}
                >
                  <option value="">Chọn tài khoản</option>
                  {payableAccounts.map((pa) => (
                    <option key={pa.key} value={String(pa.key)}>
                      {pa.name || "Tài khoản chưa đặt tên"}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </div>
        </div>
      ) : null}

      {step === 3 ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Bỏ chọn danh mục không dùng, sửa hạn mức mỗi kỳ nếu cần. Bạn có thể đổi sau trong Cài
            đặt.
          </p>
          {suggestedFor !== null && !limitsTouched ? (
            <Notice tone="info" title="Hạn mức gợi ý theo lương">
              <span className="num">
                {formatMoney(suggestedFor, money.currency)}: 50 % cho cố định và thiết yếu, 30 % cho
                linh hoạt, 20 % để dành.
              </span>
            </Notice>
          ) : null}
          <h2 className="font-semibold">Danh mục mẫu</h2>
          {/* UX #17: mỗi danh mục một hàng (dùng · tên · hạn mức). */}
          <div
            aria-hidden="true"
            className="grid grid-cols-[2.75rem_1fr_8.5rem] gap-2 px-1 type-caption font-semibold text-muted-foreground"
          >
            <span>Dùng</span>
            <span>Tên</span>
            <span className="text-right">Hạn mức mỗi kỳ</span>
          </div>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border">
            {categories.map((c, i) => (
              <li
                key={c.key}
                className={cn(
                  "grid grid-cols-[2.75rem_1fr_8.5rem] items-start gap-2 px-1 py-2",
                  !c.enabled && "opacity-60",
                )}
                data-testid="setup-category"
              >
                <label className="flex min-h-11 cursor-pointer items-center justify-center">
                  <input
                    type="checkbox"
                    checked={c.enabled}
                    onChange={(e) => setCategory(c.key, { enabled: e.target.checked })}
                    className="size-4 accent-[var(--primary)]"
                    aria-label={`Dùng danh mục ${c.name || i + 1}`}
                  />
                </label>
                <Field
                  label={
                    c.kind === "income" ? `Tên danh mục thu ${i + 1}` : `Tên danh mục ${i + 1}`
                  }
                  labelClassName="sr-only"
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
                  <Field
                    label={`Hạn mức ${c.name || `danh mục ${i + 1}`}`}
                    labelClassName="sr-only"
                    error={firstError(all, `categories.${i}.defaultLimit`)}
                  >
                    {(p) => (
                      <MoneyInput
                        {...p}
                        value={c.limit}
                        disabled={!c.enabled}
                        placeholder="0"
                        onValueChange={(v) => {
                          setLimitsTouched(true);
                          setCategory(c.key, { limit: v });
                        }}
                      />
                    )}
                  </Field>
                ) : (
                  <p className="flex min-h-11 items-center justify-end pr-2 text-sm text-muted-foreground">
                    Thu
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
          {/* UX #17: cách xử lý phần dư ít người cần chỉnh ngay, để trong "Tùy chọn". */}
          <details className="group rounded-xl border border-border px-3 text-sm">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium [&::-webkit-details-marker]:hidden">
              <ChevronDown
                aria-hidden="true"
                className="size-4 transition-transform group-open:rotate-180"
              />
              Tùy chọn: cách xử lý phần dư cuối kỳ
            </summary>
            <ul className="flex flex-col gap-2 pb-3">
              {categories
                .filter((c) => c.kind === "expense" && c.enabled)
                .map((c) => (
                  <li key={c.key} className="grid grid-cols-[1fr_12rem] items-center gap-2">
                    <span id={`policy-${c.key}`}>{c.name || "Danh mục mới"}</span>
                    <NativeSelect
                      aria-labelledby={`policy-${c.key}`}
                      value={c.policy}
                      onChange={(e) =>
                        setCategory(c.key, { policy: e.target.value as CategoryRow["policy"] })
                      }
                    >
                      <option value="carry">Giữ sang kỳ kế tiếp</option>
                      <option value="return_unassigned">Trả về Chưa phân bổ</option>
                    </NativeSelect>
                  </li>
                ))}
            </ul>
          </details>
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
        {step < LAST ? (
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
