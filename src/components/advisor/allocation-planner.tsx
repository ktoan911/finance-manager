"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { CircleCheck, Loader2 } from "lucide-react";
import {
  ADVISOR_DEFAULT_VARIANT,
  ADVISOR_VARIANT_LABELS,
  ADVISOR_VARIANTS,
  type AdvisorVariant,
  type AllocationPlanVM,
  type ApplyAllocationPlanResult,
  type MonthlyReviewVM,
  type PlanAllocationInput,
} from "@/contracts/advisor";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";
import {
  BUCKET_COLORS,
  BUCKET_LABELS,
  bucketSegments,
  pct,
  planChanges,
  ratioRows,
  savingsBreakdown,
} from "@/lib/advisor/plan-ui";
import { fmtDate } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import type { AdvisorActions } from "./types";

const VARIANT_HINTS: Record<AdvisorVariant, string> = {
  rule_50_30_20: "50 % nhu cầu · 30 % sở thích · 20 % tiết kiệm, giữ phần tiết kiệm trước.",
  balanced: "Giữ nhịp chi gần trung vị, cắt nhẹ phần linh hoạt.",
  aggressive: "Cắt mạnh phần linh hoạt, thiết yếu giữ ≥ 95 % trung vị.",
  target: "Nhập số muốn tiết kiệm mỗi kỳ hoặc chọn quỹ ưu tiên.",
};

/**
 * Phân bổ đề xuất (D26 §6): chọn biến thể, xem xô + hạn mức từng danh mục + nạp từng quỹ, "Áp
 * dụng" mở hộp xác nhận liệt kê thay đổi. Mọi số đến từ phương án server (D25); thẻ chỉ hiển thị.
 */
export function AllocationPlanner({
  review,
  actions,
  onApplied,
}: {
  review: MonthlyReviewVM;
  actions: Pick<AdvisorActions, "plan" | "apply">;
  onApplied?: (result: ApplyAllocationPlanResult) => void;
}) {
  const money = useMoney();
  const groupName = useId();
  // D25b: mặc định 50/30/20 (đánh giá cũ chưa có thì biến thể đầu tiên của đánh giá).
  const [variant, setVariant] = useState<AdvisorVariant>(
    review.appliedVariant && review.appliedVariant !== "target"
      ? review.appliedVariant
      : review.plans.some((p) => p.variant === ADVISOR_DEFAULT_VARIANT)
        ? ADVISOR_DEFAULT_VARIANT
        : (review.plans[0]?.variant ?? ADVISOR_DEFAULT_VARIANT),
  );
  /** Phương án tính lại (Theo mục tiêu, hoặc sau CONFLICT) đè lên phương án trong đánh giá. */
  const [fresh, setFresh] = useState<Partial<Record<AdvisorVariant, AllocationPlanVM>>>({});
  /** Tham số đã dùng để lập `fresh[v]`: áp dụng phải gửi đúng tham số này (khớp planHash). */
  const [requests, setRequests] = useState<Partial<Record<AdvisorVariant, PlanAllocationInput>>>(
    {},
  );
  const [desiredRaw, setDesiredRaw] = useState("");
  const [priority, setPriority] = useState<string[]>([]);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const plan = fresh[variant] ?? review.plans.find((p) => p.variant === variant) ?? null;
  const goals = review.plans[0]?.goals ?? [];
  const desired = money.read(desiredRaw);

  function request(v: AdvisorVariant): PlanAllocationInput {
    const targetPeriodStart = (plan ?? review.plans[0])?.targetPeriod.start;
    return v === "target"
      ? {
          variant: v,
          targetPeriodStart,
          ...(desired !== null ? { desiredSavings: desired } : {}),
          priorityGoalIds: priority,
        }
      : { variant: v, targetPeriodStart };
  }

  /** `reuse`: lập lại đúng tham số lần trước (sau CONFLICT), không lấy giá trị đang sửa trên form. */
  async function replan(v: AdvisorVariant, reuse = false): Promise<AllocationPlanVM | null> {
    setPlanning(true);
    setPlanError(null);
    const req = (reuse ? requests[v] : undefined) ?? request(v);
    try {
      const res = await actions.plan(req);
      if (!res.ok) {
        setPlanError(res.error.message);
        return null;
      }
      setFresh((f) => ({ ...f, [v]: res.data.plan }));
      setRequests((r) => ({ ...r, [v]: req }));
      return res.data.plan;
    } catch {
      setPlanError("Mất kết nối tới server. Thử lại nhé.");
      return null;
    } finally {
      setPlanning(false);
    }
  }

  // D25b: phương án trong đánh giá đã lưu là ảnh chụp lúc tạo. Khi mở, lập lại biến thể đang chọn
  // để có số hiện tại (khoản đặc biệt của kế hoạch tháng, tiền thừa kỳ trước, xem trước áp dụng).
  const refreshed = useRef(false);
  useEffect(() => {
    if (refreshed.current || variant === "target") return;
    refreshed.current = true;
    void replan(variant);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ chạy một lần khi mở
  }, []);

  return (
    <section aria-labelledby={`${groupName}-h`} className="flex flex-col gap-4" id="phan-bo">
      <div className="flex flex-col gap-1">
        <h3 id={`${groupName}-h`} className="type-block font-[650]">
          Phân bổ đề xuất
          {plan ? (
            <span className="font-normal text-muted-foreground">
              {" "}
              · kỳ {plan.targetPeriod.label}
            </span>
          ) : null}
        </h3>
        <p className="text-sm text-muted-foreground">
          Chia toàn bộ thu nhập kỳ tới: cố định → thiết yếu → linh hoạt → tiết kiệm → quỹ.
        </p>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="sr-only">Chọn phương án</legend>
        <div
          className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 sm:grid-cols-4"
          data-testid="plan-variants"
        >
          {ADVISOR_VARIANTS.map((v) => (
            <label key={v} className="relative flex">
              <input
                type="radio"
                name={groupName}
                value={v}
                checked={variant === v}
                onChange={() => {
                  setVariant(v);
                  setPlanError(null);
                  // Đánh giá cũ thiếu biến thể này (ví dụ 50/30/20): lập tại chỗ.
                  if (v !== "target" && !fresh[v] && !review.plans.some((p) => p.variant === v))
                    void replan(v);
                }}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "flex min-h-11 w-full cursor-pointer items-center justify-center rounded-md px-2 text-center text-sm font-medium text-muted-foreground transition-colors",
                  "peer-checked:bg-card peer-checked:font-semibold peer-checked:text-foreground peer-checked:shadow-xs",
                  "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring",
                )}
              >
                {ADVISOR_VARIANT_LABELS[v]}
              </span>
            </label>
          ))}
        </div>
        <p className="type-caption text-muted-foreground">{VARIANT_HINTS[variant]}</p>
      </fieldset>

      {variant === "target" ? (
        <TargetForm
          desiredRaw={desiredRaw}
          onDesired={setDesiredRaw}
          goals={goals.map((g) => ({ id: g.goal.id, name: g.goal.name }))}
          priority={priority}
          onPriority={setPriority}
          pending={planning}
          canSubmit={desired !== null || priority.length > 0}
          onSubmit={() => void replan("target")}
        />
      ) : null}

      {planError ? (
        <Notice tone="negative" role="alert" title="Chưa lập được phương án">
          {planError}
        </Notice>
      ) : null}

      {plan ? (
        <PlanView plan={plan} hideDataNote={review.assessment.dataStatus === "insufficient_data"} />
      ) : variant === "target" ? (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          Nhập số muốn tiết kiệm mỗi kỳ hoặc chọn quỹ ưu tiên rồi bấm “Lập phương án”.
        </p>
      ) : planning ? (
        <p className="text-sm text-muted-foreground" role="status">
          Đang lập phương án…
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">Chưa có phương án cho biến thể này.</p>
      )}

      {plan ? (
        <ApplyPlan
          key={`${plan.variant}-${plan.planHash}`}
          plan={plan}
          reviewPeriodStart={review.period.start}
          request={requests[plan.variant] ?? request(plan.variant)}
          apply={actions.apply}
          planAction={actions.plan}
          replan={() => replan(plan.variant, true)}
          applied={review.status === "applied" && review.appliedVariant === plan.variant}
          onApplied={onApplied}
        />
      ) : null}
    </section>
  );
}

function TargetForm({
  desiredRaw,
  onDesired,
  goals,
  priority,
  onPriority,
  pending,
  canSubmit,
  onSubmit,
}: {
  desiredRaw: string;
  onDesired: (v: string) => void;
  goals: { id: string; name: string }[];
  priority: string[];
  onPriority: (ids: string[]) => void;
  pending: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
}) {
  const money = useMoney();
  const id = useId();
  const error = desiredRaw.trim() ? money.error(desiredRaw, { allowZero: true }) : undefined;
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit && !error) onSubmit();
      }}
      data-testid="target-form"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-amt`} className="text-sm font-medium">
          Muốn tiết kiệm mỗi kỳ ({money.code})
        </label>
        <MoneyInput
          id={`${id}-amt`}
          value={desiredRaw}
          onValueChange={onDesired}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-err` : `${id}-hint`}
          placeholder={money.placeholder}
        />
        {error ? (
          <p id={`${id}-err`} className="text-sm text-negative">
            {error}
          </p>
        ) : (
          <p id={`${id}-hint`} className="type-caption text-muted-foreground">
            Gồm cả tiền nạp quỹ. Bỏ trống nếu chỉ muốn ưu tiên quỹ.
          </p>
        )}
      </div>
      {goals.length > 0 ? (
        <fieldset className="flex flex-col gap-1">
          <legend className="text-sm font-medium">Quỹ ưu tiên</legend>
          {goals.map((g) => (
            <label key={g.id} className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={priority.includes(g.id)}
                onChange={(e) =>
                  onPriority(
                    e.target.checked ? [...priority, g.id] : priority.filter((x) => x !== g.id),
                  )
                }
              />
              {g.name}
            </label>
          ))}
        </fieldset>
      ) : null}
      <div>
        <Button type="submit" variant="outline" disabled={pending || !canSubmit || !!error}>
          {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
          {pending ? "Đang lập…" : "Lập phương án"}
        </Button>
      </div>
    </form>
  );
}

/** Thanh phân bổ trên nền thu nhập + chú giải có số (màu không phải kênh duy nhất). */
function BucketBar({ plan }: { plan: AllocationPlanVM }) {
  const money = useMoney();
  const segs = bucketSegments(plan);
  if (segs.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted" aria-hidden="true">
        {segs.map((s) => (
          <span
            key={s.key}
            className="h-full border-r-2 border-card last:border-r-0"
            style={{
              width: `${s.pct}%`,
              background: s.key === "leftover" ? "transparent" : BUCKET_COLORS[s.key],
            }}
          />
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3" aria-label="Phân bổ theo xô">
        {segs.map((s) => (
          <li key={s.key} className="flex items-center gap-1.5 type-caption">
            <span
              aria-hidden="true"
              className={cn(
                "size-2.5 shrink-0 rounded-full",
                s.key === "leftover" && "border border-input",
              )}
              style={{ background: s.key === "leftover" ? "transparent" : BUCKET_COLORS[s.key] }}
            />
            <span className="text-muted-foreground">{s.label}</span>
            <span className="num ml-auto font-semibold">{money.format(s.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Delta({ value }: { value: number }) {
  const money = useMoney();
  if (value === 0) return <span className="text-muted-foreground">Giữ nguyên</span>;
  return (
    <span className={value < 0 ? "text-positive" : "text-foreground"}>
      {money.format(value, { sign: "always" })}
    </span>
  );
}

/**
 * UX #6: lý do (D25a) giống nhau ở ≥ 2 dòng cùng nhóm thì ghi một lần dưới tên nhóm thay vì lặp
 * dưới từng danh mục.
 */
export function sharedReason(lines: readonly { reason?: string | null }[]): string | null {
  const counts = new Map<string, number>();
  for (const l of lines) if (l.reason) counts.set(l.reason, (counts.get(l.reason) ?? 0) + 1);
  let best: string | null = null;
  for (const [reason, n] of counts) if (n >= 2 && (!best || n > counts.get(best)!)) best = reason;
  return best;
}

/**
 * UX #12: một dòng tổng "Để dành kỳ tới" và các phần cộng lại, thay cho ba ô "Tiết kiệm được /
 * Phần dư / Mục tiêu" cùng dòng "Tiết kiệm (để lại Chưa phân bổ)".
 */
function SavingsSummary({ plan }: { plan: AllocationPlanVM }) {
  const money = useMoney();
  const b = savingsBreakdown(plan);
  const parts = [
    b.goals > 0 ? `nạp quỹ ${money.format(b.goals)}` : null,
    b.savings > 0 ? `tiết kiệm ${money.format(b.savings)}` : null,
    b.unassigned > 0 ? `chưa giao ${money.format(b.unassigned)}` : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-1 rounded-lg bg-muted/60 p-3" data-testid="plan-saving-total">
      <p className="num type-caption text-muted-foreground">
        Thu nhập dự kiến {money.format(plan.income.amount)} · {plan.income.label}
      </p>
      <p className="num font-semibold">
        Để dành kỳ tới <span className="text-lg text-positive">{money.format(b.total)}</span>
      </p>
      {parts.length > 1 ? (
        <p className="num type-caption text-muted-foreground">= {parts.join(" + ")}</p>
      ) : null}
      {b.savings + b.unassigned > 0 ? (
        <p className="type-caption text-pretty text-muted-foreground">
          Tiết kiệm và phần chưa giao nằm lại trong Chưa phân bổ của kỳ, không ghi thành giao dịch
          {plan.emergency.proposed > 0
            ? `; trong đó ${money.format(plan.emergency.proposed)} cho quỹ dự phòng ${plan.emergency.months} tháng (còn thiếu ${money.format(plan.emergency.shortfall)})`
            : ""}
          .
        </p>
      ) : null}
      {plan.carryoverSavings && plan.carryoverSavings > 0 ? (
        <p className="num text-sm" data-testid="plan-carryover">
          Cộng tiền thừa kỳ trước{" "}
          <span className="font-semibold text-positive">{money.format(plan.carryoverSavings)}</span>
          {plan.carryoverProjected ? (
            <span className="ml-1.5 rounded-full border border-border px-1.5 type-caption text-muted-foreground">
              Dự kiến
            </span>
          ) : null}
          <span className="block type-caption text-muted-foreground">
            Chuyển thẳng sang tiết kiệm, ngoài phần 20 %, không thành hạn mức tiêu
            {plan.carryoverProjected ? "; số chính xác khi kỳ trước chốt" : ""}.
          </span>
        </p>
      ) : null}
      <p className="type-caption text-pretty text-muted-foreground">
        Ngân sách chưa tiêu đến cuối kỳ được tính là tiết kiệm của kỳ sau, không thành tiền tiêu
        thêm.
      </p>
    </div>
  );
}

/**
 * D25b §2: tỷ lệ nhu cầu · sở thích · tiết kiệm của phương án so với mục tiêu 50/30/20. Thanh
 * ngang có vạch mục tiêu; chữ và số luôn đi kèm (không chỉ dựa vào màu).
 */
function RatioBars({ plan }: { plan: AllocationPlanVM }) {
  const rows = ratioRows(plan);
  if (rows.length === 0) return null;
  const needs = rows[0]!;
  return (
    <div className="flex flex-col gap-2" data-testid="plan-ratios">
      <p className="text-sm font-semibold">Tỷ lệ trên thu nhập · mục tiêu 50/30/20</p>
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.key} className="flex flex-col gap-1">
            <span className="num flex justify-between gap-3 text-sm">
              <span>{r.label}</span>
              <span>
                <span className={cn("font-semibold", r.off && "text-warning")}>
                  {pct(r.actual)}
                </span>
                <span className="text-muted-foreground"> / mục tiêu {pct(r.target)}</span>
              </span>
            </span>
            <span aria-hidden="true" className="relative h-2 overflow-hidden rounded-full bg-muted">
              <span
                className="absolute inset-y-0 left-0 rounded-full"
                style={{
                  width: `${Math.min(100, r.actual)}%`,
                  background:
                    r.key === "needs"
                      ? BUCKET_COLORS.essential
                      : r.key === "wants"
                        ? BUCKET_COLORS.flexible
                        : BUCKET_COLORS.savings,
                }}
              />
              <span
                className="absolute inset-y-0 w-0.5 bg-foreground"
                style={{ left: `${r.target}%` }}
              />
            </span>
          </li>
        ))}
      </ul>
      {needs.actual > needs.target + 0.5 && !plan.notes.some((n) => n.includes("Nhu cầu")) ? (
        <p className="num type-caption text-pretty text-muted-foreground">
          Nhu cầu đang chiếm {pct(needs.actual)} thu nhập (vượt 50 %); phần vượt lấy từ sở thích để
          giữ đủ phần tiết kiệm.
        </p>
      ) : null}
    </div>
  );
}

/**
 * D25b: khoản trả nợ đến hạn trong kỳ đích (module Vay & nợ). Với 50/30/20 được tính trước trong
 * xô 20 %; quá hạn có nhãn. Chỉ hiển thị: trả nợ là giao dịch thật, áp dụng phương án không ghi.
 */
function DebtRepayments({ plan }: { plan: AllocationPlanVM }) {
  const money = useMoney();
  const items = plan.debtRepayments ?? [];
  if (items.length === 0) return null;
  const isRule = plan.variant === "rule_50_30_20";
  return (
    <div className="flex flex-col gap-1.5" data-testid="plan-debts">
      <p className="num flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="font-semibold">Trả nợ đến hạn kỳ này</span>
        <span>
          <span className="font-semibold">{money.format(plan.debtTotal ?? 0)}</span>
          {plan.ratios?.debtPct ? (
            <span className="text-muted-foreground"> · {pct(plan.ratios.debtPct)} thu nhập</span>
          ) : null}
        </span>
      </p>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border text-sm">
        {items.map((d) => (
          <li key={d.id} className="flex flex-col gap-0.5 px-3 py-2">
            <span className="num flex justify-between gap-3">
              <span className="min-w-0 font-medium break-words">{d.label}</span>
              <span className="shrink-0 font-semibold">{money.format(d.amount)}</span>
            </span>
            <span className="num flex flex-wrap items-center gap-x-1.5 type-caption text-muted-foreground">
              {d.counterpartyName} · hạn {fmtDate(d.date, plan.targetPeriod.start)}
              {d.overdue ? (
                <span className="rounded-full border border-warning/40 bg-warning-surface px-1.5 font-medium text-warning">
                  Quá hạn
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="type-caption text-pretty text-muted-foreground">
        {isRule
          ? "Tính trước trong phần 20 % tiết kiệm/trả nợ; vượt 20 % thì lấy tiếp từ sở thích, không lấy từ nhu cầu."
          : "Đã trừ khỏi thu nhập trước khi chia hạn mức."}{" "}
        Trả nợ ghi ở trang Vay & nợ.
      </p>
    </div>
  );
}

/** D25b §3: khoản đặc biệt của kỳ và nguồn lấy (sở thích trước, rồi tiết kiệm; không lấy nhu cầu). */
function SpecialItems({ plan }: { plan: AllocationPlanVM }) {
  const money = useMoney();
  const items = plan.specialItems ?? [];
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5" data-testid="plan-special">
      <p className="text-sm font-semibold">Khoản đặc biệt kỳ này</p>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border text-sm">
        {items.map((it) => (
          <li key={it.id} className="flex flex-col gap-0.5 px-3 py-2">
            <span className="num flex justify-between gap-3">
              <span className="font-medium">{it.name}</span>
              <span className="font-semibold">{money.format(it.amount)}</span>
            </span>
            <span className="num type-caption text-muted-foreground">
              {it.category?.name ?? "Khoản đặc biệt tháng này"} · lấy từ sở thích{" "}
              {money.format(it.fromWants)}
              {it.fromSavings > 0 ? (
                <span className="font-semibold text-warning">
                  {" "}
                  + tiết kiệm {money.format(it.fromSavings)}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PlanView({
  plan,
  hideDataNote = false,
}: {
  plan: AllocationPlanVM;
  /** Đánh giá phía trên đã báo "Chưa đủ dữ liệu" thì không nhắc lại. */
  hideDataNote?: boolean;
}) {
  const money = useMoney();
  const byBucket = (["fixed", "essential", "flexible"] as const)
    .map((b) => {
      const lines = plan.categories.filter((l) => l.bucket === b);
      return { bucket: b, lines, sharedReason: sharedReason(lines) };
    })
    .filter((g) => g.lines.length > 0);
  return (
    <div className="flex flex-col gap-4" data-testid="plan-view">
      <SavingsSummary plan={plan} />
      <RatioBars plan={plan} />
      <SpecialItems plan={plan} />
      <DebtRepayments plan={plan} />

      {plan.dataStatus === "insufficient_data" && !hideDataNote ? (
        <Notice tone="info" title="Chưa đủ dữ liệu">
          Số đề xuất dựa trên ít kỳ hoặc hạn mức hiện tại. Sẽ chính xác hơn khi có thêm kỳ đầy đủ.
        </Notice>
      ) : null}

      {!plan.feasible ? (
        <Notice tone="warning" title="Chưa đạt mục tiêu tiết kiệm">
          <span className="num">
            Tối đa khả thi {money.format(plan.maxFeasibleSavings)} mỗi kỳ khi cắt mọi danh mục về
            mức sàn.
          </span>
          {plan.cuts.length > 0 ? (
            <div className="mt-1">
              Có thể cắt:
              <ul className="mt-0.5 flex flex-col gap-0.5" data-testid="plan-cuts">
                {plan.cuts.map((c) => (
                  <li key={c.refId}>
                    <span className="num">
                      {c.categoryName} tối đa {money.format(c.maxCut)}
                    </span>
                    {c.reason ? (
                      <span className="block type-caption text-pretty opacity-90">{c.reason}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Notice>
      ) : null}

      <BucketBar plan={plan} />

      <div
        className="overflow-x-auto rounded-lg border border-border"
        role="region"
        aria-label="Bảng hạn mức đề xuất"
        tabIndex={0}
      >
        <table className="w-full text-sm" data-testid="plan-table">
          <caption className="sr-only">
            Hạn mức cơ bản đề xuất từng danh mục kỳ {plan.targetPeriod.label}, phương án{" "}
            {plan.label}
          </caption>
          <thead className="bg-muted">
            <tr className="text-left">
              <th scope="col" className="px-3 py-2 font-semibold">
                Danh mục
              </th>
              <th scope="col" className="hidden px-3 py-2 text-right font-semibold sm:table-cell">
                Hiện tại
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Đề xuất
              </th>
              <th scope="col" className="px-3 py-2 text-right font-semibold">
                Thay đổi
              </th>
            </tr>
          </thead>
          {byBucket.map((g) => (
            <tbody key={g.bucket}>
              <tr className="border-t border-border bg-muted/40">
                <th
                  scope="colgroup"
                  colSpan={4}
                  className="px-3 py-1.5 text-left type-caption font-semibold text-muted-foreground"
                >
                  <span
                    aria-hidden="true"
                    className="mr-1.5 inline-block size-2 rounded-full align-middle"
                    style={{ background: BUCKET_COLORS[g.bucket] }}
                  />
                  {BUCKET_LABELS[g.bucket]}
                  {g.sharedReason ? (
                    <span
                      className="mt-0.5 block font-normal text-pretty"
                      data-testid="plan-line-reason"
                    >
                      {g.sharedReason}
                    </span>
                  ) : null}
                </th>
              </tr>
              {g.lines.map((l) => (
                <tr key={l.id} className="border-t border-border">
                  <th scope="row" className="px-3 py-2 text-left font-medium">
                    {l.category.name}
                    {l.cut > 0 ? (
                      <span className="num block type-caption font-normal text-muted-foreground">
                        Trung vị {money.format(l.baseline)}
                      </span>
                    ) : null}
                    {(l.special ?? 0) > 0 || (l.spentSoFar ?? 0) > 0 ? (
                      <span className="num block type-caption font-normal text-muted-foreground">
                        {[
                          (l.special ?? 0) > 0
                            ? `gồm ${money.format(l.special!)} khoản đặc biệt`
                            : null,
                          (l.spentSoFar ?? 0) > 0 ? `đã chi ${money.format(l.spentSoFar!)}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    ) : null}
                    {l.reason && l.reason !== g.sharedReason ? (
                      <span
                        className="mt-0.5 block max-w-[32ch] type-caption font-normal text-pretty text-muted-foreground"
                        data-testid="plan-line-reason"
                      >
                        {l.reason}
                      </span>
                    ) : null}
                  </th>
                  <td className="num hidden px-3 py-2 text-right text-muted-foreground sm:table-cell">
                    {l.currentLimit === null ? "Chưa đặt" : money.format(l.currentLimit)}
                  </td>
                  <td className="num px-3 py-2 text-right font-semibold">
                    {money.format(l.proposed)}
                  </td>
                  <td className="num px-3 py-2 text-right">
                    <Delta value={l.deltaVsCurrent} />
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border text-sm">
        {plan.goals.map((g) => (
          <li key={g.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2">
            <span className="font-medium">Nạp {g.goal.name}</span>
            <span className="type-caption text-muted-foreground">
              Cần {money.format(g.neededPerPeriod)}/kỳ
              {g.periodsLeft !== null ? ` · còn ${g.periodsLeft} kỳ` : " · không đặt hạn"}
              {g.onTrack ? " · Kịp hạn" : " · Chưa đủ"}
            </span>
            <span className="num ml-auto font-semibold">{money.format(g.proposed)}</span>
          </li>
        ))}
        {plan.otherCommitments > 0 ? (
          <li className="flex items-baseline gap-3 px-3 py-2">
            <span className="font-medium">Khoản định kỳ khác</span>
            <span className="num ml-auto font-semibold">{money.format(plan.otherCommitments)}</span>
          </li>
        ) : null}
      </ul>

      {plan.notes.length > 0 ? (
        <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
          {plan.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const CANNOT_APPLY = (plan: AllocationPlanVM) =>
  plan.targetPeriod.closed
    ? `Kỳ ${plan.targetPeriod.label} đã chốt nên không áp dụng được.`
    : plan.income.amount <= 0
      ? "Chưa có thu nhập dự kiến cho kỳ này."
      : "Phương án này chưa áp dụng được.";

function ApplyPlan({
  plan,
  reviewPeriodStart,
  request,
  apply,
  planAction,
  replan,
  applied,
  onApplied,
}: {
  plan: AllocationPlanVM;
  reviewPeriodStart: string;
  request: PlanAllocationInput;
  apply: AdvisorActions["apply"];
  planAction: AdvisorActions["plan"];
  replan: () => Promise<AllocationPlanVM | null>;
  applied: boolean;
  onApplied?: (result: ApplyAllocationPlanResult) => void;
}) {
  const router = useRouter();
  const money = useMoney();
  const moneyEpoch = useMoneyEpoch();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Một khóa cho một lần xác nhận phương án này (gửi lại do mạng chập chờn không ghi hai lần).
  const [idempotencyKey, setKey] = useState(() => crypto.randomUUID());
  /**
   * D25b (#1 #2): khi mở hộp xác nhận, lập lại phương án với cùng tham số để có `applyPreview`
   * (nạp ngay / nạp khi có tiền / đã nạp lần trước) và `planHash` mới nhất. Lỗi thì dùng phương án
   * đang hiện (server vẫn so hash khi áp dụng).
   */
  const [live, setLive] = useState<AllocationPlanVM | null>(null);
  const [loadingLive, setLoadingLive] = useState(false);
  const current = live ?? plan;
  const changes = planChanges(current);

  async function openConfirm() {
    setError(null);
    setOpen(true);
    if (plan.applyPreview) return;
    setLoadingLive(true);
    try {
      const res = await planAction(request);
      if (res.ok && res.data.plan.variant === plan.variant) setLive(res.data.plan);
    } catch {
      // Giữ phương án đang hiện.
    } finally {
      setLoadingLive(false);
    }
  }

  async function confirm() {
    setPending(true);
    setError(null);
    try {
      const res = await apply({
        ...request,
        moneyEpoch,
        idempotencyKey,
        planHash: current.planHash,
        reviewPeriodStart,
      });
      if (res.ok) {
        setOpen(false);
        onApplied?.(res.data);
        toast.success(`Đã áp dụng phương án ${plan.label} cho kỳ ${plan.targetPeriod.label}.`, {
          action: { label: "Xem ngân sách", onClick: () => router.push(res.data.href) },
        });
        router.refresh();
        return;
      }
      if (res.error.code === "CONFLICT") {
        // Dữ liệu vừa đổi (planHash lệch) hoặc đơn vị tiền đổi: lập lại rồi để người dùng xác nhận lại.
        const next = await replan();
        router.refresh();
        setKey(crypto.randomUUID());
        setError(
          next
            ? "Dữ liệu vừa thay đổi nên phương án đã được tính lại. Xem lại các thay đổi rồi xác nhận."
            : res.error.message,
        );
        return;
      }
      setError(res.error.message);
    } catch {
      setError("Mất kết nối tới server. Thử lại nhé.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          onClick={() => void openConfirm()}
          disabled={!plan.canApply}
          data-testid="apply-plan"
        >
          {applied ? "Áp dụng lại" : "Áp dụng phương án"}
        </Button>
        {applied ? (
          <span className="inline-flex items-center gap-1 text-sm font-medium text-positive">
            <CircleCheck aria-hidden="true" className="size-4" />
            Đã áp dụng
          </span>
        ) : null}
      </div>
      {!plan.canApply ? (
        <p className="text-sm text-muted-foreground">{CANNOT_APPLY(plan)}</p>
      ) : null}
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Áp dụng phương án ${plan.label} cho kỳ ${plan.targetPeriod.label}?`}
        confirmLabel="Xác nhận áp dụng"
        pending={pending || loadingLive}
        pendingLabel={loadingLive ? "Đang kiểm tra…" : "Đang áp dụng…"}
        onConfirm={() => void confirm()}
        error={error}
      >
        <div className="flex flex-col gap-3" data-testid="apply-changes">
          {current.applyPreview ? (
            <ApplyPreview preview={current.applyPreview} plan={current} />
          ) : null}
          {!plan.targetPeriod.exists ? (
            <p>Kỳ {plan.targetPeriod.label} chưa có nên sẽ được tạo trước.</p>
          ) : null}
          <div>
            <p className="font-semibold">Hạn mức cơ bản</p>
            {changes.limits.length === 0 ? (
              <p className="text-muted-foreground">Không đổi hạn mức nào.</p>
            ) : (
              <ul className="mt-1 flex flex-col gap-0.5">
                {changes.limits.map((l) => (
                  <li key={l.id} className="num flex justify-between gap-3">
                    <span>{l.name}</span>
                    <span>
                      <span className="text-muted-foreground">
                        {l.from === null ? "Chưa đặt" : money.format(l.from)} →{" "}
                      </span>
                      <span className="font-semibold">{money.format(l.to)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {changes.unchanged > 0 ? (
              <p className="mt-1 type-caption text-muted-foreground">
                {changes.unchanged} danh mục giữ nguyên.
              </p>
            ) : null}
          </div>
          {changes.goals.length > 0 && !current.applyPreview ? (
            <div>
              <p className="font-semibold">Nạp quỹ từ Chưa phân bổ</p>
              <ul className="mt-1 flex flex-col gap-0.5">
                {changes.goals.map((g) => (
                  <li key={g.id} className="num flex justify-between gap-3">
                    <span>{g.name}</span>
                    <span className="font-semibold">{money.format(g.amount)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-muted-foreground">
            <span className="num">Tiết kiệm {money.format(changes.savings)}</span> để lại trong Chưa
            phân bổ, không ghi thành giao dịch.
          </p>
        </div>
      </ConfirmDialog>
    </div>
  );
}

/**
 * D25b (#1 #2): áp dụng sẽ làm gì với quỹ. Nạp chỉ lấy từ Chưa phân bổ đang có (không bao giờ làm
 * âm); phần thiếu "nạp khi có tiền"; áp dụng lại chỉ ghi phần chênh.
 */
function ApplyPreview({
  preview,
  plan,
}: {
  preview: NonNullable<AllocationPlanVM["applyPreview"]>;
  plan: AllocationPlanVM;
}) {
  const money = useMoney();
  const nameOf = (goalId: string) =>
    plan.goals.find((g) => g.goal.id === goalId)?.goal.name ?? "Quỹ";
  const goals = preview.goals.filter((g) => g.target > 0 || g.alreadyHeld > 0);
  return (
    <div className="flex flex-col gap-1.5" data-testid="apply-preview">
      {preview.previouslyApplied ? (
        <p className="text-muted-foreground">
          Kỳ này đã áp dụng một lần; lần này chỉ ghi phần chênh.
        </p>
      ) : null}
      {goals.length > 0 ? (
        <>
          <p className="font-semibold">Nạp quỹ</p>
          <ul className="flex flex-col gap-1">
            {goals.map((g) => (
              <li key={g.goalId} className="flex flex-col">
                <span className="num flex justify-between gap-3">
                  <span>{nameOf(g.goalId)}</span>
                  <span className="font-semibold">{money.format(g.target)}</span>
                </span>
                <span className="num type-caption text-muted-foreground">
                  {[
                    g.alreadyHeld > 0 ? `đã nạp lần trước ${money.format(g.alreadyHeld)}` : null,
                    g.holdNow > 0
                      ? `nạp ngay ${money.format(g.holdNow)}`
                      : g.holdNow < 0
                        ? `nhả về Chưa phân bổ ${money.format(-g.holdNow)}`
                        : null,
                    g.pendingAfter > 0 ? `nạp khi có tiền ${money.format(g.pendingAfter)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ") || "không đổi"}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="num text-muted-foreground">
        Chưa phân bổ hiện có {money.format(preview.unassignedAvailable)} · nạp ngay{" "}
        {money.format(preview.holdNowTotal)}
        {preview.pendingTotal > 0
          ? ` · ${money.format(preview.pendingTotal)} nạp khi có tiền (Sổ Tiền tự nạp khi Chưa phân bổ có thêm tiền)`
          : ""}
        .
      </p>
    </div>
  );
}
