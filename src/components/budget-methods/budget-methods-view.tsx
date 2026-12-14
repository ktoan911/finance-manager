"use client";

import { useMoney } from "@/components/providers/currency-provider";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { ArrowDown, ArrowLeft, ArrowUp } from "lucide-react";
import type { BudgetPeriodRefVM, CategoryRef, Result } from "@/contracts";
import type {
  ApplyBudgetTemplateInput,
  BudgetMethod,
  BudgetMethodConfigInput,
  BudgetMethodConfigVM,
  IncomeBasisVM,
  PreviewBudgetTemplateInput,
  SaveBudgetMethodConfigInput,
  TemplateApplicationResult,
  TemplatePreviewRowVM,
  TemplatePreviewVM,
} from "@/contracts/wave2";
import { BUDGET_METHODS } from "@/contracts/wave2";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { FormError } from "@/components/forms/field";
import { MoneyInput } from "@/components/forms/money-input";
import { Notice } from "@/components/states/notice";
import { BeforeAfter, SectionHeader, StatusPill, linkClass } from "@/components/cashflow/w2-ui";
import { showCurrencyChanged, useActionForm } from "@/hooks/use-action-form";
import { cn } from "@/lib/utils";
import { METHOD_HINT, METHOD_LABEL, MethodConfigEditor, type GoalOption } from "./method-config";

export interface BudgetMethodActions {
  saveBudgetMethodConfig: (i: SaveBudgetMethodConfigInput) => Promise<Result<BudgetMethodConfigVM>>;
  previewBudgetTemplate: (i: PreviewBudgetTemplateInput) => Promise<Result<TemplatePreviewVM>>;
  applyBudgetTemplate: (i: ApplyBudgetTemplateInput) => Promise<Result<TemplateApplicationResult>>;
}

type Resolution = { method: BudgetMethod } | { amount: number };
const SOURCE_LABEL = {
  income: "Thu nhập",
  unassigned: "Chưa phân bổ",
  current: "Giữ hiện tại",
} as const;

/** Chi tiết riêng của 50/30/20 trong `methodDetails` (domain `FiftyThirtyTwentyDetails`). */
function isFtt(d: unknown): d is {
  provisional: boolean;
  groups: {
    group: string;
    label: string;
    ratio: number;
    amount: number;
    currentAllocated: number;
    gap: number;
  }[];
} {
  return typeof d === "object" && d !== null && Array.isArray((d as { groups?: unknown }).groups);
}

/**
 * "Ngân sách → Mẫu ngân sách" (wave2-spec §7): chọn và kết hợp phương pháp, cấu hình, xem trước
 * (không ghi), giải quyết xung đột từng dòng, rồi áp dụng đúng bản xem trước với `idempotencyKey`.
 * Mobile đi từng bước Chọn phương pháp → Cấu hình → Xem trước.
 */
export function BudgetMethodsView({
  period,
  income,
  configs,
  unassigned,
  categories,
  goals,
  baseLimits,
  kakeiboHref,
  budgetHref,
  filter,
  actions,
}: {
  period: BudgetPeriodRefVM;
  income: IncomeBasisVM;
  configs: BudgetMethodConfigVM[];
  unassigned: number;
  categories: CategoryRef[];
  goals: GoalOption[];
  baseLimits: Record<string, number>;
  kakeiboHref: string;
  budgetHref: string;
  filter: React.ReactNode;
  actions: BudgetMethodActions;
}) {
  const money = useMoney();
  const router = useRouter();
  const [selected, setSelected] = useState<BudgetMethod[]>(() =>
    configs.filter((c) => c.enabled).map((c) => c.method),
  );
  const [drafts, setDrafts] = useState<Record<string, BudgetMethodConfigInput>>(() =>
    Object.fromEntries(configs.map((c) => [c.method, c.config as BudgetMethodConfigInput])),
  );
  const [active, setActive] = useState<BudgetMethod>(() => selected[0] ?? "envelope");
  const [step, setStep] = useState<"choose" | "config" | "preview">("choose");
  const [preview, setPreview] = useState<TemplatePreviewVM | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, Resolution>>({});
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [applied, setApplied] = useState<TemplateApplicationResult | null>(null);
  const [saving, setSaving] = useState<BudgetMethod | null>(null);
  const apply = useActionForm();
  const closed = period.status === "closed";
  // UI2-11: chỉ cấu hình phương pháp đã chọn; bỏ phương pháp đang sửa → mở phương pháp còn lại.
  const activeMethod: BudgetMethod | null = selected.includes(active)
    ? active
    : (selected[0] ?? null);
  const savedEnabled = new Set(configs.filter((c) => c.enabled).map((c) => c.method));

  const toggle = (m: BudgetMethod) => {
    setPreview(null);
    setSelected((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
    setActive(m);
  };
  const move = (i: number, d: number) => {
    setPreview(null);
    setSelected((cur) => {
      const next = [...cur];
      const [x] = next.splice(i, 1);
      next.splice(i + d, 0, x!);
      return next;
    });
  };

  const request = (res: Record<string, Resolution>) => ({
    periodStart: period.start,
    methods: selected,
    configs: selected.map((m) => drafts[m]!),
    resolutions: res,
  });

  const runPreview = async (res = resolutions) => {
    if (selected.length === 0) {
      setPreviewError("Chưa chọn phương pháp.");
      return;
    }
    setPreviewing(true);
    setPreviewError(null);
    try {
      const r = await actions.previewBudgetTemplate(request(res));
      if (r.ok) {
        setPreview(r.data);
        setStep("preview");
        setApplied(null);
        apply.reset();
      } else
        setPreviewError(
          r.error.fieldErrors
            ? (Object.values(r.error.fieldErrors).flat()[0] ?? r.error.message)
            : r.error.message,
        );
    } catch {
      setPreviewError("Chưa tải được bản xem trước. Thử lại.");
    } finally {
      setPreviewing(false);
    }
  };

  const resolve = (key: string, res: Resolution) => {
    const next = { ...resolutions, [key]: res };
    setResolutions(next);
    void runPreview(next);
  };

  const saveConfig = async (m: BudgetMethod) => {
    setSaving(m);
    try {
      const r = await actions.saveBudgetMethodConfig({
        ...drafts[m]!,
        moneyEpoch: apply.moneyEpoch,
        enabled: selected.includes(m),
      } as SaveBudgetMethodConfigInput);
      if (r.ok) toast.success(`Đã lưu cấu hình ${METHOD_LABEL[m]}.`);
      else if (!showCurrencyChanged(r.error))
        toast.error(
          r.error.fieldErrors
            ? (Object.values(r.error.fieldErrors).flat()[0] ?? r.error.message)
            : r.error.message,
        );
    } catch {
      toast.error("Chưa lưu được thay đổi.");
    } finally {
      setSaving(null);
    }
  };

  const doApply = async () => {
    if (!preview) return;
    const r = await apply.run((key, submitMoney) =>
      submitMoney(actions.applyBudgetTemplate, {
        ...request(resolutions),
        idempotencyKey: key,
        previewHash: preview.previewHash,
      }),
    );
    setConfirm(false);
    if (r?.ok) {
      setApplied(r.data);
      toast.success(
        r.data.changedCount === 0 ? "Không có thay đổi để áp dụng." : "Đã áp dụng mẫu.",
      );
      router.refresh();
    } else if (
      r &&
      !r.ok &&
      r.error.code === "CONFLICT" &&
      r.error.details?.reason !== "currency_changed"
    ) {
      apply.setFormError("Nguồn tiền vừa đổi. Xem trước lại trước khi áp dụng.");
      void runPreview();
    } else if (r && !r.ok && r.error.code === "PERIOD_CLOSED") {
      apply.setFormError("Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do.");
    }
  };

  const resolutionControls = (r: TemplatePreviewRowVM) => (
    <fieldset>
      <legend className="mb-1 type-caption font-medium">
        Chọn giá trị cho {rowName(r)}. Hai phương pháp đang đề xuất các mức khác nhau.
      </legend>
      {r.contributors.map((c) => (
        <label key={c.method} className="flex min-h-11 items-center gap-2">
          <input
            type="radio"
            name={`res-${r.key}`}
            checked={
              "method" in (resolutions[r.key] ?? {}) &&
              (resolutions[r.key] as { method: BudgetMethod }).method === c.method
            }
            onChange={() => resolve(r.key, { method: c.method })}
            className="size-4 accent-[var(--primary)]"
          />
          <span className="num">
            {METHOD_LABEL[c.method]} · {money.format(c.amount)} ({SOURCE_LABEL[c.source]})
          </span>
        </label>
      ))}
      <CustomAmount onPick={(amount) => resolve(r.key, { amount })} label={rowName(r)} />
    </fieldset>
  );

  const stepClass = (s: typeof step) => cn(step !== s && "max-lg:hidden");
  const rowName = (r: TemplatePreviewRowVM) =>
    r.category ? r.category.name : r.goal ? `Quỹ ${r.goal.name}` : r.key;

  return (
    <div className="flex flex-col gap-5" data-testid="budget-methods-view">
      <header className="flex flex-wrap items-center gap-2">
        <Button asChild variant="ghost" size="icon" aria-label="Quay lại Ngân sách">
          <Link href={budgetHref}>
            <ArrowLeft aria-hidden="true" />
          </Link>
        </Button>
        <div>
          <p className="text-sm text-muted-foreground">Ngân sách</p>
          <h1 className="type-page font-bold tracking-tight lg:type-page-lg">Mẫu ngân sách</h1>
        </div>
      </header>
      {filter}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <p className="num text-sm" data-testid="unassigned-kpi">
          Còn lại ở danh mục Chưa phân bổ{" "}
          <span className="ml-2 type-kpi-2 font-[650]">{money.format(unassigned)}</span>
        </p>
        <IncomeBreakdown income={income} />
      </div>
      {closed ? (
        <Notice
          tone="warning"
          title="Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do."
          action={
            <Link href={budgetHref} className={linkClass}>
              Về ngân sách kỳ này
            </Link>
          }
        />
      ) : period.status === "not_created" ? (
        <Notice
          tone="forecast"
          title="Kỳ chưa tạo: xem theo hạn mức mặc định. Áp dụng sẽ tạo kỳ sau khi bạn xác nhận."
        />
      ) : null}
      {income.source === "none" ? (
        <Notice
          tone="info"
          title="Chưa có lương thực nhận trong kỳ này."
          action={
            <Link href="/dong-tien?tab=dinh-ky" className={linkClass}>
              Thêm lương định kỳ
            </Link>
          }
        />
      ) : null}

      <nav aria-label="Các bước" className="lg:hidden">
        <ol className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1 text-sm">
          {(
            [
              ["choose", "Chọn phương pháp"],
              ["config", "Cấu hình"],
              ["preview", "Xem trước"],
            ] as const
          ).map(([s, label]) => (
            <li key={s}>
              <button
                type="button"
                aria-current={step === s ? "step" : undefined}
                onClick={() => (s === "preview" ? void runPreview() : setStep(s))}
                className={cn(
                  "min-h-11 w-full rounded-md px-2 font-medium",
                  step === s ? "bg-card shadow-sm" : "text-muted-foreground",
                )}
              >
                {label}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="grid items-start gap-5 lg:grid-cols-12 lg:gap-6">
        <section
          aria-labelledby="choose-title"
          className={cn("flex flex-col gap-3 lg:col-span-5", stepClass("choose"))}
        >
          <SectionHeader id="choose-title" title="Chọn phương pháp" />
          <div
            role="group"
            aria-label="Phương pháp"
            className="flex flex-wrap gap-2"
            data-testid="method-chips"
          >
            {/* D31: 50/30/20 của mẫu trùng phương án mặc định của trợ lý (D25b) → chỉ còn hiện khi
                đang dùng hoặc đã chọn; dùng mới thì sang Phân bổ đề xuất ở Trang chủ. */}
            {BUDGET_METHODS.filter(
              (m) => m !== "fifty_thirty_twenty" || savedEnabled.has(m) || selected.includes(m),
            ).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={selected.includes(m)}
                onClick={() => toggle(m)}
                className={cn(
                  "min-h-11 rounded-lg border px-3 text-sm font-medium",
                  selected.includes(m)
                    ? "border-primary bg-accent text-accent-foreground"
                    : "border-input bg-card hover:bg-muted",
                )}
              >
                {METHOD_LABEL[m]}
              </button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground" data-testid="ftt-ai-link">
            Chia theo 50/30/20 (50 % nhu cầu thiết yếu · 30 % sở thích · 20 % tiết kiệm / trả nợ)?
            Trợ lý tính sẵn mỗi kỳ ở{" "}
            <Link
              href="/#danh-gia"
              className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
            >
              Phân bổ đề xuất
            </Link>
            .
          </p>
          <h3 className="font-semibold">Đã chọn để xem trước</h3>
          {selected.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa chọn phương pháp.</p>
          ) : (
            <ol className="flex flex-col gap-1" data-testid="selected-methods">
              {selected.map((m, i) => (
                <li
                  key={m}
                  className={cn(
                    "flex items-center gap-2 rounded-lg border px-2",
                    activeMethod === m ? "border-primary" : "border-border",
                  )}
                >
                  <button
                    type="button"
                    className="min-h-11 flex-1 text-left text-sm font-medium"
                    onClick={() => {
                      setActive(m);
                      setStep("config");
                    }}
                  >
                    {i + 1}. {METHOD_LABEL[m]}
                    {savedEnabled.has(m) ? (
                      <span className="ml-2 type-caption font-medium text-positive">Đang dùng</span>
                    ) : (
                      <span className="ml-2 type-caption font-medium text-muted-foreground">
                        Chưa lưu
                      </span>
                    )}
                    <span className="block type-caption font-normal text-muted-foreground">
                      {METHOD_HINT[m]}
                    </span>
                  </button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Lên ${METHOD_LABEL[m]}`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Xuống ${METHOD_LABEL[m]}`}
                    disabled={i === selected.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ol>
          )}
          <Button
            type="button"
            className="lg:hidden"
            onClick={() => setStep("config")}
            disabled={selected.length === 0}
          >
            Cấu hình
          </Button>
        </section>

        <section
          aria-labelledby="config-title"
          className={cn(
            "flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-7 lg:p-5",
            stepClass("config"),
          )}
        >
          {activeMethod ? (
            <>
              <SectionHeader
                id="config-title"
                title={`Cấu hình · ${METHOD_LABEL[activeMethod]}`}
                actions={
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => saveConfig(activeMethod)}
                    disabled={saving !== null}
                  >
                    {saving === activeMethod ? "Đang lưu…" : "Lưu cấu hình"}
                  </Button>
                }
              />
              <MethodConfigEditor
                config={drafts[activeMethod]!}
                onChange={(c) => {
                  setDrafts((d) => ({ ...d, [activeMethod]: c }));
                  setPreview(null);
                }}
                categories={categories}
                goals={goals}
                baseLimits={baseLimits}
                kakeiboHref={kakeiboHref}
              />
            </>
          ) : (
            <>
              <SectionHeader id="config-title" title="Cấu hình" />
              <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
                Chọn một phương pháp để cấu hình.
              </p>
            </>
          )}
          <FormError message={previewError} />
          <Button
            type="button"
            onClick={() => void runPreview()}
            disabled={previewing || selected.length === 0}
            data-testid="template-preview"
            className="self-end"
          >
            {previewing ? "Đang tính dự báo…" : "Xem trước thay đổi"}
          </Button>
        </section>
      </div>

      <section
        aria-labelledby="preview-title"
        aria-live="polite"
        className={cn("flex flex-col gap-3", stepClass("preview"))}
        data-testid="template-preview-result"
      >
        <SectionHeader id="preview-title" title="Xem trước thay đổi" />
        {!preview ? (
          <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
            {selected.length === 0
              ? "Chưa chọn phương pháp."
              : "Bấm Xem trước thay đổi để xem số tiền theo từng danh mục hoặc quỹ."}
          </p>
        ) : (
          <>
            <dl className="rounded-xl border border-border bg-card px-4 py-2">
              <BeforeAfter
                label="Tiền chưa phân bổ theo phương pháp trước / sau"
                before={preview.unassignedBefore}
                after={preview.unassignedAfter}
                testId="unassigned-before-after"
              />
            </dl>
            <div className="-mt-2 flex flex-col gap-1 rounded-b-xl px-4 pb-2">
              <div className="type-caption text-muted-foreground">
                = Nguồn thu dùng để xem trước − hạn mức cơ bản các danh mục − tiền giữ cho quỹ trong
                kỳ. Khác với số còn lại ở danh mục Chưa phân bổ của Ngân sách.
              </div>
              <div className="flex flex-col gap-1 py-1 text-sm">
                <IncomeBreakdown income={preview.income} />
              </div>
              {preview.changedCount === 0 ? (
                <div className="py-1 text-sm font-medium">Không có thay đổi để áp dụng.</div>
              ) : null}
            </div>
            {preview.requiresPeriodCreation ? (
              <p className="text-sm text-muted-foreground">
                Dự kiến theo hạn mức mặc định. Áp dụng sẽ tạo kỳ trước khi ghi.
              </p>
            ) : null}
            {preview.issues.map((i, k) => (
              <Notice
                key={k}
                tone={i.code === "conflict" || i.code === "over_source" ? "negative" : "warning"}
                title={`${i.method ? `${METHOD_LABEL[i.method]}: ` : ""}${i.message}`}
              />
            ))}
            {preview.methodDetails
              .filter((d) => d.method === "fifty_thirty_twenty" && isFtt(d.details))
              .map((d) => {
                const det = d.details as Parameters<typeof isFtt>[0] & {
                  provisional: boolean;
                  groups: {
                    group: string;
                    label: string;
                    ratio: number;
                    amount: number;
                    currentAllocated: number;
                    gap: number;
                  }[];
                };
                return (
                  <div
                    key="ftt"
                    className="overflow-x-auto rounded-xl border border-border bg-card"
                    tabIndex={0}
                    role="region"
                    aria-label="Bảng 50/30/20"
                  >
                    <table className="w-full text-sm">
                      <caption className="p-2 text-left font-semibold">
                        50/30/20{" "}
                        {det.provisional
                          ? "· Dự kiến từ lương chưa nhận"
                          : "· Lương thực nhận đã ghi"}
                      </caption>
                      <thead className="bg-muted">
                        <tr>
                          <th scope="col" className="px-3 py-2 text-left">
                            Nhóm
                          </th>
                          <th scope="col" className="px-3 py-2 text-right">
                            Tỷ lệ (%)
                          </th>
                          <th scope="col" className="px-3 py-2 text-right">
                            Số tiền nhóm
                          </th>
                          <th scope="col" className="px-3 py-2 text-right">
                            Đang phân bổ
                          </th>
                          <th scope="col" className="px-3 py-2 text-right">
                            Chênh
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {det.groups.map((g) => (
                          <tr key={g.group} className="border-t border-border">
                            <th scope="row" className="px-3 py-1 text-left font-medium">
                              {g.label}
                            </th>
                            <td className="num px-3 py-1 text-right">{g.ratio}</td>
                            <td className="num px-3 py-1 text-right">{money.format(g.amount)}</td>
                            <td className="num px-3 py-1 text-right">
                              {money.format(g.currentAllocated)}
                            </td>
                            <td className="num px-3 py-1 text-right">
                              {money.format(g.gap, { sign: "always" })}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            {preview.rows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border p-4 text-sm">
                Không có thay đổi để áp dụng.
              </p>
            ) : (
              <>
                <div
                  className="hidden overflow-x-auto rounded-xl border border-border bg-card lg:block"
                  tabIndex={0}
                  role="region"
                  aria-label="Bảng xem trước"
                >
                  <table className="w-full text-sm" data-testid="template-rows">
                    <caption className="sr-only">Thay đổi theo danh mục hoặc quỹ</caption>
                    <thead className="bg-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 text-left font-semibold">
                          Danh mục hoặc quỹ
                        </th>
                        <th scope="col" className="px-3 py-2 text-left font-semibold">
                          Phương pháp đề xuất
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">
                          Trước
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">
                          Sau
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-semibold">
                          Chênh
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((r) => (
                        <tr
                          key={r.key}
                          className={cn(
                            "border-t border-border align-top",
                            r.status === "conflict" && "bg-warning-surface",
                          )}
                        >
                          <th scope="row" className="px-3 py-2 text-left font-medium">
                            {rowName(r)}
                            <span className="block type-caption font-normal text-muted-foreground">
                              {r.kind === "base_limit" ? "Hạn mức cơ bản" : "Giữ cho quỹ"}
                            </span>
                            {r.status === "conflict" ? (
                              <StatusPill tone="warn">Xung đột</StatusPill>
                            ) : r.status === "resolved" ? (
                              <StatusPill tone="info">Đã chọn</StatusPill>
                            ) : null}
                          </th>
                          <td className="px-3 py-2">
                            {r.status === "agreed" ? (
                              <span>
                                {r.contributors
                                  .map(
                                    (c) => `${METHOD_LABEL[c.method]} (${SOURCE_LABEL[c.source]})`,
                                  )
                                  .join(", ")}
                              </span>
                            ) : (
                              resolutionControls(r)
                            )}
                          </td>
                          <td className="num px-3 py-2 text-right">{money.format(r.before)}</td>
                          <td className="num px-3 py-2 text-right font-semibold">
                            {money.format(r.after)}
                          </td>
                          <td className="num px-3 py-2 text-right">
                            {money.format(r.delta, { sign: "always" })}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className="flex flex-col gap-2 lg:hidden" data-testid="template-cards">
                  {preview.rows.map((r) => (
                    <li
                      key={r.key}
                      className={cn(
                        "flex flex-col gap-2 rounded-xl border border-border bg-card p-3 text-sm",
                        r.status === "conflict" && "border-warning/60 bg-warning-surface",
                      )}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold">{rowName(r)}</p>
                          <p className="type-caption text-muted-foreground">
                            {r.kind === "base_limit" ? "Hạn mức cơ bản" : "Giữ cho quỹ"} ·{" "}
                            {r.contributors.map((c) => METHOD_LABEL[c.method]).join(", ")}
                          </p>
                          <p className="type-caption text-muted-foreground">
                            Nguồn:{" "}
                            {[...new Set(r.contributors.map((c) => SOURCE_LABEL[c.source]))].join(
                              ", ",
                            )}
                          </p>
                        </div>
                        {r.status === "conflict" ? (
                          <StatusPill tone="warn">Xung đột</StatusPill>
                        ) : r.status === "resolved" ? (
                          <StatusPill tone="info">Đã chọn</StatusPill>
                        ) : null}
                      </div>
                      {r.status !== "agreed" ? resolutionControls(r) : null}
                      <dl className="grid grid-cols-3 gap-2">
                        <div>
                          <dt className="type-caption text-muted-foreground">Trước</dt>
                          <dd className="num text-right">{money.format(r.before)}</dd>
                        </div>
                        <div>
                          <dt className="type-caption text-muted-foreground">Sau</dt>
                          <dd className="num text-right font-semibold">{money.format(r.after)}</dd>
                        </div>
                        <div>
                          <dt className="type-caption text-muted-foreground">Chênh lệch</dt>
                          <dd className="num text-right">
                            {money.format(r.delta, { sign: "always" })}
                          </dd>
                        </div>
                      </dl>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <FormError message={apply.formError} />
            {applied ? (
              <Notice
                tone="info"
                title={
                  applied.changedCount === 0
                    ? "Không có thay đổi để áp dụng."
                    : `Đã áp dụng mẫu. Tiền chưa phân bổ còn ${money.format(applied.unassignedAfter)}.`
                }
                action={
                  <Link href={budgetHref} className={linkClass}>
                    Về ngân sách kỳ này
                  </Link>
                }
              />
            ) : (
              <div className="flex flex-wrap items-center justify-end gap-2">
                {preview.conflictCount > 0 ? (
                  <p className="text-sm font-medium text-warning">
                    Giải quyết {preview.conflictCount} dòng xung đột trước khi áp dụng.
                  </p>
                ) : null}
                <Button
                  type="button"
                  onClick={() => setConfirm(true)}
                  disabled={!preview.canApply || closed || apply.pending}
                  data-testid="template-apply"
                >
                  {apply.pending ? "Đang áp dụng…" : "Áp dụng"}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Áp dụng thay đổi cho kỳ ${period.label}?`}
        cancelLabel="Quay lại"
        confirmLabel="Áp dụng"
        pendingLabel="Đang áp dụng…"
        pending={apply.pending}
        onConfirm={doApply}
      >
        {preview ? (
          <p className="num">
            Sẽ cập nhật {preview.changedCount} danh mục hoặc quỹ. Tiền chưa phân bổ còn{" "}
            {money.format(preview.unassignedAfter)}.
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}

function CustomAmount({ onPick, label }: { onPick: (amount: number) => void; label: string }) {
  const money = useMoney();
  const [v, setV] = useState("");
  return (
    <div className="mt-1 flex items-center gap-2">
      <MoneyInput
        aria-label={`Số khác cho ${label}`}
        placeholder="Số khác"
        value={v}
        onValueChange={setV}
        className="max-w-36"
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          const n = money.read(v);
          if (n !== null && n >= 0) onPick(n);
        }}
      >
        Dùng số này
      </Button>
    </div>
  );
}

/** UI2-6: nguồn thu dùng để xem trước, tách phần đã nhận và phần dự kiến. */
function IncomeBreakdown({ income }: { income: IncomeBasisVM }) {
  const money = useMoney();
  return (
    <div className="num flex flex-col gap-0.5 text-sm" data-testid="income-breakdown">
      <p>
        Nguồn thu dùng để xem trước{" "}
        <span className="font-semibold">{money.format(income.amount)}</span>
      </p>
      {income.received !== undefined && income.expected !== undefined ? (
        <p className="text-muted-foreground">
          Đã nhận {money.format(income.received)} · Dự kiến từ lương chưa nhận{" "}
          {money.format(income.expected)}
        </p>
      ) : (
        <p className="text-muted-foreground">{income.label}</p>
      )}
    </div>
  );
}
