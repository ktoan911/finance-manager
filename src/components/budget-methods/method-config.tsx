"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import type { CategoryRef, GoalRef } from "@/contracts";
import type { BudgetMethod, BudgetMethodConfigInput } from "@/contracts/wave2";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, NativeSelect } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { linkClass } from "@/components/cashflow/w2-ui";

export const METHOD_LABEL: Record<BudgetMethod, string> = {
  envelope: "Phong bì",
  zero_based: "Phân bổ về 0",
  pay_yourself_first: "Trích quỹ trước",
  sinking_fund: "Quỹ theo kỳ",
  fifty_thirty_twenty: "50/30/20",
  kakeibo: "Kakeibo",
};

export const METHOD_HINT: Record<BudgetMethod, string> = {
  envelope: "Mỗi phong bì là một danh mục chi với hạn mức cơ bản.",
  zero_based: "Phân hết thu nhập thực nhận, Tiền chưa phân bổ về 0.",
  pay_yourself_first: "Trích quỹ theo thứ tự ưu tiên trước khi chi.",
  sinking_fund: "Chia số còn cần của quỹ theo số kỳ còn lại.",
  fifty_thirty_twenty: "Nhu cầu thiết yếu, Sở thích, Tiết kiệm / trả nợ theo tỷ lệ.",
  kakeibo: "Bốn câu hỏi và ghi chú cuối kỳ. Không tạo phân bổ.",
};

type Cfg<M extends BudgetMethod> = Extract<BudgetMethodConfigInput, { method: M }>;
export interface GoalOption extends GoalRef {
  targetDate: string | null;
}

const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0));

/** Form cấu hình theo từng phương pháp (wave2-spec §7). Bản nháp, chưa lưu cho tới khi bấm Lưu cấu hình. */
export function MethodConfigEditor({
  config,
  onChange,
  categories,
  goals,
  baseLimits,
  kakeiboHref,
}: {
  config: BudgetMethodConfigInput;
  onChange: (c: BudgetMethodConfigInput) => void;
  categories: CategoryRef[];
  goals: GoalOption[];
  baseLimits: Record<string, number>;
  kakeiboHref: string;
}) {
  const money = useMoney();
  const expense = categories.filter((c) => !c.archived && c.kind === "expense");
  switch (config.method) {
    case "envelope": {
      const c = config as Cfg<"envelope">;
      const rows = c.params.envelopes;
      const set = (envelopes: typeof rows) =>
        onChange({ ...c, params: { ...c.params, envelopes } });
      return (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">Chọn danh mục · Hạn mức cơ bản</legend>
          {expense.map((cat) => {
            const row = rows.find((r) => r.categoryId === cat.id);
            return (
              <div key={cat.id} className="grid grid-cols-[1fr_9rem] items-center gap-2">
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input
                    type="checkbox"
                    checked={Boolean(row)}
                    onChange={(e) =>
                      set(
                        e.target.checked
                          ? [...rows, { categoryId: cat.id, limit: null }]
                          : rows.filter((r) => r.categoryId !== cat.id),
                      )
                    }
                    className="size-4 accent-[var(--primary)]"
                  />
                  <span>
                    {cat.name}
                    <span className="num block type-caption text-muted-foreground">
                      Hiện tại {money.format(baseLimits[cat.id] ?? 0)}
                    </span>
                  </span>
                </label>
                {row ? (
                  <MoneyInput
                    aria-label={`Hạn mức cơ bản ${cat.name}`}
                    placeholder="Giữ"
                    value={row.limit == null ? "" : String(row.limit)}
                    onValueChange={(v) =>
                      set(
                        rows.map((r) =>
                          r.categoryId === cat.id
                            ? { ...r, limit: v === "" ? null : (money.read(v) ?? 0) }
                            : r,
                        ),
                      )
                    }
                  />
                ) : (
                  <span />
                )}
              </div>
            );
          })}
        </fieldset>
      );
    }
    case "zero_based": {
      const c = config as Cfg<"zero_based">;
      const t = c.params.remainderTo;
      const value = t
        ? t.kind === "category"
          ? `category:${t.categoryId}`
          : `goal:${t.goalId}`
        : "";
      return (
        <Field
          label="Chuyển dư vào"
          hint="Phần chưa phân bổ còn lại được phân vào danh mục hoặc quỹ này."
        >
          {(p) => (
            <NativeSelect
              {...p}
              value={value}
              onChange={(e) => {
                const [kind, id] = e.target.value.split(":");
                onChange({
                  ...c,
                  params: {
                    ...c.params,
                    remainderTo: !id
                      ? undefined
                      : kind === "goal"
                        ? { kind: "goal", goalId: id }
                        : { kind: "category", categoryId: id },
                  },
                });
              }}
            >
              <option value="">Không chuyển</option>
              <optgroup label="Danh mục">
                {expense.map((x) => (
                  <option key={x.id} value={`category:${x.id}`}>
                    {x.name}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Quỹ">
                {goals.map((g) => (
                  <option key={g.id} value={`goal:${g.id}`}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            </NativeSelect>
          )}
        </Field>
      );
    }
    case "pay_yourself_first": {
      const c = config as Cfg<"pay_yourself_first">;
      const funds = c.params.funds;
      const set = (f: typeof funds) => onChange({ ...c, params: { ...c.params, funds: f } });
      const move = (i: number, d: number) => {
        const next = [...funds];
        const [x] = next.splice(i, 1);
        next.splice(i + d, 0, x!);
        set(next);
      };
      const unused = goals.filter((g) => !funds.some((f) => f.goalId === g.id));
      return (
        <div className="flex flex-col gap-3">
          <Field label="Trích từ">
            {(p) => (
              <NativeSelect
                {...p}
                value={c.params.basis ?? "income"}
                onChange={(e) =>
                  onChange({
                    ...c,
                    params: { ...c.params, basis: e.target.value as "income" | "unassigned" },
                  })
                }
              >
                <option value="income">Thu nhập thực nhận</option>
                <option value="unassigned">Tiền chưa phân bổ</option>
              </NativeSelect>
            )}
          </Field>
          {goals.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Chưa có quỹ phù hợp.{" "}
              <Link href="/quy-muc-tieu" className={linkClass}>
                Tạo quỹ
              </Link>
            </p>
          ) : null}
          <ol className="flex flex-col gap-2" aria-label="Thứ tự ưu tiên">
            {funds.map((f, i) => (
              <li
                key={f.goalId}
                className="grid grid-cols-[1fr_8rem_auto] items-center gap-2 rounded-lg border border-border p-2"
              >
                <span className="text-sm font-medium">
                  {i + 1}. {goals.find((g) => g.id === f.goalId)?.name ?? f.goalId}
                </span>
                <MoneyInput
                  aria-label={`Số trích ${goals.find((g) => g.id === f.goalId)?.name ?? ""}`}
                  value={String(num(f.amount))}
                  onValueChange={(v) =>
                    set(funds.map((x, j) => (j === i ? { ...x, amount: money.read(v) ?? 0 } : x)))
                  }
                />
                <span className="flex">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Lên"
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Xuống"
                    disabled={i === funds.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Bỏ quỹ"
                    onClick={() => set(funds.filter((_, j) => j !== i))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </span>
              </li>
            ))}
          </ol>
          {unused.length > 0 ? (
            <Field label="Chọn quỹ">
              {(p) => (
                <NativeSelect
                  {...p}
                  value=""
                  onChange={(e) =>
                    e.target.value && set([...funds, { goalId: e.target.value, amount: 0 }])
                  }
                >
                  <option value="">Thêm quỹ…</option>
                  {unused.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
          ) : null}
        </div>
      );
    }
    case "sinking_fund": {
      const c = config as Cfg<"sinking_fund">;
      const ids = c.params.goalIds;
      return (
        <fieldset className="flex flex-col gap-1">
          <legend className="mb-1 text-sm font-medium">Chọn quỹ</legend>
          {goals.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có quỹ phù hợp.</p>
          ) : null}
          {goals.map((g) => (
            <label key={g.id} className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={ids.includes(g.id)}
                onChange={(e) =>
                  onChange({
                    ...c,
                    params: {
                      ...c.params,
                      goalIds: e.target.checked ? [...ids, g.id] : ids.filter((x) => x !== g.id),
                    },
                  })
                }
                className="size-4 accent-[var(--primary)]"
              />
              <span>
                {g.name}
                {!g.targetDate ? (
                  <span className="block type-caption text-warning">
                    Thêm hạn mục tiêu để chia tiền theo kỳ.{" "}
                    <Link href={`/quy-muc-tieu/${g.id}`} className="underline">
                      Đặt hạn
                    </Link>
                  </span>
                ) : null}
              </span>
            </label>
          ))}
          <p className="type-caption text-muted-foreground">
            Phần lẻ do làm tròn được góp vào kỳ cuối.
          </p>
        </fieldset>
      );
    }
    case "fifty_thirty_twenty": {
      const c = config as Cfg<"fifty_thirty_twenty">;
      const r = c.params.ratios;
      const total = num(r.needs) + num(r.wants) + num(r.savings);
      const groups = [
        ["needs", "Nhu cầu thiết yếu"],
        ["wants", "Sở thích"],
        ["savings", "Tiết kiệm / trả nợ"],
      ] as const;
      const assignOf = (key: string) =>
        c.params.assignments.find(
          (a) =>
            (a.target.kind === "category"
              ? `category:${a.target.categoryId}`
              : `goal:${a.target.goalId}`) === key,
        )?.group ?? "";
      const setAssign = (key: string, group: string) => {
        const [kind, id] = key.split(":");
        const rest = c.params.assignments.filter(
          (a) =>
            (a.target.kind === "category"
              ? `category:${a.target.categoryId}`
              : `goal:${a.target.goalId}`) !== key,
        );
        const target =
          kind === "goal"
            ? { kind: "goal" as const, goalId: id! }
            : { kind: "category" as const, categoryId: id! };
        onChange({
          ...c,
          params: {
            ...c.params,
            assignments: group
              ? [...rest, { target, group: group as "needs" | "wants" | "savings" }]
              : rest,
          },
        });
      };
      return (
        <div className="flex flex-col gap-3">
          <fieldset aria-describedby="ratio-total">
            <legend className="mb-1 text-sm font-medium">Tỷ lệ (%)</legend>
            <div className="grid grid-cols-3 gap-2">
              {groups.map(([k, label]) => (
                <Field key={k} label={label}>
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={100}
                      className="num"
                      aria-invalid={total !== 100 ? true : undefined}
                      value={String(num(r[k]))}
                      onChange={(e) =>
                        onChange({
                          ...c,
                          params: {
                            ...c.params,
                            ratios: { ...r, [k]: Math.trunc(Number(e.target.value) || 0) },
                          },
                        })
                      }
                    />
                  )}
                </Field>
              ))}
            </div>
            <p
              id="ratio-total"
              className={
                total === 100
                  ? "num mt-1 text-sm text-muted-foreground"
                  : "num mt-1 text-sm font-medium text-negative"
              }
              role={total === 100 ? undefined : "alert"}
            >
              {total === 100
                ? `Tổng tỷ lệ ${total}%`
                : `Tổng tỷ lệ phải bằng 100%. Hiện là ${total}%.`}
            </p>
          </fieldset>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium">Gán danh mục và quỹ vào nhóm</legend>
            {[
              ...expense.map((x) => ({ key: `category:${x.id}`, name: x.name })),
              ...goals.map((g) => ({ key: `goal:${g.id}`, name: `Quỹ ${g.name}` })),
            ].map((t) => (
              <div key={t.key} className="grid grid-cols-[1fr_11rem] items-center gap-2">
                <span className="text-sm">{t.name}</span>
                <NativeSelect
                  aria-label={`Nhóm của ${t.name}`}
                  value={assignOf(t.key)}
                  onChange={(e) => setAssign(t.key, e.target.value)}
                >
                  <option value="">Không gán</option>
                  {groups.map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ))}
          </fieldset>
        </div>
      );
    }
    case "kakeibo": {
      const c = config as Cfg<"kakeibo">;
      return (
        <div className="flex flex-col gap-2">
          <label className="flex min-h-11 items-center gap-3 text-sm">
            <input
              type="checkbox"
              checked={c.params.remindOnClose ?? true}
              onChange={(e) =>
                onChange({ ...c, params: { ...c.params, remindOnClose: e.target.checked } })
              }
              className="size-4 accent-[var(--primary)]"
            />
            Nhắc ghi chú cuối kỳ khi chốt kỳ
          </label>
          <Link href={kakeiboHref} className={linkClass}>
            Mở Kakeibo kỳ này
          </Link>
        </div>
      );
    }
  }
}
