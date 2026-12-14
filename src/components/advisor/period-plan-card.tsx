"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { CalendarCheck, Pencil, Plus, Trash2 } from "lucide-react";
import type { Result } from "@/contracts";
import {
  PERIOD_PLAN_MAX_ITEMS,
  SPECIAL_CATEGORY_NAME,
  type PeriodPlanVM,
  type SavePeriodPlanInput,
  type SavePeriodPlanResult,
} from "@/contracts/advisor";
import type { CategoryRef } from "@/contracts/view-models/common";
import { MoneyInput } from "@/components/forms/money-input";
import { NativeSelect } from "@/components/forms/field";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";
import { fmtDate } from "@/lib/ui/format";
import { showAutoActionToasts, type UndoAdvisorAction } from "./auto-actions";

export type SavePeriodPlanAction = (
  input: SavePeriodPlanInput,
) => Promise<Result<SavePeriodPlanResult>>;

interface Row {
  key: number;
  id?: string;
  name: string;
  amount: string;
  categoryId: string;
}

const toRows = (plan: PeriodPlanVM): Row[] =>
  plan.items.map((it, i) => ({
    key: i,
    id: it.id,
    name: it.name,
    amount: String(it.maxAmount),
    categoryId: it.category?.id ?? "",
  }));

/**
 * D25b §3 "Kế hoạch tháng này": câu hỏi đầu kỳ "Tháng này có khoản nào cần dùng tiền không? Tối
 * đa bao nhiêu?". Thêm/xóa dòng (tên, số tối đa, danh mục tùy chọn), hoặc "Không có gì đặc biệt".
 * Đã trả lời thì thu gọn thành tóm tắt, có nút Sửa. Cảnh báo và việc AI đã tự làm hiện ngay.
 */
export function PeriodPlanCard({
  plan: initialPlan,
  categories,
  save,
  undo,
  today,
  className,
}: {
  plan: PeriodPlanVM;
  today: string;
  categories: CategoryRef[];
  save: SavePeriodPlanAction;
  undo?: UndoAdvisorAction;
  className?: string;
}) {
  const router = useRouter();
  const money = useMoney();
  const moneyEpoch = useMoneyEpoch();
  const id = useId();
  const [plan, setPlan] = useState(initialPlan);
  const [editing, setEditing] = useState(initialPlan.shouldAsk);
  const [rows, setRows] = useState<Row[]>(() =>
    initialPlan.items.length
      ? toRows(initialPlan)
      : [{ key: 0, name: "", amount: "", categoryId: "" }],
  );
  const nextKey = useRef(rows.length + 1);
  const [errors, setErrors] = useState<Record<number, { name?: string; amount?: string }>>({});
  const [pending, setPending] = useState<"save" | "none" | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const expense = categories.filter((c) => c.kind === "expense" && !c.archived);

  async function submit(noSpecial: boolean) {
    setFormError(null);
    const filled = rows.filter((r) => r.name.trim() || r.amount.trim());
    if (!noSpecial) {
      const e: typeof errors = {};
      for (const r of filled) {
        if (!r.name.trim()) e[r.key] = { ...e[r.key], name: "Nhập tên khoản." };
        const m = money.error(r.amount);
        if (m) e[r.key] = { ...e[r.key], amount: m };
      }
      setErrors(e);
      if (Object.keys(e).length > 0) return;
      if (filled.length === 0) {
        setFormError("Thêm ít nhất một khoản, hoặc bấm “Không có gì đặc biệt”.");
        return;
      }
    }
    setPending(noSpecial ? "none" : "save");
    try {
      const res = await save({
        moneyEpoch,
        periodStart: plan.period.start,
        noSpecial,
        items: noSpecial
          ? []
          : filled.map((r) => ({
              ...(r.id ? { id: r.id } : {}),
              name: r.name.trim(),
              maxAmount: money.read(r.amount) ?? 0,
              categoryId: r.categoryId || null,
            })),
      });
      if (!res.ok) {
        setFormError(res.error.message);
        return;
      }
      setPlan(res.data.plan);
      setRows(
        res.data.plan.items.length
          ? toRows(res.data.plan)
          : [{ key: nextKey.current++, name: "", amount: "", categoryId: "" }],
      );
      setWarnings(res.data.warnings);
      setEditing(false);
      showAutoActionToasts(res.data.autoActions, undo, () => router.refresh());
      router.refresh();
    } catch {
      setFormError("Mất kết nối tới server. Thử lại nhé.");
    } finally {
      setPending(null);
    }
  }

  const setRow = (key: number, patch: Partial<Row>) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
    setErrors((e) => {
      const { [key]: _removed, ...rest } = e;
      return rest;
    });
  };

  return (
    <section
      aria-labelledby={`${id}-h`}
      data-testid="period-plan"
      className={
        "flex flex-col gap-3 rounded-xl border border-primary/25 bg-card p-4 lg:p-5 " +
        (className ?? "")
      }
    >
      <div className="flex items-start gap-2">
        <CalendarCheck aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <h2 id={`${id}-h`} className="type-block font-[650]">
            {plan.isNextPeriod ? "Kế hoạch kỳ tới" : "Kế hoạch tháng này"}
          </h2>
          <p className="num type-caption text-muted-foreground" data-testid="period-plan-range">
            {plan.isNextPeriod ? "Kỳ tới" : "Kỳ"} {plan.period.label}
          </p>
        </div>
        {!editing ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditing(true);
              setWarnings([]);
            }}
          >
            <Pencil aria-hidden="true" />
            Sửa
          </Button>
        ) : null}
      </div>

      {!editing ? (
        <div className="flex flex-col gap-1 text-sm" data-testid="period-plan-summary">
          {plan.items.length === 0 ? (
            <p>
              {plan.status === "auto_skipped"
                ? "Không trả lời sau 3 ngày nên coi như không có khoản đặc biệt."
                : "Không có khoản đặc biệt."}
            </p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {plan.items.map((it) => (
                <li key={it.id} className="num flex justify-between gap-3">
                  <span>
                    {it.name}
                    <span className="text-muted-foreground">
                      {" "}
                      · {it.category?.name ?? SPECIAL_CATEGORY_NAME}
                    </span>
                  </span>
                  <span className="font-semibold">tối đa {money.format(it.maxAmount)}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="type-caption text-muted-foreground">
            Khoản đặc biệt lấy trước từ phần sở thích, thiếu mới lấy từ tiết kiệm, không bao giờ lấy
            từ nhu cầu thiết yếu.
          </p>
        </div>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(false);
          }}
          noValidate
        >
          <p className="text-sm">{plan.question}</p>
          <p className="type-caption text-muted-foreground">
            Ví dụ: đám cưới bạn tối đa {money.format(money.currency === "VND" ? 3_000_000 : 30_000)}
            .{" "}
            {today < plan.autoApplyOn
              ? `Chưa trả lời thì từ ${fmtDate(plan.autoApplyOn, plan.period.start)} Sổ Tiền coi như không có khoản đặc biệt.`
              : "Thêm khoản bất cứ lúc nào trong kỳ; phương án sẽ được tính lại."}
          </p>
          <ul className="flex flex-col gap-3">
            {rows.map((r, i) => (
              <li
                key={r.key}
                className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border border-border p-2 sm:grid-cols-[1fr_9rem_12rem_auto]"
                data-testid="period-plan-row"
              >
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${id}-n-${r.key}`} className="sr-only">
                    Tên khoản {i + 1}
                  </label>
                  <Input
                    id={`${id}-n-${r.key}`}
                    value={r.name}
                    maxLength={60}
                    placeholder="Tên khoản, ví dụ Sửa xe"
                    aria-invalid={errors[r.key]?.name ? true : undefined}
                    aria-describedby={errors[r.key]?.name ? `${id}-ne-${r.key}` : undefined}
                    onChange={(e) => setRow(r.key, { name: e.target.value })}
                  />
                  {errors[r.key]?.name ? (
                    <p id={`${id}-ne-${r.key}`} className="text-sm text-negative">
                      {errors[r.key]?.name}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="sm:order-last"
                  aria-label={`Xóa khoản ${i + 1}`}
                  onClick={() =>
                    setRows((rs) =>
                      rs.length > 1
                        ? rs.filter((x) => x.key !== r.key)
                        : [{ key: nextKey.current++, name: "", amount: "", categoryId: "" }],
                    )
                  }
                >
                  <Trash2 aria-hidden="true" />
                </Button>
                <div className="flex flex-col gap-1">
                  <label htmlFor={`${id}-a-${r.key}`} className="sr-only">
                    Số tối đa khoản {i + 1} ({money.code})
                  </label>
                  <MoneyInput
                    id={`${id}-a-${r.key}`}
                    value={r.amount}
                    placeholder="0"
                    aria-invalid={errors[r.key]?.amount ? true : undefined}
                    aria-describedby={errors[r.key]?.amount ? `${id}-ae-${r.key}` : undefined}
                    onValueChange={(v) => setRow(r.key, { amount: v })}
                  />
                  {errors[r.key]?.amount ? (
                    <p id={`${id}-ae-${r.key}`} className="text-sm text-negative">
                      {errors[r.key]?.amount}
                    </p>
                  ) : null}
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <label htmlFor={`${id}-c-${r.key}`} className="sr-only">
                    Danh mục khoản {i + 1}
                  </label>
                  <NativeSelect
                    id={`${id}-c-${r.key}`}
                    value={r.categoryId}
                    onChange={(e) => setRow(r.key, { categoryId: e.target.value })}
                  >
                    <option value="">{SPECIAL_CATEGORY_NAME}</option>
                    {expense.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </NativeSelect>
                </div>
              </li>
            ))}
          </ul>
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={rows.length >= PERIOD_PLAN_MAX_ITEMS}
              onClick={() =>
                setRows((rs) => [
                  ...rs,
                  { key: nextKey.current++, name: "", amount: "", categoryId: "" },
                ])
              }
            >
              <Plus aria-hidden="true" />
              Thêm khoản
            </Button>
          </div>
          {formError ? (
            <p role="alert" className="text-sm font-medium text-negative">
              {formError}
            </p>
          ) : null}
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              disabled={pending !== null}
              onClick={() => void submit(true)}
              data-testid="period-plan-none"
            >
              {pending === "none" ? "Đang lưu…" : "Không có gì đặc biệt"}
            </Button>
            <Button type="submit" disabled={pending !== null} data-testid="period-plan-save">
              {pending === "save" ? "Đang lưu…" : "Lưu kế hoạch"}
            </Button>
          </div>
        </form>
      )}

      {warnings.length > 0 ? (
        <Notice tone="warning" role="status">
          {warnings.map((w) => (
            <span key={w} className="num block">
              {w}
            </span>
          ))}
        </Notice>
      ) : null}
    </section>
  );
}
