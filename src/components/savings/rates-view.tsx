"use client";

import { showCurrencyChanged } from "@/hooks/use-action-form";

import { useMoneyEpoch } from "@/components/providers/currency-provider";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type {
  CompoundingValue,
  MaturityValue,
  SavingsOverviewVM,
  SavingsRateTableVM,
  UpsertRateTableInput,
} from "@/contracts/savings";
import {
  COMPOUNDING_LABEL,
  COMPOUNDING_VALUES_UI,
  MATURITY_LABEL,
  MATURITY_VALUES_UI,
  formatTerm,
  parsePercentToPpm,
  ppmToInput,
} from "./labels-ui";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { DateInput } from "@/components/forms/date-input";
import { Field, FormError, NativeSelect } from "@/components/forms/field";
import { EmptyState } from "@/components/states/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDateFullVi, isBusinessDate } from "@/domain/dates";
import { Collapsible, IntInput, RateInput } from "./bits";
import { applyRateTable } from "./draft-model";
import { useSavings } from "./savings-context";

export interface RateActions {
  upsert: (input: UpsertRateTableInput) => Promise<Result<SavingsRateTableVM>>;
  remove: (input: { id: string }) => Promise<Result<{ id: string }>>;
}

interface RowDraft {
  termMonths: string;
  rate: string;
  compounding: CompoundingValue;
  interim: string;
  onMaturity: MaturityValue;
}

const emptyRow = (): RowDraft => ({
  termMonths: "",
  rate: "",
  compounding: "none",
  interim: "",
  onMaturity: "to_ordinary",
});

function RateTableEditor({
  open,
  onOpenChange,
  table,
  today,
  upsert,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  table: SavingsRateTableVM | null;
  today: string;
  upsert: RateActions["upsert"];
}) {
  const router = useRouter();
  const init = () => ({
    institution: table?.institution ?? "",
    productName: table?.productName ?? "",
    recordedOn: table?.recordedOn ?? today,
    source: table?.source ?? "",
    ordinary: ppmToInput(table?.ordinaryRatePpm ?? null),
    early: ppmToInput(table?.earlyWithdrawalRatePpm ?? null),
    unit: String(table?.interestBaseUnit ?? 1),
    rows: table
      ? table.rows.map((r) => ({
          termMonths: String(r.termMonths),
          rate: ppmToInput(r.ratePpm),
          compounding: r.compounding,
          interim: r.interimPayoutMonths ? String(r.interimPayoutMonths) : "",
          onMaturity: r.onMaturity,
        }))
      : [emptyRow()],
  });
  const [f, setF] = useState(init);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const moneyEpoch = useMoneyEpoch();
  const [pending, start] = useTransition();

  function change(o: boolean) {
    if (o) {
      setF(init());
      setErrors({});
      setFormError(null);
    }
    onOpenChange(o);
  }
  const setRow = (i: number, patch: Partial<RowDraft>) =>
    setF((x) => ({ ...x, rows: x.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) }));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!f.institution.trim()) errs.institution = "Không được để trống";
    if (!f.productName.trim()) errs.productName = "Nhập tên sản phẩm.";
    if (!isBusinessDate(f.recordedOn)) errs.recordedOn = "Nhập ngày theo dd/mm/yyyy.";
    const ordinary = parsePercentToPpm(f.ordinary);
    if (ordinary === undefined)
      errs.ordinaryRatePpm = "Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy.";
    const early = parsePercentToPpm(f.early);
    if (early === undefined)
      errs.earlyWithdrawalRatePpm = "Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy.";
    const seen = new Set<number>();
    const rows = f.rows.map((r, i) => {
      const term = /^\d+$/.test(r.termMonths.trim()) ? Number(r.termMonths) : NaN;
      if (!(term >= 1 && term <= 120)) errs[`rows.${i}.termMonths`] = "Nhập kỳ hạn lớn hơn 0.";
      else if (seen.has(term))
        errs[`rows.${i}.termMonths`] =
          "Kỳ hạn này đã có trong bảng. Chỉnh dòng hiện có hoặc tạo bảng khác.";
      seen.add(term);
      const rate = parsePercentToPpm(r.rate);
      if (rate === undefined || rate === null)
        errs[`rows.${i}.ratePpm`] =
          rate === null
            ? "Mức này chưa được nhập."
            : "Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy.";
      let interim: number | null = null;
      if (r.interim.trim()) {
        interim = Number(r.interim);
        if (!/^\d+$/.test(r.interim.trim()) || interim < 1 || interim > 120)
          errs[`rows.${i}.interimPayoutMonths`] = "Nhập kỳ hạn lớn hơn 0.";
        else if (r.compounding !== "none")
          errs[`rows.${i}.interimPayoutMonths`] = "Trả lãi giữa kỳ chỉ dùng với lãi đơn.";
      }
      return {
        termMonths: term,
        ratePpm: rate ?? 0,
        compounding: r.compounding,
        interimPayoutMonths: interim,
        onMaturity: r.onMaturity,
      };
    });
    if (rows.length === 0) errs.rows = "Thêm ít nhất một kỳ hạn.";
    setErrors(errs);
    setFormError(null);
    if (Object.keys(errs).length > 0) return;
    start(async () => {
      const res = await upsert({
        moneyEpoch,
        id: table?.id ?? null,
        institution: f.institution,
        productName: f.productName,
        recordedOn: f.recordedOn,
        source: f.source || null,
        ordinaryRatePpm: ordinary ?? null,
        earlyWithdrawalRatePpm: early ?? null,
        interestBaseUnit: Number(f.unit) || 1,
        rows,
      });
      if (!res.ok) {
        showCurrencyChanged(res.error);
        const fe: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.error.fieldErrors ?? {})) if (v[0]) fe[k] = v[0];
        setErrors(fe);
        setFormError(
          res.error.message === "Dữ liệu chưa hợp lệ"
            ? "Chưa lưu được bảng lãi."
            : res.error.message,
        );
        return;
      }
      toast.success("Đã lưu bảng lãi.");
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <ResponsiveDialog
      open={open}
      onOpenChange={change}
      title={table ? "Sửa bảng lãi" : "Thêm bảng lãi"}
      testId="rate-table-editor"
      className="sm:max-w-3xl"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Tổ chức" error={errors.institution}>
            {(p) => (
              <Input
                {...p}
                value={f.institution}
                onChange={(e) => setF({ ...f, institution: e.target.value })}
                maxLength={100}
              />
            )}
          </Field>
          <Field label="Tên sản phẩm" error={errors.productName}>
            {(p) => (
              <Input
                {...p}
                value={f.productName}
                onChange={(e) => setF({ ...f, productName: e.target.value })}
                maxLength={100}
              />
            )}
          </Field>
          <Field label="Ngày ghi nhận" error={errors.recordedOn}>
            {(p) => (
              <DateInput
                {...p}
                value={f.recordedOn}
                onValueChange={(v) => setF({ ...f, recordedOn: v })}
              />
            )}
          </Field>
          <Field label="Nguồn (không bắt buộc)" error={errors.source}>
            {(p) => (
              <Input
                {...p}
                value={f.source}
                onChange={(e) => setF({ ...f, source: e.target.value })}
                maxLength={200}
              />
            )}
          </Field>
          <Field
            label="Lãi không kỳ hạn (%)"
            error={errors.ordinaryRatePpm}
            hint="Để trống nếu chưa biết."
          >
            {(p) => (
              <RateInput
                {...p}
                value={f.ordinary}
                onValueChange={(v) => setF({ ...f, ordinary: v })}
              />
            )}
          </Field>
          <Field
            label="Lãi rút trước hạn (%)"
            error={errors.earlyWithdrawalRatePpm}
            hint="Để trống: tạm dùng lãi không kỳ hạn."
          >
            {(p) => (
              <RateInput {...p} value={f.early} onValueChange={(v) => setF({ ...f, early: v })} />
            )}
          </Field>
        </div>
        <fieldset className="flex flex-col gap-3">
          <legend className="text-sm font-semibold">Kỳ hạn</legend>
          {f.rows.map((r, i) => (
            <div
              key={i}
              className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[110px_110px_1fr_110px_1fr_auto] sm:items-end"
              data-testid={`rate-row-${i + 1}`}
            >
              <Field
                label={`Kỳ hạn dòng ${i + 1} (tháng)`}
                labelClassName="text-caption"
                error={errors[`rows.${i}.termMonths`]}
              >
                {(p) => (
                  <IntInput
                    {...p}
                    value={r.termMonths}
                    onValueChange={(v) => setRow(i, { termMonths: v })}
                  />
                )}
              </Field>
              <Field
                label={`Lãi suất dòng ${i + 1} (%)`}
                labelClassName="text-caption"
                error={errors[`rows.${i}.ratePpm`]}
              >
                {(p) => (
                  <RateInput {...p} value={r.rate} onValueChange={(v) => setRow(i, { rate: v })} />
                )}
              </Field>
              <Field label="Cách tính lãi" labelClassName="text-caption">
                {(p) => (
                  <NativeSelect
                    {...p}
                    value={r.compounding}
                    onChange={(e) => setRow(i, { compounding: e.target.value as CompoundingValue })}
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
                label="Lãi giữa kỳ (tháng)"
                labelClassName="text-caption"
                error={errors[`rows.${i}.interimPayoutMonths`]}
              >
                {(p) => (
                  <IntInput
                    {...p}
                    value={r.interim}
                    onValueChange={(v) => setRow(i, { interim: v })}
                  />
                )}
              </Field>
              <Field label="Khi đáo hạn" labelClassName="text-caption">
                {(p) => (
                  <NativeSelect
                    {...p}
                    value={r.onMaturity}
                    onChange={(e) => setRow(i, { onMaturity: e.target.value as MaturityValue })}
                  >
                    {MATURITY_VALUES_UI.map((k) => (
                      <option key={k} value={k}>
                        {MATURITY_LABEL[k]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Xóa dòng ${i + 1}`}
                disabled={f.rows.length === 1}
                onClick={() => setF((x) => ({ ...x, rows: x.rows.filter((_, j) => j !== i) }))}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            </div>
          ))}
          {errors.rows ? <p className="text-sm font-medium text-negative">{errors.rows}</p> : null}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setF((x) => ({ ...x, rows: [...x.rows, emptyRow()] }))}
            >
              <Plus aria-hidden="true" />
              Thêm kỳ hạn
            </Button>
          </div>
        </fieldset>
        <FormError message={formError} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => change(false)}>
            Hủy
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? "Đang lưu…" : "Lưu bảng lãi"}
          </Button>
        </div>
      </form>
    </ResponsiveDialog>
  );
}

export function RatesView({
  overview,
  actions,
}: {
  overview: SavingsOverviewVM;
  actions: RateActions;
}) {
  const router = useRouter();
  const { draft, setDraft } = useSavings();
  const [selectedId, setSelectedId] = useState(overview.rateTables[0]?.id ?? "");
  const [editing, setEditing] = useState<SavingsRateTableVM | null | "new">(null);
  const [confirmUse, setConfirmUse] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, start] = useTransition();
  const table =
    overview.rateTables.find((t) => t.id === selectedId) ?? overview.rateTables[0] ?? null;

  function applyTable() {
    if (!table) return;
    setDraft((d) => applyRateTable(d, table, Number(d.termMonths)));
    router.push("/tiet-kiem");
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-block font-[650]">Bảng lãi suất theo kỳ hạn</h2>
        <Button type="button" onClick={() => setEditing("new")}>
          <Plus aria-hidden="true" />
          Thêm bảng lãi
        </Button>
      </div>
      {!table ? (
        <EmptyState
          title="Chưa có bảng lãi"
          description="Chưa có bảng lãi. Thêm bảng của bạn hoặc nhập lãi suất trực tiếp trong Máy tính."
          action={
            <Button type="button" onClick={() => setEditing("new")}>
              Thêm bảng lãi
            </Button>
          }
        />
      ) : (
        <section
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:p-5"
          aria-label={table.label}
          data-testid="rate-table"
        >
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Tổ chức · sản phẩm" className="min-w-64">
              {(p) => (
                <NativeSelect
                  {...p}
                  value={table.id}
                  onChange={(e) => setSelectedId(e.target.value)}
                >
                  {overview.rateTables.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <p className="text-sm text-muted-foreground">
              Nguồn · {table.source ?? "Tự nhập"} · {formatDateFullVi(table.recordedOn)}
            </p>
          </div>
          <table className="hidden w-full text-sm md:table">
            <caption className="sr-only">Lãi suất theo kỳ hạn của {table.label}</caption>
            <thead>
              <tr className="border-b border-border text-left">
                <th scope="col" className="py-2 pr-3">
                  Kỳ hạn
                </th>
                <th scope="col" className="py-2 pr-3 text-right">
                  Lãi suất năm
                </th>
                <th scope="col" className="py-2 pr-3">
                  Cách tính lãi
                </th>
                <th scope="col" className="py-2">
                  Khi đáo hạn
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border/60">
                <th scope="row" className="py-2 pr-3 text-left font-medium">
                  Không kỳ hạn
                </th>
                <td className="num py-2 pr-3 text-right">{table.ordinaryRateLabel}</td>
                <td className="py-2 pr-3">Trả lãi mỗi 6 tháng</td>
                <td className="py-2">—</td>
              </tr>
              {table.rows.map((r) => (
                <tr key={r.id} className="border-b border-border/60">
                  <th scope="row" className="py-2 pr-3 text-left font-medium">
                    {r.termLabel}
                  </th>
                  <td className="num py-2 pr-3 text-right">{r.rateLabel}</td>
                  <td className="py-2 pr-3">
                    {r.compoundingLabel}
                    {r.interimPayoutMonths
                      ? ` · trả lãi mỗi ${formatTerm(r.interimPayoutMonths)}`
                      : ""}
                  </td>
                  <td className="py-2">{r.onMaturityLabel}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="flex flex-col gap-2 md:hidden">
            {table.rows.map((r) => (
              <li key={r.id} className="rounded-lg border border-border p-3 text-sm">
                <p className="num font-semibold">
                  {r.termLabel} · {r.rateLabel}
                </p>
                <p className="text-muted-foreground">
                  {r.compoundingLabel}
                  {r.interimPayoutMonths
                    ? ` · Trả lãi mỗi ${formatTerm(r.interimPayoutMonths)}`
                    : ""}
                  {" · "}
                  {r.onMaturityLabel}
                </p>
              </li>
            ))}
            <li className="rounded-lg border border-border p-3 text-sm">
              <p className="font-semibold">Không kỳ hạn · {table.ordinaryRateLabel}</p>
              <p className="text-muted-foreground">Trả lãi mỗi 6 tháng</p>
            </li>
          </ul>
          <Collapsible title="Chính sách rút sớm">
            <p className="text-sm">Lãi rút trước hạn: {table.earlyWithdrawalLabel}.</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Bảng lãi rút theo thời gian đã gửi và hạn chế rút một phần sẽ có ở giai đoạn sau.
            </p>
          </Collapsible>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setEditing(table)}>
              Sửa bảng lãi
            </Button>
            <Button type="button" variant="outline" onClick={() => setConfirmDelete(true)}>
              Xóa bảng lãi
            </Button>
            <Button
              type="button"
              onClick={() =>
                draft.rateTableId && draft.rateTableId !== table.id
                  ? setConfirmUse(true)
                  : applyTable()
              }
            >
              Dùng bảng lãi này
            </Button>
          </div>
        </section>
      )}
      <RateTableEditor
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        table={editing === "new" ? null : editing}
        today={overview.today}
        upsert={actions.upsert}
      />
      <ConfirmDialog
        open={confirmUse}
        onOpenChange={setConfirmUse}
        title={`Dùng bảng lãi ${table?.label ?? ""}?`}
        confirmLabel="Dùng bảng lãi"
        cancelLabel="Quay lại"
        onConfirm={() => {
          setConfirmUse(false);
          applyTable();
        }}
      >
        Bản tính nháp sẽ dùng các mức lãi của bảng này. Kịch bản đã lưu giữ mức lãi lúc lưu.
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Xóa bảng lãi ${table?.label ?? ""}?`}
        confirmLabel="Xóa bảng lãi"
        destructive
        pending={pending}
        onConfirm={() =>
          start(async () => {
            if (!table) return;
            const res = await actions.remove({ id: table.id });
            if (!res.ok) {
              toast.error(res.error.message);
              return;
            }
            setConfirmDelete(false);
            setSelectedId("");
            toast.success("Đã xóa bảng lãi.");
            router.refresh();
          })
        }
      >
        Kịch bản đã lưu vẫn giữ bản sao mức lãi lúc lưu.
      </ConfirmDialog>
    </div>
  );
}
