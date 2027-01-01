"use client";

/**
 * D39: trang "Nhận lương" — 5 bước: hỏi lương tháng này (D67) → hỏi muốn tiết kiệm bao nhiêu (D70) → dồn về Tiết kiệm tự do → trả lời câu hỏi → xem phân bổ (sửa
 * được), AI giải thích, Áp dụng. Số do bộ tính của app tính; AI chỉ diễn giải.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  Loader2,
  PiggyBank,
  Plus,
  Sparkles,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type {
  ApplyPaydayInput,
  ApplyPaydayResult,
  PaydayAnswers,
  PaydayExplanation,
  PaydayPlanVM,
  PaydaySweepInput,
  PaydaySweepResult,
  PaydayVM,
} from "@/contracts/payday";
import { PAYDAY_MAX_SPECIAL } from "@/contracts/payday";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtRange } from "@/lib/ui/format";
import { cn } from "@/lib/utils";

export interface PaydayActions {
  paydaySweep: (i: PaydaySweepInput) => Promise<Result<PaydaySweepResult>>;
  planPayday: (i: PaydayAnswers) => Promise<Result<PaydayPlanVM>>;
  explainPaydayPlan: (i: PaydayAnswers) => Promise<Result<PaydayExplanation>>;
  applyPayday: (i: ApplyPaydayInput) => Promise<Result<ApplyPaydayResult>>;
}

type Step = "income" | "savings" | "sweep" | "questions" | "plan" | "done";
type Adjust = "tighten" | "loosen";
interface SpecialRow {
  name: string;
  amount: string;
  categoryId: string;
}

const STEPS: { id: Exclude<Step, "done">; label: string }[] = [
  { id: "income", label: "Lương tháng này" },
  { id: "savings", label: "Muốn tiết kiệm" },
  { id: "sweep", label: "Dồn về tiết kiệm" },
  { id: "questions", label: "Vài câu hỏi" },
  { id: "plan", label: "Chia tiền" },
];

const BUCKET_LABEL = { fixed: "Cố định", essential: "Thiết yếu", flexible: "Linh hoạt" } as const;

function Stepper({ step }: { step: Step }) {
  const idx = step === "done" ? STEPS.length : STEPS.findIndex((s) => s.id === step);
  return (
    <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Các bước">
      {STEPS.map((s, i) => (
        <li
          key={s.id}
          aria-current={i === idx ? "step" : undefined}
          className={cn(
            "flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium sm:text-sm",
            i === idx
              ? "border-primary bg-accent text-accent-foreground"
              : i < idx
                ? "border-border bg-card text-positive"
                : "border-border bg-card text-muted-foreground",
          )}
        >
          <span
            className={cn(
              "flex size-5 shrink-0 items-center justify-center rounded-full text-[0.6875rem] font-bold",
              i <= idx ? "bg-primary text-primary-foreground" : "bg-muted",
            )}
          >
            {i < idx ? "✓" : i + 1}
          </span>
          <span className="truncate">{s.label}</span>
        </li>
      ))}
    </ol>
  );
}

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "positive" | "negative" | "primary";
}) {
  return (
    <div className="rounded-xl bg-card/90 p-3 shadow-xs">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          "num text-xl font-bold",
          tone === "positive" && "text-positive",
          tone === "negative" && "text-negative",
          tone === "primary" && "text-primary",
        )}
      >
        {value}
      </p>
    </div>
  );
}

export function PaydayWizard({ vm, actions }: { vm: PaydayVM; actions: PaydayActions }) {
  const money = useMoney();
  const moneyEpoch = useMoneyEpoch();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [step, setStep] = useState<Step>("income");
  const [includeGoals, setIncludeGoals] = useState(true);
  // D41: chi lố kỳ trước (để âm tới kỳ lương) bù từ đâu.
  const [overMode, setOverMode] = useState<Record<string, "savings" | "next">>({});
  const [swept, setSwept] = useState<PaydaySweepResult | null>(null);

  // Câu hỏi
  const [income, setIncome] = useState(vm.prefill.income > 0 ? String(vm.prefill.income) : "");
  const [specials, setSpecials] = useState<SpecialRow[]>([]);
  // D70: bắt buộc trả lời mỗi tháng nên không điền sẵn, trừ khi kỳ này đã chia và đang làm lại.
  const [savingsAmount, setSavingsAmount] = useState(
    vm.appliedAt ? String(vm.prefill.savings) : "",
  );
  const [adjust, setAdjust] = useState<Record<string, Adjust>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Kết quả
  const [plan, setPlan] = useState<PaydayPlanVM | null>(null);
  const [answers, setAnswers] = useState<PaydayAnswers | null>(null);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [explain, setExplain] = useState<PaydayExplanation | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [applied, setApplied] = useState<ApplyPaydayResult | null>(null);

  const period = fmtRange(vm.target, vm.today);

  /** Bước 1 (D67): có số lương rồi mới hỏi tiếp. */
  const confirmIncome = () => {
    const inc = money.read(income);
    if (inc === null || inc <= 0) {
      setErrors({ income: "Nhập số lương thực nhận." });
      return;
    }
    setErrors({});
    setStep("savings");
  };

  const incomeValue = money.read(income) ?? 0;
  const savingsValue = savingsAmount.trim() === "" ? null : money.read(savingsAmount);
  const changeSavings = (v: string) => {
    setSavingsAmount(v);
    setErrors({});
  };
  const savingsError = () =>
    savingsValue === null || savingsValue < 0
      ? "Nhập số tiền muốn tiết kiệm (0 nếu tháng này không để dành)."
      : savingsValue > incomeValue
        ? "Số tiết kiệm đang lớn hơn lương tháng này."
        : null;
  const savingsSuggestions = [10, 20, 30].map((pct) => {
    const unit = vm.currency === "VND" ? 50_000 : 500;
    return { pct, amount: Math.round((incomeValue * pct) / 100 / unit) * unit };
  });

  /** Bước 2 (D70): số muốn tiết kiệm quyết định phần còn lại để chia ngân sách. */
  const confirmSavings = () => {
    const error = savingsError();
    setErrors(error ? { savings: error } : {});
    if (error) return;
    setStep(vm.sweep.doneAt || swept ? "questions" : "sweep");
  };

  const sweep = () =>
    startTransition(async () => {
      const r = await actions.paydaySweep({
        moneyEpoch,
        idempotencyKey: crypto.randomUUID(),
        targetPeriodStart: vm.target.start,
        includeGoals,
        overspent: (vm.sweep.previous?.overspent ?? []).map((o) => ({
          categoryId: o.categoryId,
          mode: overMode[o.categoryId] ?? "savings",
        })),
      });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      setSwept(r.data);
      toast.success(`Đã dồn. Tiết kiệm tự do: ${money.format(r.data.poolAfter)}.`);
      setStep("questions");
      router.refresh();
    });

  const buildAnswers = (): PaydayAnswers | null => {
    const e: Record<string, string> = {};
    const inc = money.read(income);
    if (inc === null || inc <= 0) e.income = "Nhập số lương thực nhận.";
    const items = specials
      .filter((s) => s.name.trim() || s.amount.trim())
      .map((s, i) => {
        const amt = money.read(s.amount);
        if (!s.name.trim()) e[`special.${i}`] = "Nhập tên khoản.";
        else if (amt === null || amt <= 0) e[`special.${i}`] = "Nhập số tiền lớn hơn 0.";
        return { name: s.name.trim(), amount: amt ?? 0, categoryId: s.categoryId || null };
      });
    const savingsProblem = savingsError();
    if (savingsProblem) e.savings = savingsProblem;
    setErrors(e);
    if (e.income) setStep("income");
    else if (e.savings) setStep("savings");
    if (Object.keys(e).length > 0) return null;
    return {
      targetPeriodStart: vm.target.start,
      income: inc!,
      specialItems: items,
      savings: { mode: "amount", amount: savingsValue ?? 0 },
      adjustments: Object.entries(adjust).map(([categoryId, direction]) => ({
        categoryId,
        direction,
      })),
    };
  };

  const compute = () => {
    const a = buildAnswers();
    if (!a) return;
    startTransition(async () => {
      const r = await actions.planPayday(a);
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      setPlan(r.data);
      setAnswers(a);
      setEdits({});
      setExplain(null);
      setStep("plan");
      setExplaining(true);
      void actions.explainPaydayPlan(a).then((x) => {
        setExplaining(false);
        if (x.ok) setExplain(x.data);
      });
    });
  };

  // Số hiện tại (sau khi sửa) của một dòng.
  const valueOf = (key: string, proposed: number) => {
    const raw = edits[key];
    if (raw === undefined) return proposed;
    return money.read(raw) ?? 0;
  };
  const totals = plan
    ? (() => {
        const limits =
          plan.categories.reduce((t, c) => t + valueOf(`c:${c.categoryId}`, c.proposed), 0) +
          valueOf("special", plan.uncategorizedSpecial);
        const goals = plan.goals.reduce((t, g) => t + valueOf(`g:${g.goalId}`, g.proposed), 0);
        return { limits, goals, free: plan.income - limits - goals - plan.debtTotal };
      })()
    : null;

  const apply = () => {
    if (!plan || !answers) return;
    const changed = (key: string, proposed: number) =>
      edits[key] !== undefined && valueOf(key, proposed) !== proposed;
    startTransition(async () => {
      const r = await actions.applyPayday({
        moneyEpoch,
        idempotencyKey: crypto.randomUUID(),
        answers,
        edits: {
          categories: plan.categories
            .filter((c) => changed(`c:${c.categoryId}`, c.proposed))
            .map((c) => ({ categoryId: c.categoryId, amount: valueOf(`c:${c.categoryId}`, 0) })),
          goals: plan.goals
            .filter((g) => changed(`g:${g.goalId}`, g.proposed))
            .map((g) => ({ goalId: g.goalId, amount: valueOf(`g:${g.goalId}`, 0) })),
          ...(changed("special", plan.uncategorizedSpecial)
            ? { uncategorizedSpecial: valueOf("special", 0) }
            : {}),
        },
      });
      if (!r.ok) {
        toast.error(r.error.message);
        return;
      }
      setApplied(r.data);
      setStep("done");
      router.refresh();
    });
  };

  const cycle = (id: string) =>
    setAdjust((cur) => {
      const next = { ...cur };
      if (!cur[id]) next[id] = "tighten";
      else if (cur[id] === "tighten") next[id] = "loosen";
      else delete next[id];
      return next;
    });

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-3 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Nhận lương</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Kỳ lương {period}
            {vm.target.isNext ? " (kỳ tới: lương về sớm)" : ""}.
            {vm.appliedAt ? " Kỳ này đã chia tiền một lần; làm lại sẽ ghi đè hạn mức." : ""}
          </p>
        </div>
        <Stepper step={step} />
      </section>

      {step === "income" ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            confirmIncome();
          }}
          className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pd-income" className="text-lg font-semibold">
              Tháng này bạn nhận bao nhiêu?
            </label>
            <div className="max-w-56">
              <MoneyInput
                id="pd-income"
                value={income}
                onValueChange={setIncome}
                aria-invalid={Boolean(errors.income)}
                aria-describedby="pd-income-hint"
              />
            </div>
            <p
              id="pd-income-hint"
              className={cn("text-xs", errors.income ? "text-negative" : "text-muted-foreground")}
            >
              {errors.income ??
                (vm.prefill.income <= 0
                  ? "Nhập số tiền thực về tài khoản."
                  : vm.prefill.incomeSource === "actual"
                    ? "Điền sẵn theo giao dịch lương đã ghi."
                    : vm.prefill.incomeSource === "planned"
                      ? "Điền sẵn theo lương dự kiến; sửa nếu số về tài khoản khác."
                      : "Số điền sẵn là gợi ý; sửa theo số tiền thực về tài khoản.")}
            </p>
            {vm.prefill.incomeSource !== "actual" ? (
              <p className="rounded-lg bg-warning-surface px-3 py-2 text-xs">
                Lương kỳ này chưa ghi vào tài khoản nào. Tiết kiệm tự do tính theo số dư tài khoản,
                nên hãy ghi khoản thu lương (Giao dịch → Thêm) để số dư và Tiết kiệm tự do khớp.
              </p>
            ) : null}
          </div>
          <Button type="submit" className="self-start" data-testid="payday-income-next">
            Tiếp tục
          </Button>
        </form>
      ) : null}

      {step === "savings" ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            confirmSavings();
          }}
          className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5"
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor="pd-savings" className="text-lg font-semibold">
              Tháng này muốn tiết kiệm bao nhiêu?
            </label>
            <div className="max-w-56">
              <MoneyInput
                id="pd-savings"
                value={savingsAmount}
                onValueChange={changeSavings}
                aria-invalid={Boolean(errors.savings)}
                aria-describedby="pd-savings-hint"
              />
            </div>
            <p
              id="pd-savings-hint"
              className={cn("text-xs", errors.savings ? "text-negative" : "text-muted-foreground")}
            >
              {errors.savings ??
                "Gồm cả tiền nạp quỹ mục tiêu. Nhập 0 nếu tháng này không để dành."}
            </p>
            <div className="flex flex-wrap gap-2">
              {savingsSuggestions.map((s) => (
                <Button
                  key={s.pct}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => changeSavings(String(s.amount))}
                >
                  {s.pct} %: {money.format(s.amount)}
                </Button>
              ))}
            </div>
          </div>
          <p className="num rounded-xl bg-muted/60 p-3 text-sm" aria-live="polite">
            Còn lại để chia ngân sách:{" "}
            <strong className="text-base font-bold text-primary" data-testid="payday-to-spend">
              {money.format(Math.max(0, incomeValue - (savingsValue ?? 0)))}
            </strong>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" data-testid="payday-savings-next">
              Tiếp tục
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep("income")}>
              Sửa số lương
            </Button>
          </div>
        </form>
      ) : null}

      {step === "sweep" ? (
        <section className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-5">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <PiggyBank aria-hidden="true" className="size-5 text-primary" />
            Dồn tiền còn lại về Tiết kiệm tự do
          </h2>

          {vm.sweep.previous ? (
            <div className="flex flex-col gap-2">
              <p className="text-sm font-medium">
                Phần dư hạn mức kỳ {fmtRange(vm.sweep.previous, vm.today)}
                {vm.sweep.previous.leftoverTotal > 0 ? (
                  <span className="num">: {money.format(vm.sweep.previous.leftoverTotal)}</span>
                ) : null}
              </p>
              {vm.sweep.previous.leftovers.length > 0 ? (
                <ul className="flex flex-wrap gap-2">
                  {vm.sweep.previous.leftovers.map((l) => (
                    <li key={l.categoryId} className="num rounded-full bg-muted px-3 py-1 text-xs">
                      {l.name} {money.format(l.amount)}
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="text-xs text-muted-foreground">
                {vm.sweep.previous.closed
                  ? "Kỳ trước đã chốt."
                  : vm.sweep.previous.canClose
                    ? "Phần dư này đã tính trong Tiết kiệm tự do; app sẽ chốt kỳ trước để các hũ danh mục về 0."
                    : "Kỳ trước chưa hết nên chưa chốt; phần dư sẽ tự vào Tiết kiệm tự do khi hết kỳ."}
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Chưa có kỳ ngân sách trước.</p>
          )}

          {vm.sweep.previous && vm.sweep.previous.overspent.length > 0 ? (
            <fieldset
              className="flex flex-col gap-2 border-t border-border pt-3"
              data-testid="payday-overspent"
            >
              <legend className="text-sm font-medium">Danh mục chi lố kỳ trước: bù từ đâu?</legend>
              <p className="text-xs text-muted-foreground">
                Trong kỳ, phần lố được để âm; hết kỳ thì nó trừ vào Tiết kiệm tự do. Chọn “Trừ vào
                tháng này” để tháng này nhịn đúng số đó (hạn mức danh mục giảm sau khi chia), Tiết
                kiệm tự do được trả lại.
              </p>
              {vm.sweep.previous.overspent.map((o) => {
                const mode = overMode[o.categoryId] ?? "savings";
                return (
                  <div
                    key={o.categoryId}
                    className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2"
                  >
                    <span className="min-w-32 flex-1 text-sm font-medium">
                      {o.name}{" "}
                      <span className="num text-negative">lố {money.format(o.amount)}</span>
                    </span>
                    {(
                      [
                        ["savings", "Từ Tiết kiệm tự do"],
                        ["next", "Trừ vào tháng này"],
                      ] as const
                    ).map(([m, label]) => (
                      <button
                        key={m}
                        type="button"
                        aria-pressed={mode === m}
                        onClick={() => setOverMode((cur) => ({ ...cur, [o.categoryId]: m }))}
                        className={cn(
                          "min-h-10 rounded-lg border px-3 text-sm",
                          mode === m
                            ? "border-primary bg-accent font-semibold"
                            : "border-input bg-card hover:bg-muted",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                );
              })}
            </fieldset>
          ) : null}

          <div className="flex flex-col gap-2 border-t border-border pt-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input
                type="checkbox"
                checked={includeGoals}
                onChange={(e) => setIncludeGoals(e.target.checked)}
                className="size-4 accent-[var(--primary)]"
                disabled={vm.sweep.goals.length === 0}
              />
              Dồn cả tiền đang giữ trong quỹ mục tiêu
              {vm.sweep.goalsTotal > 0 ? (
                <span className="num">({money.format(vm.sweep.goalsTotal)})</span>
              ) : null}
            </label>
            {vm.sweep.goals.length > 0 ? (
              <ul className="flex flex-wrap gap-2">
                {vm.sweep.goals.map((g) => (
                  <li key={g.goalId} className="num rounded-full bg-muted px-3 py-1 text-xs">
                    {g.name} {money.format(g.held)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">Không có quỹ nào đang giữ tiền.</p>
            )}
            <p className="text-xs text-muted-foreground">
              Bước sau app sẽ đề xuất nạp lại quỹ theo số cần mỗi kỳ.
            </p>
          </div>

          <div className="flex items-center gap-3 rounded-xl bg-muted/60 p-3">
            <span className="text-sm text-muted-foreground">Tiết kiệm tự do</span>
            <span className="num font-semibold">{money.format(vm.sweep.poolNow)}</span>
            <ArrowRight aria-label="thành" className="size-4" />
            <span className="num text-lg font-bold text-primary">
              {money.format(includeGoals ? vm.sweep.poolAfter : vm.sweep.poolNow)}
            </span>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={sweep} disabled={pending} data-testid="payday-sweep">
              {pending ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
              Dồn về Tiết kiệm tự do
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep("questions")}>
              Bỏ qua
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep("income")}>
              Sửa số lương
            </Button>
          </div>
        </section>
      ) : null}

      {step === "questions" ? (
        <section className="flex flex-col gap-5 rounded-2xl border border-border bg-card p-5">
          {swept || vm.sweep.doneAt ? (
            <p className="flex items-center gap-2 rounded-lg bg-positive-surface px-3 py-2 text-sm text-positive">
              <CheckCircle2 aria-hidden="true" className="size-4" />
              Đã dồn về Tiết kiệm tự do
              {swept ? <span className="num">: {money.format(swept.poolAfter)}</span> : null}.
            </p>
          ) : null}

          <p className="flex flex-wrap items-center gap-2 text-sm">
            Lương tháng này:
            <span className="num font-semibold">{money.format(money.read(income) ?? 0)}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Sửa số lương"
              onClick={() => setStep("income")}
            >
              Sửa
            </Button>
          </p>
          <p className="-mt-3 flex flex-wrap items-center gap-2 text-sm">
            Muốn tiết kiệm:
            <span className="num font-semibold">{money.format(savingsValue ?? 0)}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Sửa số muốn tiết kiệm"
              onClick={() => setStep("savings")}
            >
              Sửa
            </Button>
          </p>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold">1. Tháng này có khoản lớn nào không?</legend>
            <p className="-mt-1 text-xs text-muted-foreground">
              Sự kiện, du lịch, quà, mua đồ lớn… App để riêng hạn mức cho các khoản này.
            </p>
            {specials.map((s, i) => (
              <div key={i} className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={`Tên khoản ${i + 1}`}
                    placeholder="Ví dụ: Về quê Tết"
                    value={s.name}
                    maxLength={60}
                    onChange={(e) =>
                      setSpecials((rows) =>
                        rows.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)),
                      )
                    }
                    className="min-w-40 flex-1"
                  />
                  <div className="w-36">
                    <MoneyInput
                      aria-label={`Số tiền khoản ${i + 1}`}
                      value={s.amount}
                      onValueChange={(v) =>
                        setSpecials((rows) =>
                          rows.map((r, j) => (j === i ? { ...r, amount: v } : r)),
                        )
                      }
                    />
                  </div>
                  <select
                    aria-label={`Danh mục khoản ${i + 1}`}
                    value={s.categoryId}
                    onChange={(e) =>
                      setSpecials((rows) =>
                        rows.map((r, j) => (j === i ? { ...r, categoryId: e.target.value } : r)),
                      )
                    }
                    className="h-11 rounded-lg border border-input bg-card px-2 text-sm"
                  >
                    <option value="">Khoản riêng</option>
                    {vm.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Xóa khoản ${i + 1}`}
                    onClick={() => setSpecials((rows) => rows.filter((_, j) => j !== i))}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
                {errors[`special.${i}`] ? (
                  <p className="text-xs text-negative">{errors[`special.${i}`]}</p>
                ) : null}
              </div>
            ))}
            {specials.length < PAYDAY_MAX_SPECIAL ? (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                onClick={() =>
                  setSpecials((rows) => [...rows, { name: "", amount: "", categoryId: "" }])
                }
              >
                <Plus aria-hidden="true" className="size-4" />
                {specials.length === 0 ? "Có, thêm khoản" : "Thêm khoản"}
              </Button>
            ) : null}
          </fieldset>

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-semibold">2. Danh mục muốn siết hoặc nới?</legend>
            <p className="-mt-1 text-xs text-muted-foreground">
              Bấm để đổi: Giữ → Siết (−15 %) → Nới (+15 %). Số nhỏ là chi kỳ trước.
            </p>
            <div className="flex flex-wrap gap-2">
              {vm.categories.map((c) => {
                const a = adjust[c.id];
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => cycle(c.id)}
                    aria-label={`${c.name}: ${a === "tighten" ? "siết" : a === "loosen" ? "nới" : "giữ"}`}
                    className={cn(
                      "flex min-h-11 flex-col items-start rounded-lg border px-3 py-1 text-left text-sm",
                      a === "tighten"
                        ? "border-warning bg-warning-surface"
                        : a === "loosen"
                          ? "border-primary bg-accent"
                          : "border-input bg-card hover:bg-muted",
                    )}
                  >
                    <span className="font-medium">
                      {c.name}
                      {a ? (
                        <span
                          className={cn(
                            "ml-1 text-xs",
                            a === "tighten" ? "text-warning" : "text-primary",
                          )}
                        >
                          {a === "tighten" ? "↓ siết" : "↑ nới"}
                        </span>
                      ) : null}
                    </span>
                    <span className="num text-[0.6875rem] text-muted-foreground">
                      {money.format(c.last)}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={compute} disabled={pending} data-testid="payday-compute">
              {pending ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
              Tính phân bổ
            </Button>
            {!vm.sweep.doneAt && !swept ? (
              <Button type="button" variant="ghost" onClick={() => setStep("sweep")}>
                Quay lại bước dồn tiền
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}

      {step === "plan" && plan && totals ? (
        <section className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Lương" value={money.format(plan.income)} />
            <Tile label="Chi tiêu (hạn mức)" value={money.format(totals.limits)} />
            <Tile label="Nạp quỹ" value={money.format(totals.goals)} />
            <Tile
              label="→ Tiết kiệm tự do"
              value={money.format(totals.free)}
              tone={totals.free < 0 ? "negative" : "primary"}
            />
          </div>
          {plan.debtTotal > 0 ? (
            <p className="text-sm text-muted-foreground">
              Đã trừ trả nợ đến hạn: <span className="num">{money.format(plan.debtTotal)}</span>.
            </p>
          ) : null}
          <p
            className={cn(
              "rounded-lg px-3 py-2 text-sm",
              totals.goals + totals.free < plan.desiredSavings
                ? "bg-warning-surface font-medium text-warning"
                : "bg-positive-surface text-positive",
            )}
            data-testid="payday-savings-check"
          >
            Muốn tiết kiệm <span className="num">{money.format(plan.desiredSavings)}</span>, chia
            như dưới đây để dành được{" "}
            <span className="num font-semibold">
              {money.format(Math.max(0, totals.goals + totals.free))}
            </span>
            {totals.goals + totals.free < plan.desiredSavings
              ? ". Muốn đủ thì giảm bớt hạn mức bên dưới."
              : "."}
          </p>
          {totals.free < 0 ? (
            <p className="flex items-center gap-2 rounded-lg bg-warning-surface px-3 py-2 text-sm text-warning">
              <TriangleAlert aria-hidden="true" className="size-4" />
              Đang chia vượt lương <span className="num">{money.format(-totals.free)}</span>: phần
              vượt sẽ lấy từ Tiết kiệm tự do.
            </p>
          ) : null}

          <div className="rounded-2xl border border-primary/25 bg-accent/30 p-4" aria-live="polite">
            <p className="flex items-center gap-1.5 text-sm font-semibold">
              <Sparkles aria-hidden="true" className="size-4 text-primary" />
              Vì sao chia như vậy
            </p>
            {explaining ? (
              <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                AI đang xem phương án…
              </p>
            ) : explain ? (
              <div className="mt-2 flex flex-col gap-2 text-sm leading-relaxed">
                <p>{explain.summary}</p>
                <ul className="flex flex-col gap-1">
                  {explain.tips.map((t, i) => (
                    <li key={i} className="flex gap-2">
                      <span
                        aria-hidden="true"
                        className="mt-2 size-1.5 shrink-0 rounded-full bg-primary"
                      />
                      <span>{t}</span>
                    </li>
                  ))}
                </ul>
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Bot aria-hidden="true" className="size-3.5" />
                  {explain.source === "ai"
                    ? "AI giải thích; số do bộ tính của app."
                    : "Giải thích theo luật (AI chưa trả lời)."}
                </p>
              </div>
            ) : null}
            {plan.notes.length > 0 ? (
              <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground">
                {plan.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2 font-medium">Danh mục</th>
                  <th className="px-2 py-2 text-right font-medium">Kỳ trước</th>
                  <th className="px-4 py-2 text-right font-medium">Hạn mức kỳ này</th>
                </tr>
              </thead>
              <tbody>
                {plan.categories.map((c) => {
                  const key = `c:${c.categoryId}`;
                  return (
                    <tr key={c.categoryId} className="border-b border-border last:border-0">
                      <td className="px-4 py-2">
                        <span className="font-medium">{c.name}</span>
                        <span className="ml-1 text-xs text-muted-foreground">
                          {BUCKET_LABEL[c.bucket]}
                          {c.adjustment === "tighten"
                            ? " · siết"
                            : c.adjustment === "loosen"
                              ? " · nới"
                              : ""}
                          {c.special > 0 ? ` · gồm khoản lớn ${money.format(c.special)}` : ""}
                          {c.overspendDeduct > 0
                            ? ` · trừ chi lố tháng trước ${money.format(c.overspendDeduct)}`
                            : ""}
                          {c.advancedOut > 0
                            ? ` · tháng trước đã ứng ${money.format(c.advancedOut)}, còn dùng ${money.format(
                                valueOf(key, c.proposed) - c.advancedOut,
                              )}`
                            : ""}
                        </span>
                      </td>
                      <td className="num px-2 py-2 text-right text-muted-foreground">
                        {money.format(c.last)}
                      </td>
                      <td className="px-4 py-2">
                        <div className="ml-auto w-32">
                          <MoneyInput
                            aria-label={`Hạn mức ${c.name}`}
                            value={edits[key] ?? String(c.proposed)}
                            onValueChange={(v) => setEdits((e) => ({ ...e, [key]: v }))}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {plan.uncategorizedSpecial > 0 ? (
                  <tr className="border-b border-border">
                    <td className="px-4 py-2 font-medium">Khoản lớn tháng này</td>
                    <td className="px-2 py-2" />
                    <td className="px-4 py-2">
                      <div className="ml-auto w-32">
                        <MoneyInput
                          aria-label="Hạn mức khoản lớn tháng này"
                          value={edits.special ?? String(plan.uncategorizedSpecial)}
                          onValueChange={(v) => setEdits((e) => ({ ...e, special: v }))}
                        />
                      </div>
                    </td>
                  </tr>
                ) : null}
                {plan.goals.map((g) => {
                  const key = `g:${g.goalId}`;
                  return (
                    <tr key={g.goalId} className="border-b border-border bg-muted/30 last:border-0">
                      <td className="px-4 py-2">
                        <span className="font-medium">Quỹ: {g.name}</span>
                        <span className="ml-1 text-xs text-muted-foreground">
                          cần {money.format(g.neededPerPeriod)}/kỳ
                        </span>
                      </td>
                      <td className="px-2 py-2" />
                      <td className="px-4 py-2">
                        <div className="ml-auto w-32">
                          <MoneyInput
                            aria-label={`Nạp quỹ ${g.name}`}
                            value={edits[key] ?? String(g.proposed)}
                            onValueChange={(v) => setEdits((e) => ({ ...e, [key]: v }))}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={apply} disabled={pending} data-testid="payday-apply">
              {pending ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : null}
              Áp dụng
            </Button>
            <Button type="button" variant="ghost" onClick={() => setStep("questions")}>
              Sửa câu trả lời
            </Button>
          </div>
        </section>
      ) : null}

      {step === "done" && applied ? (
        <section className="flex flex-col items-start gap-3 rounded-2xl border border-positive/40 bg-card p-5">
          <p className="flex items-center gap-2 text-lg font-semibold text-positive">
            <CheckCircle2 aria-hidden="true" className="size-5" />
            Đã chia tiền cho kỳ {period}
          </p>
          <ul className="flex flex-col gap-1 text-sm">
            {applied.overspendDeducted > 0 ? (
              <li>
                Đã trừ chi lố tháng trước{" "}
                <span className="num font-semibold">{money.format(applied.overspendDeducted)}</span>{" "}
                vào hạn mức tháng này.
              </li>
            ) : null}
            <li>
              Đổi hạn mức <span className="num font-semibold">{applied.allocationsChanged}</span>{" "}
              danh mục.
            </li>
            {applied.goalsHeld > 0 ? (
              <li>
                Đã nạp quỹ{" "}
                <span className="num font-semibold">{money.format(applied.goalsHeld)}</span>.
              </li>
            ) : null}
            {applied.goalsPending > 0 ? (
              <li className="text-muted-foreground">
                Còn <span className="num">{money.format(applied.goalsPending)}</span> chưa nạp được
                vào quỹ; app nạp dần khi có tiền chưa phân bổ.
              </li>
            ) : null}
            <li>
              Tiết kiệm tự do hiện có:{" "}
              <span className="num font-semibold text-primary">
                {money.format(applied.poolAfter)}
              </span>
              .
            </li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/ngan-sach"
              className="inline-flex min-h-11 items-center rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground"
            >
              Xem ngân sách
            </Link>
            <Link
              href="/tiet-kiem"
              className="inline-flex min-h-11 items-center rounded-lg border border-border px-4 text-sm font-medium hover:bg-muted"
            >
              Xem tiết kiệm
            </Link>
          </div>
        </section>
      ) : null}
    </div>
  );
}
