"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { SavingsOverviewVM } from "@/contracts/savings";
import {
  COMPOUNDING_LABEL,
  COMPOUNDING_VALUES_UI,
  MATURITY_LABEL,
  MATURITY_VALUES_UI,
  TAX_KIND_LABEL,
  formatRatePercent,
  formatTerm,
} from "./labels-ui";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { DateInput } from "@/components/forms/date-input";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { formatDateFullVi, addMonths, type LocalDate } from "@/domain/dates";
import { parseMoneyInput } from "@/domain/money";
import { Collapsible, IntInput, RateInput, SavingsMoneyInput } from "./bits";
import {
  applyRateTable,
  draftEndDate,
  inputKey,
  parseDraft,
  type DraftErrors,
} from "./draft-model";
import { useSavings, type SavingsCalcActions } from "./savings-context";

function firstErrorFocus(errors: DraftErrors) {
  const first = Object.keys(errors)[0];
  if (!first) return;
  const el = document.querySelector<HTMLElement>(`[data-field="${first}"]`);
  el?.focus();
}

/** Lịch góp xem trước: số lần, gốc, ngày đầu/cuối, ghi chú ngày cuối tháng. */
function SchedulePreview() {
  const { draft, currency, money } = useSavings();
  const end = draftEndDate(draft);
  const h = Number(draft.horizonMonths);
  const initial = parseMoneyInput(draft.initialDeposit, currency);
  const monthly = parseMoneyInput(draft.monthlyDeposit, currency);
  if (!end || !initial.ok || !monthly.ok) {
    return (
      <p className="text-sm text-muted-foreground">Nhập số tiền và tầm nhìn để xem lịch góp.</p>
    );
  }
  const dates =
    monthly.value > 0
      ? Array.from({ length: h }, (_, k) => addMonths(draft.startDate as LocalDate, k))
      : [];
  const total = initial.value + monthly.value * h;
  const clamped = dates.some((d) => Number(d.slice(8)) !== Number(draft.startDate.slice(8)));
  if (initial.value === 0 && monthly.value === 0) {
    return (
      <p className="text-sm font-medium">Nhập số tiền ban đầu hoặc số góp mỗi tháng để bắt đầu.</p>
    );
  }
  return (
    <div className="flex flex-col gap-1 text-sm" data-testid="schedule-preview">
      <p className="font-semibold">
        {dates.length > 0 ? `${dates.length} lần góp` : "Không có góp hằng tháng"} · Gốc{" "}
        <span className="num">{money(total)}</span>
      </p>
      {dates.length > 0 ? (
        <p className="text-muted-foreground">
          {dates.length} lần, từ {formatDateFullVi(dates[0]!)} đến {formatDateFullVi(dates.at(-1)!)}
          . Tổng tiền góp {money(total)}.
        </p>
      ) : null}
      {initial.value > 0 && dates.length > 0 ? (
        <p className="text-muted-foreground">
          Ngày {formatDateFullVi(draft.startDate as LocalDate)} có cả tiền ban đầu và khoản góp thứ
          nhất.
        </p>
      ) : null}
      {clamped ? (
        <p className="text-muted-foreground">
          Tháng này có ít ngày hơn. Khoản góp chuyển sang ngày cuối tháng.
        </p>
      ) : null}
      <p className="text-muted-foreground">Tính tới ngày {formatDateFullVi(end)}</p>
    </div>
  );
}

export function CalculatorView({
  overview,
  actions,
}: {
  overview: SavingsOverviewVM;
  actions: SavingsCalcActions;
}) {
  const router = useRouter();
  const { draft, setDraft, setResult, result, stale, currency, money } = useSavings();
  const [errors, setErrors] = useState<DraftErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set =
    <K extends keyof typeof draft>(key: K) =>
    (value: (typeof draft)[K]) =>
      setDraft((d) => ({ ...d, [key]: value }));
  const err = (k: string) => errors[k];
  const table = overview.rateTables.find((t) => t.id === draft.rateTableId) ?? null;
  const end = draftEndDate(draft);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const parsed = parseDraft(draft, currency);
    setErrors(parsed.errors);
    setFormError(null);
    if (!parsed.input) {
      setTimeout(() => firstErrorFocus(parsed.errors), 0);
      return;
    }
    const input = parsed.input;
    start(async () => {
      const res = await actions.calculate(input);
      if (!res.ok) {
        const fe: DraftErrors = {};
        for (const [k, v] of Object.entries(res.error.fieldErrors ?? {})) if (v[0]) fe[k] = v[0];
        setErrors(fe);
        setFormError(
          res.error.message === "Dữ liệu chưa hợp lệ"
            ? "Chưa tính được với dữ liệu hiện tại. Kiểm tra trường được đánh dấu."
            : res.error.message,
        );
        setTimeout(() => firstErrorFocus(fe), 0);
        return;
      }
      setResult(res.data, inputKey(input));
      router.push("/tiet-kiem/so-sanh");
    });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]"
      aria-label="Máy tính lãi tiết kiệm"
    >
      <div className="flex min-w-0 flex-col gap-4">
        {result && stale ? (
          <Notice tone="warning" title="Cần tính lại">
            Đầu vào đã thay đổi. Tính lại để xem kết quả mới.
          </Notice>
        ) : null}
        <section
          className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:p-5"
          aria-label="Dòng góp"
        >
          <h2 className="text-block font-[650] sm:col-span-2">Dòng góp</h2>
          <Field
            label={`Số tiền ban đầu (${currency})`}
            error={err("initialDeposit")}
            hint={`Có thể là ${money(0)}.`}
          >
            {(p) => (
              <SavingsMoneyInput
                currency={currency}
                {...p}
                data-field="initialDeposit"
                value={draft.initialDeposit}
                onValueChange={set("initialDeposit")}
                placeholder="Ví dụ: 100000"
              />
            )}
          </Field>
          <Field
            label="Ngày gửi ban đầu"
            error={err("startDate")}
            hint="Ngày Tokyo. Các lần góp cùng ngày mỗi tháng."
          >
            {(p) => (
              <DateInput
                {...p}
                data-field="startDate"
                value={draft.startDate}
                onValueChange={set("startDate")}
              />
            )}
          </Field>
          <Field
            label={`Số góp mỗi tháng (${currency})`}
            error={err("monthlyDeposit")}
            hint="Nhập số nguyên yên."
          >
            {(p) => (
              <SavingsMoneyInput
                currency={currency}
                {...p}
                data-field="monthlyDeposit"
                value={draft.monthlyDeposit}
                onValueChange={set("monthlyDeposit")}
                placeholder="Ví dụ: 25000"
              />
            )}
          </Field>
          <Field
            label="Tầm nhìn (tháng)"
            error={err("horizonMonths")}
            hint={end ? `Tính tới ngày ${formatDateFullVi(end)}` : "Từ 1 đến 600 tháng."}
          >
            {(p) => (
              <IntInput
                {...p}
                data-field="horizonMonths"
                value={draft.horizonMonths}
                onValueChange={set("horizonMonths")}
                suffix="tháng"
              />
            )}
          </Field>
        </section>

        <section
          className="grid gap-4 rounded-xl border border-border bg-card p-4 sm:grid-cols-2 lg:p-5"
          aria-label="Bảng lãi và kỳ hạn"
        >
          <h2 className="text-block font-[650] sm:col-span-2">Bảng lãi và kỳ hạn</h2>
          <Field
            label="Chọn từ bảng lãi suất"
            className="sm:col-span-2"
            hint={
              table
                ? `${table.label} · ghi ngày ${formatDateFullVi(table.recordedOn)}`
                : "Hoặc nhập lãi suất trực tiếp bên dưới."
            }
          >
            {(p) => (
              <NativeSelect
                {...p}
                value={draft.rateTableId ? `${draft.rateTableId}:${draft.termMonths}` : ""}
                onChange={(e) => {
                  const v = e.target.value;
                  if (!v) {
                    setDraft((d) => ({ ...d, rateTableId: null, termRates: [] }));
                    return;
                  }
                  const [id, term] = v.split(":");
                  const t = overview.rateTables.find((x) => x.id === id);
                  if (t) setDraft((d) => applyRateTable(d, t, Number(term)));
                }}
              >
                <option value="">Nhập lãi suất trực tiếp</option>
                {overview.rateTables.map((t) => (
                  <optgroup key={t.id} label={t.label}>
                    {t.rows.map((r) => (
                      <option key={r.id} value={`${t.id}:${r.termMonths}`}>
                        {t.productName} · {r.termLabel} · {r.rateLabel}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            label="Kỳ hạn (tháng)"
            error={err("product.termMonths")}
            hint={
              draft.termMonths && /^\d+$/.test(draft.termMonths)
                ? formatTerm(Number(draft.termMonths))
                : undefined
            }
          >
            {(p) => (
              <IntInput
                {...p}
                data-field="product.termMonths"
                value={draft.termMonths}
                onValueChange={(v) => setDraft((d) => ({ ...d, termMonths: v, rateTableId: null }))}
                suffix="tháng"
              />
            )}
          </Field>
          <Field
            label="Lãi suất năm (%)"
            error={err("product.ratePpm")}
            hint="Lãi suất 0 là hợp lệ."
          >
            {(p) => (
              <RateInput
                {...p}
                data-field="product.ratePpm"
                value={draft.rate}
                onValueChange={(v) => setDraft((d) => ({ ...d, rate: v, rateTableId: null }))}
                placeholder="0,300"
              />
            )}
          </Field>
          <Field
            label="Lãi không kỳ hạn (%)"
            error={err("product.ordinaryRatePpm")}
            hint="Để trống nếu chưa biết (khác 0)."
          >
            {(p) => (
              <RateInput
                {...p}
                data-field="product.ordinaryRatePpm"
                value={draft.ordinaryRate}
                onValueChange={set("ordinaryRate")}
                placeholder="0,100"
              />
            )}
          </Field>
          <Field
            label="Lãi rút trước hạn (%)"
            error={err("product.earlyWithdrawalRatePpm")}
            hint="Để trống: tạm dùng lãi không kỳ hạn (có nhãn)."
          >
            {(p) => (
              <RateInput
                {...p}
                data-field="product.earlyWithdrawalRatePpm"
                value={draft.earlyRate}
                onValueChange={set("earlyRate")}
              />
            )}
          </Field>
          <label className="flex min-h-11 items-center gap-2 text-sm sm:col-span-2">
            <input
              type="checkbox"
              className="size-5"
              checked={draft.autoFitTerm}
              onChange={(e) => set("autoFitTerm")(e.target.checked)}
            />
            Tự tìm kỳ phù hợp (chỉ dùng kỳ trong bảng lãi đáo hạn trước ngày xem)
          </label>
          {draft.termRates.length > 0 ? (
            <p className="text-caption text-muted-foreground sm:col-span-2">
              Kỳ khác trong bảng:{" "}
              {draft.termRates
                .map((t) => `${formatTerm(t.termMonths)} ${formatRatePercent(t.ratePpm)}`)
                .join(" · ")}
            </p>
          ) : null}
        </section>

        <Collapsible title="Thuế, cách trả lãi và đáo hạn" testId="tax-section">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Hồ sơ thuế"
              hint="Nhật: 15,315% quốc gia + 5% địa phương, làm tròn xuống riêng từng phần."
            >
              {(p) => (
                <NativeSelect
                  {...p}
                  value={draft.taxKind}
                  onChange={(e) => set("taxKind")(e.target.value as typeof draft.taxKind)}
                >
                  {(["japan", "exempt", "custom"] as const).map((k) => (
                    <option key={k} value={k}>
                      {TAX_KIND_LABEL[k]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {draft.taxKind === "custom" ? (
              <Field label="Thuế suất tùy chỉnh (%)" error={err("tax.customRatePpm")}>
                {(p) => (
                  <RateInput
                    {...p}
                    data-field="tax.customRatePpm"
                    value={draft.customTax}
                    onValueChange={set("customTax")}
                  />
                )}
              </Field>
            ) : (
              <span className="hidden sm:block" />
            )}
            <Field label="Cách tính lãi">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={draft.compounding}
                  onChange={(e) => set("compounding")(e.target.value as typeof draft.compounding)}
                >
                  {COMPOUNDING_VALUES_UI.map((k) => (
                    <option key={k} value={k}>
                      {COMPOUNDING_LABEL[k]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field
              label="Trả lãi giữa kỳ mỗi (tháng)"
              error={err("product.interimPayoutMonths")}
              hint="Không bắt buộc. Chỉ với lãi đơn."
            >
              {(p) => (
                <IntInput
                  {...p}
                  data-field="product.interimPayoutMonths"
                  value={draft.interimPayoutMonths}
                  onValueChange={set("interimPayoutMonths")}
                  suffix="tháng"
                />
              )}
            </Field>
            <Field label="Khi đáo hạn" hint="Giả định lãi suất giữ nguyên khi tái tục.">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={draft.onMaturity}
                  onChange={(e) => set("onMaturity")(e.target.value as typeof draft.onMaturity)}
                >
                  {MATURITY_VALUES_UI.map((k) => (
                    <option key={k} value={k}>
                      {MATURITY_LABEL[k]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field label="Gửi góp vào một sổ">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={draft.singleBookMode}
                  onChange={(e) =>
                    set("singleBookMode")(e.target.value as typeof draft.singleBookMode)
                  }
                >
                  <option value="common_end">Chung ngày kết thúc</option>
                  <option value="per_contribution">Mỗi lần góp có kỳ riêng</option>
                </NativeSelect>
              )}
            </Field>
            <Field
              label={`Đơn vị gốc tính lãi (${currency === "VND" ? "₫" : "¥"})`}
              error={err("product.interestBaseUnit")}
              hint={`Mặc định ${money(1)}.`}
            >
              {(p) => (
                <IntInput
                  {...p}
                  data-field="product.interestBaseUnit"
                  value={draft.interestBaseUnit}
                  onValueChange={set("interestBaseUnit")}
                />
              )}
            </Field>
          </div>
        </Collapsible>

        <Collapsible title="Nhu cầu rút tiền (không bắt buộc)" testId="need-section">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Số tiền cần rút (${currency})`} error={err("need.amount")}>
              {(p) => (
                <SavingsMoneyInput
                  currency={currency}
                  {...p}
                  data-field="need.amount"
                  value={draft.needAmount}
                  onValueChange={set("needAmount")}
                />
              )}
            </Field>
            <Field
              label="Ngày cần tiền"
              error={err("need.date")}
              hint="Trong khoảng mô phỏng, có thể chọn đúng ngày xem kết quả."
            >
              {(p) => (
                <DateInput
                  {...p}
                  data-field="need.date"
                  value={draft.needDate}
                  onValueChange={set("needDate")}
                />
              )}
            </Field>
            <Field
              label="Xem rút trước hạn vào ngày"
              error={err("earlyWithdrawalDate")}
              className="sm:col-span-2"
            >
              {(p) => (
                <DateInput
                  {...p}
                  data-field="earlyWithdrawalDate"
                  value={draft.earlyWithdrawalDate}
                  onValueChange={set("earlyWithdrawalDate")}
                />
              )}
            </Field>
          </div>
        </Collapsible>

        <Collapsible title="Giả định thêm: mục tiêu, lãi thấp/cao, lạm phát" testId="extra-section">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={`Mục tiêu (${currency})`}
              error={err("target")}
              hint="Không bắt buộc. Dùng để báo khi chưa đạt."
            >
              {(p) => (
                <SavingsMoneyInput
                  currency={currency}
                  {...p}
                  data-field="target"
                  value={draft.target}
                  onValueChange={set("target")}
                />
              )}
            </Field>
            <Field label="Lạm phát giả định (%/năm)" error={err("inflationPpm")}>
              {(p) => (
                <RateInput
                  {...p}
                  data-field="inflationPpm"
                  value={draft.inflation}
                  onValueChange={set("inflation")}
                />
              )}
            </Field>
            <Field label="Lãi kịch bản thấp (%)" error={err("rateScenarios.lowPpm")}>
              {(p) => (
                <RateInput
                  {...p}
                  data-field="rateScenarios.lowPpm"
                  value={draft.lowRate}
                  onValueChange={set("lowRate")}
                />
              )}
            </Field>
            <Field label="Lãi kịch bản cao (%)" error={err("rateScenarios.highPpm")}>
              {(p) => (
                <RateInput
                  {...p}
                  data-field="rateScenarios.highPpm"
                  value={draft.highRate}
                  onValueChange={set("highRate")}
                />
              )}
            </Field>
          </div>
        </Collapsible>
      </div>

      <aside
        className="flex flex-col gap-3 lg:sticky lg:top-4 lg:self-start"
        aria-label="Lịch góp xem trước"
      >
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-block font-[650]">Lịch góp xem trước</h2>
          <SchedulePreview />
          <FormError message={formError} />
          <Button type="submit" size="lg" disabled={pending} className="min-h-11">
            {pending ? "Đang tính lãi…" : "Tính và so sánh"}
          </Button>
          {result ? (
            <Link
              href="/tiet-kiem/so-sanh"
              className="text-sm font-medium text-primary underline-offset-4 hover:underline"
            >
              Xem kết quả gần nhất
            </Link>
          ) : null}
        </section>
      </aside>
    </form>
  );
}
