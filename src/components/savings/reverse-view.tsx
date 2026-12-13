"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { SavingsCalcInput, SavingsOverviewVM, SavingsSolveVM } from "@/contracts/savings";
import { formatTerm, STRATEGY_LABEL } from "@/contracts/savings/labels";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { addMonths, formatDateFullVi, isBusinessDate, type LocalDate } from "@/domain/dates";
import { MoneyInput } from "@/components/forms/money-input";
import { parseMoneyInput } from "@/domain/money";
import { Collapsible, IntInput, moneyFor, SuggestionList } from "./bits";
import { inputKey, parseDraft, type DraftErrors, type SavingsDraft } from "./draft-model";
import { SaveScenarioDialog, type SaveScenarioAction } from "./save-scenario-dialog";
import { useSavings, type SavingsCalcActions } from "./savings-context";

/** Số tháng nguyên lớn nhất H với addMonths(start, H) ≤ hạn. */
function monthsUntil(start: LocalDate, deadline: LocalDate): number {
  let h = 0;
  while (h < 600 && addMonths(start, h + 1) <= deadline) h++;
  return h;
}

function cleanForSolve(d: SavingsDraft, horizon: string, monthly: string): SavingsDraft {
  return {
    ...d,
    horizonMonths: horizon,
    horizonKind: "months",
    monthlyDeposit: monthly,
    needAmount: "",
    needDate: "",
    earlyWithdrawalDate: "",
    inflation: "",
    lowRate: "",
    highRate: "",
    target: "",
  };
}

export function ReverseView({
  overview,
  actions,
}: {
  overview: SavingsOverviewVM;
  actions: SavingsCalcActions & { save: SaveScenarioAction };
}) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const mode = search.get("che-do") === "thoi-gian" ? "months" : "monthly";
  const { draft, setDraft, replaceDraft, setResult, currency, money } = useSavings();
  const formatYen = money;
  const [goalBasis, setGoalBasis] = useState<"full" | "remaining">("full");
  const [maxMonths, setMaxMonths] = useState("240");
  const [vm, setVm] = useState<SavingsSolveVM | null>(null);
  const resultMoney = moneyFor(vm?.currency ?? currency);
  const [errors, setErrors] = useState<DraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [saveOpen, setSaveOpen] = useState(false);
  const goal = overview.goals.find((g) => g.id === draft.goalId) ?? null;
  const linkedGoal = search.get("quy");
  const appliedLink = useRef(false);

  function setMode(m: "monthly" | "months") {
    const sp = new URLSearchParams(search.toString());
    if (m === "months") sp.set("che-do", "thoi-gian");
    else sp.delete("che-do");
    router.replace(`${pathname}${sp.size ? `?${sp}` : ""}`);
    setVm(null);
  }

  function applyGoal(id: string, basis: "full" | "remaining") {
    const g = overview.goals.find((x) => x.id === id);
    if (!g) {
      setDraft((d) => ({ ...d, goalId: null }));
      return;
    }
    setDraft((d) => {
      const next: SavingsDraft = { ...d, goalId: g.id };
      if (basis === "remaining") {
        next.target = String(g.remainingToTarget);
        next.initialDeposit = "0";
      } else if (g.targetAmount !== null) {
        next.target = String(g.targetAmount);
        next.initialDeposit = String(g.held);
      }
      if (g.targetDate && isBusinessDate(d.startDate) && g.targetDate > d.startDate) {
        next.horizonMonths = String(
          Math.max(1, monthsUntil(d.startDate as LocalDate, g.targetDate)),
        );
      }
      return next;
    });
  }

  // Liên kết từ Quỹ mục tiêu: /tiet-kiem/tinh-nguoc?quy=<id> dùng mục tiêu của quỹ làm T.
  useEffect(() => {
    if (appliedLink.current || !linkedGoal) return;
    appliedLink.current = true;
    if (overview.goals.some((g) => g.id === linkedGoal)) applyGoal(linkedGoal, "full");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ áp một lần khi mở từ quỹ
  }, [linkedGoal]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: DraftErrors = {};
    const t = parseMoneyInput(draft.target, currency);
    if (!t.ok || t.value <= 0) errs.target = `Nhập mục tiêu lớn hơn ${formatYen(0)}.`;
    const parsed = parseDraft(
      cleanForSolve(
        draft,
        mode === "monthly" ? draft.horizonMonths : "1",
        mode === "monthly" ? "0" : draft.monthlyDeposit,
      ),
      currency,
      true,
    );
    Object.assign(errs, parsed.errors);
    const max = Number(maxMonths);
    if (mode === "months" && (!/^\d+$/.test(maxMonths) || max < 1 || max > 600))
      errs.maxMonths = "Nhập số tháng từ 1 đến 600.";
    setErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length > 0 || !parsed.input || !t.ok) return;
    const { monthlyDeposit, horizonMonths, ...base } = parsed.input;
    start(async () => {
      const res = await actions.solve(
        mode === "monthly"
          ? { mode: "monthly", target: t.value, horizonMonths, base }
          : { mode: "months", target: t.value, monthlyDeposit, maxMonths: max, base },
      );
      if (!res.ok) {
        const fe: DraftErrors = {};
        for (const [k, v] of Object.entries(res.error.fieldErrors ?? {}))
          if (v[0]) fe[k.replace(/^base\./, "")] = v[0];
        setErrors(fe);
        setFormError(
          res.error.message === "Dữ liệu chưa hợp lệ"
            ? "Chưa tính được với dữ liệu hiện tại. Kiểm tra trường được đánh dấu."
            : res.error.message,
        );
        return;
      }
      setVm(res.data);
    });
  }

  function draftForResult(row: SavingsSolveVM["rows"][number]): SavingsDraft {
    return {
      ...draft,
      monthlyDeposit:
        row.monthlyDeposit !== null ? String(row.monthlyDeposit) : draft.monthlyDeposit,
      horizonMonths: row.months ? String(row.months) : draft.horizonMonths,
      horizonKind: "months",
      selected: row.key,
    };
  }

  function checkOnCalculator(row: SavingsSolveVM["rows"][number]) {
    replaceDraft(draftForResult(row));
    router.push("/tiet-kiem");
  }

  function compareLiquidity(row: SavingsSolveVM["rows"][number]) {
    const next = draftForResult(row);
    const { input } = parseDraft(next, currency);
    if (!input) {
      replaceDraft(next);
      router.push("/tiet-kiem#ngay-can-tien");
      return;
    }
    start(async () => {
      const response = await actions.calculate(input);
      if (!response.ok) {
        setFormError(response.error.message);
        return;
      }
      replaceDraft(next);
      setResult(response.data, inputKey(input));
      router.push("/tiet-kiem/so-sanh#so-rut-duoc");
    });
  }

  const found = vm?.rows.filter((r) => r.status === "found" && r.key !== "lump_sum") ?? [];
  const bestRow =
    mode === "monthly"
      ? [...found].sort((a, b) => (a.monthlyDeposit ?? 0) - (b.monthlyDeposit ?? 0))[0]
      : [...found].sort((a, b) => (a.months ?? 0) - (b.months ?? 0))[0];
  let saveInput: SavingsCalcInput | null = null;
  if (bestRow) {
    saveInput = parseDraft(
      {
        ...draft,
        monthlyDeposit: String(bestRow.monthlyDeposit ?? 0),
        horizonMonths: String(bestRow.months ?? draft.horizonMonths),
        horizonKind: "months",
        needAmount: "",
        needDate: "",
        earlyWithdrawalDate: "",
        selected: bestRow.key,
      },
      currency,
    ).input;
  }
  const productSummary = `${formatTerm(Number(draft.termMonths) || 1)} · ${draft.rate || "0"}%/năm · không kỳ hạn ${draft.ordinaryRate ? `${draft.ordinaryRate}%` : "chưa nhập"}`;

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Chọn cách tính" className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={mode === "monthly" ? "default" : "outline"}
          aria-pressed={mode === "monthly"}
          onClick={() => setMode("monthly")}
        >
          Cần góp mỗi tháng
        </Button>
        <Button
          type="button"
          variant={mode === "months" ? "default" : "outline"}
          aria-pressed={mode === "months"}
          onClick={() => setMode("months")}
        >
          Cần bao lâu
        </Button>
      </div>

      <form onSubmit={submit} noValidate className="flex flex-col gap-4" aria-label="Tính ngược">
        <section className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:p-5">
          <h2 className="text-block font-[650] sm:col-span-2">Mục tiêu</h2>
          <Field
            label="Dùng mục tiêu của quỹ"
            hint={
              overview.goals.length === 0
                ? "Chưa có quỹ mục tiêu. Bạn vẫn có thể nhập mục tiêu trực tiếp."
                : undefined
            }
          >
            {(p) => (
              <NativeSelect
                {...p}
                value={draft.goalId ?? ""}
                onChange={(e) => applyGoal(e.target.value, goalBasis)}
              >
                <option value="">Không dùng quỹ</option>
                {overview.goals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                    {g.targetAmount ? ` · ${formatYen(g.targetAmount)}` : ""}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          {goal ? (
            <fieldset className="flex flex-col gap-1 text-sm">
              <legend className="mb-1 font-medium">Nguồn quỹ</legend>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="goal-basis"
                  className="size-5"
                  checked={goalBasis === "full"}
                  onChange={() => {
                    setGoalBasis("full");
                    applyGoal(goal.id, "full");
                  }}
                />
                Tính trên toàn mục tiêu (số đã dành {formatYen(goal.held)} làm tiền ban đầu)
              </label>
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="radio"
                  name="goal-basis"
                  className="size-5"
                  checked={goalBasis === "remaining"}
                  onChange={() => {
                    setGoalBasis("remaining");
                    applyGoal(goal.id, "remaining");
                  }}
                />
                Tính phần còn thiếu ({formatYen(goal.remainingToTarget)}, bắt đầu với {formatYen(0)}
                )
              </label>
              {!goal.targetDate ? (
                <p className="text-muted-foreground">
                  Quỹ chưa có hạn. Chọn ngày mục tiêu hoặc dùng Cần bao lâu.
                </p>
              ) : null}
            </fieldset>
          ) : (
            <span className="hidden sm:block" />
          )}
          <Field label={`Mục tiêu (${currency})`} error={errors.target}>
            {(p) => (
              <MoneyInput
                {...p}
                value={draft.target}
                onValueChange={(v) => setDraft((d) => ({ ...d, target: v }))}
              />
            )}
          </Field>
          <Field label={`Số tiền ban đầu (${currency})`} error={errors.initialDeposit}>
            {(p) => (
              <MoneyInput
                {...p}
                value={draft.initialDeposit}
                onValueChange={(v) => setDraft((d) => ({ ...d, initialDeposit: v }))}
              />
            )}
          </Field>
          {mode === "monthly" ? (
            <Field
              label="Hạn mục tiêu (tháng)"
              error={errors.horizonMonths}
              hint={
                isBusinessDate(draft.startDate) &&
                /^\d+$/.test(draft.horizonMonths) &&
                Number(draft.horizonMonths) >= 1 &&
                Number(draft.horizonMonths) <= 600
                  ? `Hạn mục tiêu ${formatDateFullVi(addMonths(draft.startDate as LocalDate, Number(draft.horizonMonths)))}`
                  : undefined
              }
            >
              {(p) => (
                <IntInput
                  {...p}
                  value={draft.horizonMonths}
                  onValueChange={(v) => setDraft((d) => ({ ...d, horizonMonths: v }))}
                  suffix="tháng"
                />
              )}
            </Field>
          ) : (
            <>
              <Field label={`Mức góp mỗi tháng (${currency})`} error={errors.monthlyDeposit}>
                {(p) => (
                  <MoneyInput
                    {...p}
                    value={draft.monthlyDeposit}
                    onValueChange={(v) => setDraft((d) => ({ ...d, monthlyDeposit: v }))}
                  />
                )}
              </Field>
              <Field label="Xét tối đa (tháng)" error={errors.maxMonths}>
                {(p) => (
                  <IntInput {...p} value={maxMonths} onValueChange={setMaxMonths} suffix="tháng" />
                )}
              </Field>
            </>
          )}
        </section>
        <Collapsible title="Giả định tính lãi">
          <p className="text-sm">
            {productSummary} · Thuế theo hồ sơ đã chọn. Mục tiêu trong lần tính này đo bằng tổng
            cuối sau thuế.
          </p>
          <Link
            href="/tiet-kiem"
            className="mt-2 inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Sửa kỳ hạn, lãi suất và thuế ở Máy tính
          </Link>
        </Collapsible>
        <FormError message={formError} />
        <div>
          <Button type="submit" disabled={pending}>
            {pending
              ? mode === "monthly"
                ? "Đang tìm mức góp…"
                : "Đang tính mốc đạt mục tiêu…"
              : mode === "monthly"
                ? "Tính mức góp"
                : "Tính thời gian"}
          </Button>
        </div>
      </form>

      {vm ? (
        <section
          aria-label="Kết quả tính ngược"
          className="flex flex-col gap-3"
          data-testid="reverse-result"
        >
          <h2 className="text-block font-[650]">Kết quả</h2>
          <p className="text-sm text-muted-foreground">Mục tiêu đo bằng tổng cuối sau thuế.</p>
          {bestRow ? (
            <Button
              type="button"
              variant="link"
              className="self-start px-0"
              onClick={() => compareLiquidity(bestRow)}
              disabled={pending}
            >
              Xem số rút được vào ngày cần
            </Button>
          ) : null}
          {vm.reachedAtStart ? (
            <Notice tone="info" title="Đã đạt ở ngày bắt đầu">
              Đã đủ ngay ngày bắt đầu. Mức góp {resultMoney(0)}.
            </Notice>
          ) : null}
          <SuggestionList suggestions={vm.suggestions} title="Cảnh báo" />
          <ul className="flex flex-col gap-2">
            {vm.rows.map((r) => (
              <li
                key={r.key}
                className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4"
                data-testid={`solve-${r.key}`}
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="font-semibold">{r.label}</h3>
                  <span className="text-sm text-muted-foreground">{r.statusLabel}</span>
                </div>
                {r.status === "found" ||
                r.status === "reached_without_monthly" ||
                r.status === "reached_at_start" ? (
                  <>
                    <p className="num text-lg font-semibold">
                      {mode === "monthly"
                        ? `Cần ${resultMoney(r.monthlyDeposit ?? 0)}/tháng với ${r.depositCount ?? 0} lần góp.`
                        : `Đạt mục tiêu sau ${r.months ?? 0} tháng · ${r.reachDate ? formatDateFullVi(r.reachDate) : ""}`}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {r.reachDate
                        ? `Đạt ${resultMoney(vm.target)} vào ${formatDateFullVi(r.reachDate)}. `
                        : ""}
                      {r.finalTotal !== null
                        ? `Tổng dự kiến khi đạt: ${resultMoney(r.finalTotal)}.`
                        : ""}
                    </p>
                    {r.finalTotalBelow !== null && r.monthlyDeposit !== null ? (
                      <details className="text-sm">
                        <summary className="min-h-11 cursor-pointer py-2 font-medium">
                          Xem cách kiểm lại
                        </summary>
                        <p className="text-muted-foreground">
                          Góp {resultMoney(r.monthlyDeposit - 1)}/tháng chỉ đạt{" "}
                          {resultMoney(r.finalTotalBelow)}, thấp hơn mục tiêu. Vì vậy{" "}
                          {resultMoney(r.monthlyDeposit)} là mức nhỏ nhất theo mô phỏng số nguyên.
                        </p>
                      </details>
                    ) : null}
                    {r.key !== "lump_sum" ? (
                      <div>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => checkOnCalculator(r)}
                        >
                          Kiểm lại bằng máy tính
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="text-sm">{r.message ?? r.statusLabel}</p>
                )}
              </li>
            ))}
          </ul>
          {saveInput ? (
            <div>
              <Button type="button" onClick={() => setSaveOpen(true)}>
                Lưu kịch bản
              </Button>
              <SaveScenarioDialog
                open={saveOpen}
                onOpenChange={setSaveOpen}
                calc={saveInput}
                computedCurrency={vm.currency}
                goals={overview.goals}
                defaultGoalId={draft.goalId}
                save={actions.save}
                summary={`${STRATEGY_LABEL[bestRow!.key]} · ${resultMoney(bestRow!.monthlyDeposit ?? 0)}/tháng · mục tiêu ${resultMoney(vm.target)}`}
              />
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
