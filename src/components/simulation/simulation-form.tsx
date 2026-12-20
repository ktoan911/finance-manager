"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import type {
  AccountRef,
  CategoryRef,
  CreateTransactionInput,
  PlannedItemResult,
  Result,
  TransactionResult,
} from "@/contracts";
import type {
  PurchaseSimulationVM,
  SavePlannedPurchaseInput,
  SimulatePurchaseInput,
} from "@/contracts/wave2";
import { isLocalDate, type LocalDate } from "@/domain/dates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ChartFrame } from "@/components/charts/chart-frame";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { BeforeAfter, ChipGroup, linkClass } from "@/components/cashflow/w2-ui";
import {
  ForecastChart,
  ForecastLegend,
  ForecastTable,
  type ForecastRow,
} from "@/components/cashflow/forecast-chart";
import {
  firstError,
  focusFirstInvalid,
  useActionForm,
  type FieldErrors,
} from "@/hooks/use-action-form";
import { fmtDate } from "@/lib/ui/format";
import { ACCOUNT_TYPE_UI } from "@/lib/ui/labels";

export interface SimulationActions {
  simulatePurchase: (i: SimulatePurchaseInput) => Promise<Result<PurchaseSimulationVM>>;
  savePlannedPurchase: (i: SavePlannedPurchaseInput) => Promise<Result<PlannedItemResult>>;
  createTransaction: (i: CreateTransactionInput) => Promise<Result<TransactionResult>>;
}

/** Bản nháp đã đủ trường (ngày, tiền đã chuẩn hóa). */
type Draft = {
  label: string;
  amount: number;
  date: LocalDate;
  categoryId: string;
  method:
    | { kind: "cash"; accountId: string }
    | { kind: "card"; cardAccountId: string; paymentDate: LocalDate | null };
};

function rowsFrom(
  sim: PurchaseSimulationVM,
  today: LocalDate,
  nextPayday: LocalDate,
): ForecastRow[] {
  const after = new Map(sim.seriesAfter.map((p) => [p.date, p.balance]));
  return sim.seriesBefore.map((p) => ({
    date: p.date,
    actual: p.date === today ? null : null,
    forecast: p.balance,
    after: after.get(p.date) ?? null,
    events: p.events,
    hasDue: p.events.some((e) => e.plannedItemId),
    hasOverdue: p.events.some((e) => e.overdue),
    isPayday: p.date === nextPayday,
    isLowest: sim.lowestBefore?.date === p.date,
    isToday: p.date === today,
  }));
}

const GAP_TEXT: Record<PurchaseSimulationVM["gaps"][number], string> = {
  no_forecast: "Chưa đủ dữ liệu để tính số dư thấp nhất.",
  no_budget_period: "Chưa có kỳ ngân sách chứa ngày mua, chưa tính được hạn mức.",
  missing_card_schedule: "Chọn ngày trích dự kiến để xem dòng tiền.",
};

/**
 * "Nếu mua món này?" (wave2-spec §6): mô phỏng trên bản tạm bằng `simulatePurchase` (không ghi),
 * chỉ ghi khi người dùng xác nhận (`createTransaction` hoặc `savePlannedPurchase`). Dữ liệu nháp
 * chỉ tồn tại khi biểu mẫu còn mở.
 */
export function SimulationForm({
  today,
  nextPayday,
  accounts,
  categories,
  cardsWithSchedule,
  actions,
  onClose,
  onDirtyChange,
}: {
  today: LocalDate;
  nextPayday: LocalDate;
  accounts: AccountRef[];
  categories: CategoryRef[];
  cardsWithSchedule: string[];
  actions: SimulationActions;
  onClose: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const money = useMoney();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState<string>(today);
  const [categoryId, setCategoryId] = useState("");
  const [method, setMethod] = useState<"cash" | "card">("cash");
  const [accountId, setAccountId] = useState("");
  const [cardId, setCardId] = useState("");
  const [paymentDate, setPaymentDate] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [sim, setSim] = useState<{ draft: Draft; vm: PurchaseSimulationVM } | null>(null);
  const [simState, setSimState] = useState<"idle" | "loading" | "error">("idle");
  const [simError, setSimError] = useState<string | null>(null);
  const [step, setStep] = useState<"form" | "choose" | "expense" | "plan">("form");
  const [stale, setStale] = useState(false);
  const save = useActionForm();
  const reqId = useRef(0);

  const liquid = accounts.filter((a) => !a.archived && a.type !== "credit_card");
  const cards = accounts.filter((a) => !a.archived && a.type === "credit_card");
  const cats = categories.filter((c) => !c.archived && c.kind === "expense");
  const dirty = Boolean(label || amount || categoryId || accountId || cardId);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const draft: Draft | null = useMemo(() => {
    const amt = money.read(amount);
    if (!label.trim() || !amt || amt <= 0 || !isLocalDate(date) || date < today || !categoryId)
      return null;
    if (method === "cash")
      return accountId
        ? {
            label: label.trim(),
            amount: amt,
            date,
            categoryId,
            method: { kind: "cash", accountId },
          }
        : null;
    if (!cardId) return null;
    return {
      label: label.trim(),
      amount: amt,
      date,
      categoryId,
      method: {
        kind: "card",
        cardAccountId: cardId,
        paymentDate: isLocalDate(paymentDate) ? paymentDate : null,
      },
    };
  }, [money, label, amount, date, today, categoryId, method, accountId, cardId, paymentDate]);

  const draftKey = draft ? JSON.stringify(draft) : "";
  useEffect(() => {
    if (!draft) return;
    const id = ++reqId.current;
    const t = setTimeout(async () => {
      setSimState("loading");
      try {
        const r = await actions.simulatePurchase(draft);
        if (id !== reqId.current) return;
        if (r.ok) {
          setSim({ draft, vm: r.data });
          setSimState("idle");
          setSimError(null);
          setErrors({});
        } else {
          setSimState("error");
          setErrors(r.error.fieldErrors ?? {});
          setSimError(r.error.fieldErrors ? null : r.error.message);
        }
      } catch {
        if (id === reqId.current) {
          setSimState("error");
          setSimError("Chưa tải được dự báo.");
        }
      }
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chạy lại theo nội dung bản nháp
  }, [draftKey]);

  const current = sim && draftKey === JSON.stringify(sim.draft) ? sim.vm : null;
  const rows = useMemo(
    () => (current ? rowsFrom(current, today, nextPayday) : []),
    [current, today, nextPayday],
  );
  const catName = cats.find((c) => c.id === categoryId)?.name ?? "danh mục";

  const validate = (): boolean => {
    const v: FieldErrors = {};
    if (!label.trim()) v.label = ["Nhập tên món."];
    const amountError = money.error(amount);
    if (amountError) v.amount = [amountError];
    if (!isLocalDate(date) || date < today) v.date = ["Chọn ngày mua từ hôm nay trở đi."];
    if (!categoryId) v.categoryId = ["Chọn danh mục chi."];
    if (method === "cash" && !accountId) v.accountId = ["Chọn tài khoản hoặc thẻ đang dùng."];
    if (method === "card" && !cardId) v.cardId = ["Chọn tài khoản hoặc thẻ đang dùng."];
    if (method === "card" && paymentDate && !isLocalDate(paymentDate))
      v.paymentDate = ["Nhập ngày trích hợp lệ, ví dụ 10/01/2027."];
    setErrors(v);
    if (Object.keys(v).length) {
      focusFirstInvalid(formRef.current);
      return false;
    }
    return true;
  };

  const onContinue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate()) return;
    if (!current) {
      setSimError("Đang tính dự báo… Thử lại sau giây lát.");
      return;
    }
    setStep("choose");
  };

  const saveExpense = async () => {
    if (!sim) return;
    const d = sim.draft;
    const account = d.method.kind === "cash" ? d.method.accountId : d.method.cardAccountId;
    const r = await save.run((key, submitMoney) =>
      submitMoney(actions.createTransaction, {
        type: "expense",
        idempotencyKey: key,
        date: d.date,
        accountId: account,
        amount: d.amount,
        splits: [{ categoryId: d.categoryId, amount: d.amount }],
        merchant: d.label,
      }),
    );
    if (r?.ok) {
      toast.success("Đã ghi giao dịch.", {
        action: { label: "Xem giao dịch", onClick: () => router.push("/giao-dich") },
      });
      onDirtyChange?.(false);
      onClose();
      router.refresh();
    }
  };

  const savePlan = async () => {
    if (!sim) return;
    const r = await save.run((key, submitMoney) =>
      submitMoney(actions.savePlannedPurchase, {
        ...sim.draft,
        idempotencyKey: key,
        simulationHash: sim.vm.simulationHash,
      }),
    );
    if (r?.ok) {
      toast.success("Đã lưu khoản mua dự kiến.", {
        action: { label: "Xem kế hoạch", onClick: () => router.push("/dong-tien?tab=ke-hoach") },
      });
      onDirtyChange?.(false);
      onClose();
      router.refresh();
    } else if (r && r.error.code === "CONFLICT" && r.error.details?.reason !== "currency_changed") {
      setStale(true);
      setStep("form");
      reqId.current++;
      setSim(null);
      // Tính lại với số liệu mới.
      const again = await actions.simulatePurchase(sim.draft);
      if (again.ok) setSim({ draft: sim.draft, vm: again.data });
    }
  };

  const outflowNote =
    current && sim?.draft.method.kind === "card" && current.outflowDate
      ? `Hạn mức tính theo ngày mua ${fmtDate(sim.draft.date, today)}. Dòng tiền trả thẻ tính theo ngày trích ${fmtDate(current.outflowDate, today)}.`
      : null;

  if (step === "choose" || step === "expense" || step === "plan") {
    const d = sim!.draft;
    const v = sim!.vm;
    return (
      <div className="flex flex-col gap-4" data-testid="simulation-confirm">
        <p className="text-sm">
          <span className="font-semibold">{d.label}</span> ·{" "}
          <span className="num">{money.format(d.amount)}</span> ·{" "}
          <span className="num">{fmtDate(d.date, today)}</span> · {catName}
        </p>
        {step === "choose" ? (
          <div className="grid gap-3">
            <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
              <h3 className="font-semibold">Đã mua món này?</h3>
              <p className="text-sm text-muted-foreground">Ghi giao dịch chi vào ngày mua.</p>
              {d.date !== today ? (
                <p className="text-sm text-muted-foreground">
                  Chỉ ghi giao dịch chi cho khoản mua hôm nay.
                </p>
              ) : null}
              <Button
                type="button"
                variant="outline"
                onClick={() => setStep("expense")}
                disabled={d.date !== today}
                data-testid="sim-choose-expense"
              >
                Ghi giao dịch chi
              </Button>
            </section>
            <section className="flex flex-col gap-2 rounded-lg border border-border p-4">
              <h3 className="font-semibold">Chưa mua?</h3>
              <p className="text-sm text-muted-foreground">
                Lưu khoản mua dự kiến và xem trong Kế hoạch.
              </p>
              <Button type="button" onClick={() => setStep("plan")} data-testid="sim-choose-plan">
                Lưu khoản mua dự kiến
              </Button>
            </section>
          </div>
        ) : step === "expense" ? (
          <section
            className="flex flex-col gap-2 rounded-lg border border-border p-4 text-sm"
            aria-label="Ghi giao dịch chi"
          >
            <h3 className="font-semibold">Ghi giao dịch chi</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">Ngày</dt>
              <dd className="num">{fmtDate(d.date, today)}</dd>
              <dt className="text-muted-foreground">Tài khoản</dt>
              <dd>
                {
                  accounts.find(
                    (a) =>
                      a.id ===
                      (d.method.kind === "cash" ? d.method.accountId : d.method.cardAccountId),
                  )?.name
                }
              </dd>
              <dt className="text-muted-foreground">Danh mục</dt>
              <dd>{catName}</dd>
              <dt className="text-muted-foreground">Cửa hàng</dt>
              <dd>{d.label}</dd>
              <dt className="text-muted-foreground">Số tiền</dt>
              <dd className="num font-semibold">{money.format(d.amount)}</dd>
            </dl>
          </section>
        ) : (
          <section
            className="flex flex-col gap-2 rounded-lg border border-border p-4 text-sm"
            aria-label="Lưu khoản mua dự kiến"
            data-testid="sim-plan-summary"
          >
            <h3 className="font-semibold">Lưu khoản mua dự kiến</h3>
            <p className="num">Ngày mua {fmtDate(d.date, today)}.</p>
            {v.budget ? (
              <p className="num">
                {v.budget.category.name}: còn lại {money.format(v.budget.remainingBefore)} →{" "}
                {money.format(v.budget.remainingAfter)} trong kỳ {v.budget.period.label}.
              </p>
            ) : null}
            {v.outflowDate ? (
              <p className="num">
                {d.method.kind === "card"
                  ? `Góp vào tiền trả thẻ ngày ${fmtDate(v.outflowDate, today)}, không thêm dòng ra thứ hai.`
                  : `Dòng ra ${money.format(-d.amount)} ngày ${fmtDate(v.outflowDate, today)}.`}
              </p>
            ) : null}
          </section>
        )}
        <FormError message={save.formError} />
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={() => setStep(step === "choose" ? "form" : "choose")}
            disabled={save.pending}
          >
            Quay lại
          </Button>
          {step === "expense" ? (
            <Button
              type="button"
              onClick={saveExpense}
              disabled={save.pending}
              data-testid="sim-save-expense"
            >
              {save.pending ? "Đang lưu…" : "Lưu giao dịch"}
            </Button>
          ) : step === "plan" ? (
            <Button
              type="button"
              onClick={savePlan}
              disabled={save.pending}
              data-testid="sim-save-plan"
            >
              {save.pending ? "Đang lưu…" : "Lưu khoản mua dự kiến"}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={onContinue}
      className="flex flex-col gap-4"
      data-testid="simulation-form"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Tên món" error={firstError(errors, "label")}>
          {(p) => (
            <Input
              {...p}
              value={label}
              maxLength={80}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Ví dụ: Tai nghe"
            />
          )}
        </Field>
        <Field label={money.label("Số tiền")} error={firstError(errors, "amount")}>
          {(p) => <MoneyInput {...p} value={amount} onValueChange={setAmount} />}
        </Field>
        <Field label="Ngày mua" error={firstError(errors, "date")}>
          {(p) => <DateInput {...p} className="num" value={date} onValueChange={setDate} />}
        </Field>
        <Field label="Danh mục" error={firstError(errors, "categoryId")}>
          {(p) => (
            <NativeSelect {...p} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Chọn danh mục</option>
              {cats.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      </div>
      <ChipGroup
        label="Phương thức"
        value={method}
        onChange={setMethod}
        options={[
          { value: "cash", label: "Tiền mặt" },
          { value: "card", label: "Thẻ" },
        ]}
      />
      {method === "cash" ? (
        <Field
          label="Tài khoản thanh toán"
          error={firstError(errors, "accountId") ?? firstError(errors, "method.accountId")}
        >
          {(p) => (
            <NativeSelect {...p} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">Chọn tài khoản</option>
              {liquid.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {ACCOUNT_TYPE_UI[a.type].label}
                </option>
              ))}
            </NativeSelect>
          )}
        </Field>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Thẻ tín dụng"
            error={firstError(errors, "cardId") ?? firstError(errors, "method.cardAccountId")}
          >
            {(p) => (
              <NativeSelect {...p} value={cardId} onChange={(e) => setCardId(e.target.value)}>
                <option value="">Chọn thẻ</option>
                {cards.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            label="Ngày trích dự kiến"
            hint={
              cardId && cardsWithSchedule.includes(cardId)
                ? "Để trống để dùng lịch thẻ."
                : "Chưa thấy lịch thẻ trong tầm dự báo: nhập ngày trích nếu biết."
            }
            error={firstError(errors, "paymentDate") ?? firstError(errors, "method.paymentDate")}
          >
            {(p) => (
              <DateInput
                {...p}
                className="num"
                value={paymentDate}
                onValueChange={setPaymentDate}
              />
            )}
          </Field>
        </div>
      )}

      {stale ? (
        <p
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-sm font-medium text-warning"
        >
          Số liệu vừa đổi. Xem lại kết quả trước khi tiếp tục.
        </p>
      ) : null}

      <section
        aria-label="Xem trước"
        aria-live="polite"
        aria-busy={simState === "loading"}
        className="flex flex-col gap-3"
        data-testid="simulation-result"
      >
        {!draft ? (
          <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
            Nhập đủ tên món, số tiền, ngày mua, danh mục và tài khoản để xem trước.
          </p>
        ) : simState === "loading" && !current ? (
          <p className="rounded-lg border border-border p-3 text-sm">Đang tính dự báo…</p>
        ) : simState === "error" && simError ? (
          <p
            role="alert"
            className="rounded-lg border border-negative/40 bg-negative-surface p-3 text-sm text-negative"
          >
            {simError}
          </p>
        ) : current ? (
          <>
            {/* UI2-4: thứ tự đọc — còn lại, cảnh báo vượt, số dư thấp nhất, rồi các số phụ. */}
            <dl className="rounded-lg border border-border px-3 py-2">
              {current.budget ? (
                <BeforeAfter
                  label={`Còn lại trước / sau khi mua · ${current.budget.category.name}`}
                  before={current.budget.remainingBefore}
                  after={current.budget.remainingAfter}
                  testId="sim-remaining"
                />
              ) : null}
            </dl>
            {current.budget?.overBudgetAfter ? (
              <Notice
                tone="negative"
                title={`Sau khi mua, ${current.budget.category.name} vượt ${money.format(-current.budget.remainingAfter)}.`}
              />
            ) : null}
            {current.shortfallAfter ? (
              <Notice
                tone="negative"
                title={`Dự kiến thiếu ${money.format(current.shortfallAfter.amount)} vào ${fmtDate(current.shortfallAfter.date, today)}.`}
              />
            ) : null}
            <dl className="rounded-lg border border-border px-3 py-2">
              <div className="flex flex-wrap justify-between gap-2 py-1 text-sm">
                <dt className="text-muted-foreground">Số dư thấp nhất trước khi mua</dt>
                <dd className="num font-semibold">
                  {current.lowestBefore
                    ? `${money.format(current.lowestBefore.balance)} ngày ${fmtDate(current.lowestBefore.date, today)}`
                    : "—"}
                </dd>
              </div>
              <div
                className="flex flex-wrap justify-between gap-2 py-1 text-sm"
                data-testid="sim-lowest-after"
              >
                <dt className="text-muted-foreground">Số dư thấp nhất sau khi mua</dt>
                <dd className="num font-semibold">
                  {current.lowestAfter
                    ? `${money.format(current.lowestAfter.balance)} ngày ${fmtDate(current.lowestAfter.date, today)}`
                    : "—"}
                </dd>
              </div>
              <BeforeAfter
                label="Còn tiêu được đến kỳ lương"
                before={current.availableBefore}
                after={current.availableAfter}
                testId="sim-available"
              />
              {current.budget ? (
                <div className="flex flex-wrap justify-between gap-2 py-1 text-sm">
                  <dt className="text-muted-foreground">Đã chi trong kỳ</dt>
                  <dd className="num">
                    {money.format(current.budget.spentBefore)} →{" "}
                    {money.format(current.budget.spentAfter)} /{" "}
                    {money.format(current.budget.adjustedLimit)}
                  </dd>
                </div>
              ) : null}
            </dl>
            {current.dateAdvice ? (
              <DateAdviceNote
                advice={current.dateAdvice}
                today={today}
                onPick={(d) => setDate(d)}
              />
            ) : null}
            {current.budget?.isPreview ? (
              <p className="-mt-2 type-caption font-medium text-muted-foreground">
                Dự kiến theo hạn mức mặc định
              </p>
            ) : null}
            {outflowNote ? <p className="num text-sm">{outflowNote}</p> : null}
            {current.outsideHorizon && current.outflowDate ? (
              <Notice
                tone="forecast"
                title={`Khoản này tác động vào ${fmtDate(current.outflowDate, today)}, ngoài khoảng dự báo đang xem.`}
                action={
                  <Link href="/cai-dat" className={linkClass}>
                    Đổi số ngày dự báo
                  </Link>
                }
              />
            ) : null}
            {current.gaps.map((g) => (
              <p key={g} className="text-sm text-muted-foreground">
                {GAP_TEXT[g]}
              </p>
            ))}
            <details className="rounded-lg border border-border p-3 text-sm">
              <summary className="min-h-11 cursor-pointer content-center font-medium text-primary">
                Xem cách tính
              </summary>
              <p className="mt-1 text-muted-foreground">
                Khoản chi tính vào hạn mức của kỳ ngân sách chứa ngày mua. Tiền mặt rời tài khoản
                vào ngày mua; thẻ rời tài khoản trả thẻ vào ngày trích của kỳ sao kê, cộng vào nghĩa
                vụ hiện có một lần. Còn tiêu được = số dư hiện tại + thu đã xác nhận − khoản phải
                trả trước ngày lương − dự phòng − tiền giữ cho quỹ (chỉ phần chưa tính vào dòng tiền
                ra).
              </p>
            </details>
            {rows.length > 0 ? (
              <ChartFrame
                title="Dự báo gốc / Sau khi mua"
                headingLevel={3}
                legend={<ForecastLegend compare />}
                table={
                  <ForecastTable
                    rows={rows}
                    today={today}
                    compare
                    caption="Số dư dự báo trước và sau khi mua"
                  />
                }
              >
                <ForecastChart
                  rows={rows}
                  today={today}
                  nextPayday={nextPayday}
                  lowest={current.lowestBefore}
                  lowestAfter={current.lowestAfter}
                  compare
                  className="h-56 lg:h-64"
                />
              </ChartFrame>
            ) : null}
          </>
        ) : null}
      </section>

      <FormError message={simError && simState !== "error" ? simError : null} />
      <div className="sticky bottom-0 flex gap-2 border-t border-border bg-popover pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <Button type="button" variant="outline" onClick={onClose}>
          Hủy
        </Button>
        <Button type="submit" className="flex-1 sm:ml-auto sm:flex-none" data-testid="sim-continue">
          Tiếp tục
        </Button>
      </div>
    </form>
  );
}

/** Hỏi "Bỏ mô phỏng này?" khi đóng lúc đã nhập dữ liệu. */
export function DiscardSimulationDialog({
  open,
  onOpenChange,
  onDiscard,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDiscard: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Bỏ mô phỏng này?"
      cancelLabel="Quay lại"
      confirmLabel="Bỏ mô phỏng"
      destructive
      onConfirm={onDiscard}
    />
  );
}

/** D51 · C4: ngày mua tốt (số dư không xuống dưới mức dự phòng) và số cần để dành thêm. */
function DateAdviceNote({
  advice,
  today,
  onPick,
}: {
  advice: NonNullable<PurchaseSimulationVM["dateAdvice"]>;
  today: LocalDate;
  onPick: (d: LocalDate) => void;
}) {
  const money = useMoney();
  const safe = advice.chosen !== null && advice.chosen.lowest >= advice.safety;
  const pick = (d: LocalDate) => (
    <Button type="button" variant="outline" size="sm" onClick={() => onPick(d)}>
      Chọn ngày {fmtDate(d, today)}
    </Button>
  );
  if (safe)
    return (
      <p className="num text-sm text-positive" data-testid="sim-date-advice">
        Ngày này ổn: số dư thấp nhất còn {money.format(advice.chosen!.lowest)}, vẫn giữ được dự
        phòng {money.format(advice.safety)}.
      </p>
    );
  if (advice.earliestSafe)
    return (
      <Notice
        tone="forecast"
        title={`Nên mua từ ${fmtDate(advice.earliestSafe.date, today)}.`}
        action={pick(advice.earliestSafe.date)}
      >
        <span className="num" data-testid="sim-date-advice">
          Mua từ ngày đó thì số dư thấp nhất còn {money.format(advice.earliestSafe.lowest)}, vẫn giữ
          được dự phòng {money.format(advice.safety)}.
        </span>
      </Notice>
    );
  const perMonth = Math.ceil(advice.missing / 3 / 100) * 100;
  return (
    <Notice
      tone="warning"
      title="Trong khoảng dự báo chưa có ngày mua an toàn."
      action={advice.best.date !== advice.chosen?.date ? pick(advice.best.date) : undefined}
    >
      <span className="num" data-testid="sim-date-advice">
        Ngày đỡ nhất là {fmtDate(advice.best.date, today)} (thấp nhất{" "}
        {money.format(advice.best.lowest)}). Cần thêm {money.format(advice.missing)} để giữ dự
        phòng; ví dụ để dành {money.format(perMonth)} mỗi tháng trong 3 tháng.
      </span>
    </Notice>
  );
}
