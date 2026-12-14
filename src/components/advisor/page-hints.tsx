"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { ArrowRight, Loader2, Sparkles } from "lucide-react";
import type { AdvisorHintVM, AllocationPlanVM, GoalWhatIfVM } from "@/contracts/advisor";
import { formatDateVi, tokyoDateOf } from "@/domain/dates";
import { useAssistant } from "@/components/assistant/assistant-panel";
import { MoneyInput } from "@/components/forms/money-input";
import { useMoney } from "@/components/providers/currency-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { AdvisorActions } from "./types";

/** Khung thẻ gợi ý AI theo trang (D26): nền accent nhạt, icon AI, nút hỏi trợ lý. */
function HintCard({
  title,
  question,
  children,
  footer,
  testId,
}: {
  title: string;
  /** Câu gửi sang trợ lý khi bấm "Hỏi trợ lý". */
  question: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  testId: string;
}) {
  const { openAssistant } = useAssistant();
  const id = useId();
  return (
    <section
      aria-labelledby={`${id}-h`}
      className="flex flex-col gap-3 rounded-xl border border-primary/25 bg-accent/30 p-4 lg:p-5"
      data-testid={testId}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles aria-hidden="true" className="size-4 text-primary" />
        <h2 id={`${id}-h`} className="flex-1 text-sm font-semibold">
          {title}
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-primary"
          onClick={() => openAssistant({ text: question })}
        >
          Hỏi trợ lý
        </Button>
      </div>
      {children}
      {footer ? <div className="flex flex-wrap gap-x-4">{footer}</div> : null}
    </section>
  );
}

function PlanLink({ children }: { children: React.ReactNode }) {
  return (
    <Link
      href="/#phan-bo"
      className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
    >
      {children}
      <ArrowRight aria-hidden="true" className="size-4" />
    </Link>
  );
}

/** D25b #4: "Đã áp dụng ngày dd/MM · Xem" khi phương án của kỳ đã được áp dụng. */
function AppliedNote({ applied }: { applied: AdvisorHintVM["applied"] }) {
  if (!applied) return null;
  return (
    <p className="text-sm" data-testid="hint-applied">
      <span className="font-medium text-positive">
        Đã áp dụng ngày {formatDateVi(tokyoDateOf(applied.appliedAt))}
      </span>{" "}
      ·{" "}
      <Link
        href="/#phan-bo"
        className="font-medium text-primary underline-offset-4 hover:underline"
      >
        Xem
      </Link>
    </p>
  );
}

/**
 * Ngân sách: hạn mức đề xuất (phương án mặc định, tính từ số hiện tại), các danh mục đổi nhiều nhất.
 * Đã áp dụng ⇒ chỉ hiện trạng thái và các thay đổi mới phát sinh sau đó (nếu có).
 */
export function BudgetAdviceHint({
  plan,
  applied = null,
}: {
  plan: AllocationPlanVM;
  applied?: AdvisorHintVM["applied"];
}) {
  const money = useMoney();
  const changed = plan.categories
    .filter((l) => !l.unchanged && (l.currentLimit === null || l.proposed !== l.currentLimit))
    .sort((a, b) => Math.abs(b.deltaVsCurrent) - Math.abs(a.deltaVsCurrent))
    .slice(0, 4);
  const total = plan.categories.reduce((s, l) => s + l.proposed, 0);
  // D25a: dòng không đổi nhưng có lý do (giữ hạn mức khi ít dữ liệu…), gộp theo lý do.
  const shownIds = new Set(changed.map((l) => l.id));
  const held = new Map<string, string[]>();
  for (const l of plan.categories) {
    if (!l.reason || shownIds.has(l.id)) continue;
    held.set(l.reason, [...(held.get(l.reason) ?? []), l.category.name]);
  }
  return (
    <HintCard
      title={`Hạn mức đề xuất kỳ ${plan.targetPeriod.label} · ${plan.label}`}
      question="Kỳ tới nên đặt hạn mức từng danh mục thế nào?"
      testId="hint-budget"
      footer={applied ? undefined : <PlanLink>Xem phương án và áp dụng</PlanLink>}
    >
      <AppliedNote applied={applied} />
      <p className="num text-sm text-muted-foreground">
        Tổng hạn mức {money.format(total)} trên thu nhập {money.format(plan.income.amount)}, tiết
        kiệm {money.format(plan.achievedSavings)}.
      </p>
      {changed.length === 0 ? (
        <p className="text-sm">Hạn mức hiện tại đã khớp đề xuất.</p>
      ) : applied ? (
        <p className="text-sm text-muted-foreground">
          Có {changed.length} thay đổi mới từ sau khi áp dụng. <PlanLink>Xem phương án</PlanLink>
        </p>
      ) : (
        <ul className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {changed.map((l) => (
            <li key={l.id} className="num flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                {l.category.name}
                {l.reason ? (
                  <span className="block type-caption text-pretty text-muted-foreground">
                    {l.reason}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0">
                <span className="text-muted-foreground">
                  {l.currentLimit === null ? "Chưa đặt" : money.format(l.currentLimit)} →{" "}
                </span>
                <span className="font-semibold">{money.format(l.proposed)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {held.size > 0 ? (
        <ul className="flex flex-col gap-0.5 type-caption text-pretty text-muted-foreground">
          {[...held].map(([reason, names]) => (
            <li key={reason}>
              <span className="font-medium text-foreground">{names.join(", ")}</span>: {reason}
            </li>
          ))}
        </ul>
      ) : null}
    </HintCard>
  );
}

/**
 * Quỹ mục tiêu: cần nạp mỗi kỳ để kịp hạn, theo phương án tính từ số quỹ đang giữ hiện tại
 * (D25b #4). Đã áp dụng ⇒ hiện số đã nạp kỳ này và phần chờ "nạp khi có tiền".
 */
export function GoalsAdviceHint({
  plan,
  applied = null,
}: {
  plan: AllocationPlanVM;
  applied?: AdvisorHintVM["applied"];
}) {
  const money = useMoney();
  if (plan.goals.length === 0) return null;
  const steps = new Map((plan.applyPreview?.goals ?? []).map((g) => [g.goalId, g]));
  return (
    <HintCard
      title="Cần nạp mỗi kỳ để kịp hạn"
      question="Mỗi kỳ cần nạp bao nhiêu để kịp hạn các quỹ?"
      testId="hint-goals"
      footer={applied ? undefined : <PlanLink>Xem phương án phân bổ</PlanLink>}
    >
      <AppliedNote applied={applied} />
      <ul className="flex flex-col gap-1.5 text-sm">
        {plan.goals.map((g) => {
          const step = steps.get(g.goal.id);
          return (
            <li key={g.id} className="flex flex-wrap items-baseline gap-x-3">
              <span className="font-medium">{g.goal.name}</span>
              <span className="num type-caption text-muted-foreground">
                Còn thiếu {money.format(g.remaining)}
                {g.periodsLeft !== null ? ` · ${g.periodsLeft} kỳ đến hạn` : " · không đặt hạn"}
              </span>
              <span className="num ml-auto">
                Cần <span className="font-semibold">{money.format(g.neededPerPeriod)}</span>/kỳ ·{" "}
                {applied && step ? "đã nạp kỳ này " : "đề xuất nạp "}
                <span className={cn("font-semibold", g.onTrack ? "text-positive" : "text-warning")}>
                  {money.format(applied && step ? step.alreadyHeld : g.proposed)}
                </span>
                {step && step.alreadyHeld < step.target ? (
                  <span className="block type-caption text-muted-foreground">
                    Chờ nạp khi có tiền {money.format(step.target - step.alreadyHeld)}
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </HintCard>
  );
}

/**
 * Tiết kiệm: số tiết kiệm của phương án + "Muốn có T sau H kỳ thì mỗi kỳ cần bao nhiêu" (tính ở
 * server, D25 `goalWhatIf`).
 */
export function SavingsAdviceHint({
  plan,
  planAction,
}: {
  plan: AllocationPlanVM | null;
  planAction: AdvisorActions["plan"];
}) {
  const money = useMoney();
  const id = useId();
  const [target, setTarget] = useState("");
  const [periods, setPeriods] = useState("12");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<GoalWhatIfVM | null>(null);
  const [error, setError] = useState<string | null>(null);
  const amount = money.read(target);
  const n = Number(periods);
  const validPeriods = Number.isInteger(n) && n >= 1 && n <= 120;

  async function submit() {
    if (amount === null || amount <= 0 || !validPeriods) return;
    setPending(true);
    setError(null);
    try {
      const res = await planAction({
        variant: "balanced",
        goalWhatIf: { targetAmount: amount, periods: n },
      });
      if (res.ok) setResult(res.data.goalWhatIf);
      else setError(res.error.message);
    } catch {
      setError("Mất kết nối tới server. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  }

  return (
    <HintCard
      title="Muốn có một khoản sau vài kỳ?"
      question={`Muốn có ${money.format(money.currency === "VND" ? 100_000_000 : 1_000_000)} sau 12 tháng thì mỗi tháng cần bao nhiêu?`}
      testId="hint-savings"
      footer={plan ? <PlanLink>Xem phương án phân bổ</PlanLink> : undefined}
    >
      {plan ? (
        <p className="num text-sm text-muted-foreground">
          Phương án {plan.label} kỳ {plan.targetPeriod.label} để dành{" "}
          <span className="font-semibold text-foreground">
            {money.format(plan.achievedSavings)}
          </span>
          ; tối đa khả thi {money.format(plan.maxFeasibleSavings)} mỗi kỳ.
        </p>
      ) : null}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex min-w-40 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-t`} className="text-sm font-medium">
            Muốn có ({money.code})
          </label>
          <MoneyInput
            id={`${id}-t`}
            value={target}
            onValueChange={setTarget}
            placeholder={money.placeholder}
          />
        </div>
        <div className="flex w-28 flex-col gap-1.5">
          <label htmlFor={`${id}-n`} className="text-sm font-medium">
            Sau (kỳ)
          </label>
          <Input
            id={`${id}-n`}
            inputMode="numeric"
            value={periods}
            onChange={(e) => setPeriods(e.target.value.replace(/\D/g, "").slice(0, 3))}
            aria-invalid={!validPeriods || undefined}
          />
        </div>
        <Button
          type="submit"
          variant="outline"
          disabled={pending || amount === null || amount <= 0 || !validPeriods}
        >
          {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          Tính
        </Button>
      </form>
      <div aria-live="polite" className="text-sm">
        {error ? <p className="text-negative">{error}</p> : null}
        {result ? (
          <p className="num" data-testid="what-if-result">
            Cần <span className="font-semibold">{money.format(result.perPeriod)}</span> mỗi kỳ trong{" "}
            {result.periods} kỳ
            {result.alreadyHeld > 0 ? ` (đã có ${money.format(result.alreadyHeld)})` : ""}.{" "}
            {result.feasible ? (
              <span className="text-positive">Nằm trong mức tiết kiệm khả thi.</span>
            ) : (
              <span className="text-warning">
                Vượt mức khả thi {money.format(result.maxFeasibleSavings)}/kỳ.
              </span>
            )}{" "}
            <Link href={result.calculatorHref} className="font-medium text-primary underline">
              Tính lãi nếu gửi tiết kiệm
            </Link>
          </p>
        ) : null}
      </div>
    </HintCard>
  );
}
