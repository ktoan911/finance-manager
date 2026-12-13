"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, TriangleAlert } from "lucide-react";
import type { ChangeCurrencyInput, ChangeCurrencyResult, Result, SettingsVM } from "@/contracts";
import { CURRENCIES, formatMoney, type Currency } from "@/domain/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Field, FormError } from "@/components/forms/field";
import { useActionForm } from "@/hooks/use-action-form";
import { CURRENCY_NAMES } from "@/lib/ui/labels";
import { parseRate } from "@/lib/ui/rate";
import { formatDateFullVi, type LocalDate } from "@/domain/dates";
import { pageHref } from "@/lib/ui/drilldown";
import { cn } from "@/lib/utils";

export type ChangeCurrencyAction = (
  input: ChangeCurrencyInput,
) => Promise<Result<ChangeCurrencyResult>>;

const GROUP_LABELS: Record<string, string> = {
  transactions: "Giao dịch",
  transaction_splits: "Dòng tách",
  accounts: "Tài khoản",
  budget_allocations: "Phân bổ ngân sách",
  budget_movements: "Thay đổi phân bổ",
  categories: "Danh mục",
  planned_items: "Kế hoạch",
  settings: "Cài đặt",
  goals: "Quỹ mục tiêu",
  period_snapshots: "Số liệu chốt kỳ",
  recurring_rules: "Lịch định kỳ",
  recurrence_exceptions: "Ngoại lệ định kỳ",
  card_statements: "Sao kê thẻ",
  card_payment_allocations: "Phân bổ trả thẻ",
  goal_spendings: "Chi từ quỹ",
  budget_template_applications: "Lần áp mẫu ngân sách",
  budget_template_application_items: "Dòng áp mẫu ngân sách",
  period_reflections: "Ghi chú cuối kỳ",
  import_rows: "Dòng nhập CSV",
  alert_events: "Lịch sử cảnh báo",
  alert_thresholds: "Ngưỡng cảnh báo",
  reimbursement_links: "Liên kết chi hộ",
  refund_links: "Liên kết hoàn tiền",
  cost_shares: "Khoản chia tiền",
  cost_share_participants: "Người tham gia chia tiền",
  reconciliations: "Đối soát",
  budget_method_configs: "Cấu hình ngân sách",
};

type Step = "loading" | "empty" | "choose" | "preview" | "confirm";
type Mode = "relabel" | "convert";

/**
 * Cài đặt → Đơn vị tiền (D18, currency-spec §2): chọn cách đổi → xem trước bằng `dryRun` (số bản
 * ghi, ví dụ trước/sau, khuyên tải bản sao lưu) → xác nhận nhạy cảm. Một `idempotencyKey` cho cả
 * lần đổi (useActionForm); chỉ đổi bề mặt sang đơn vị mới sau khi máy chủ xác nhận.
 */
export function CurrencySection({
  currency,
  history,
  budgetMode,
  changeCurrency,
}: {
  currency: Currency;
  history: SettingsVM["currencyChanges"];
  budgetMode: SettingsVM["settings"]["budgetMode"];
  changeCurrency: ChangeCurrencyAction;
}) {
  const router = useRouter();
  const form = useActionForm();
  const to: Currency = CURRENCIES.find((c) => c !== currency) ?? currency;
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("choose");
  const [mode, setMode] = useState<Mode | null>(null);
  const [pairMode, setPairMode] = useState(false);
  const [rateText, setRateText] = useState("");
  const [fromAmount, setFromAmount] = useState("");
  const [toAmount, setToAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ChangeCurrencyResult | null>(null);
  const [stale, setStale] = useState(false);
  const [checking, setChecking] = useState(false);
  const [reviewPeriods, setReviewPeriods] = useState<LocalDate[]>([]);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [showRounding, setShowRounding] = useState(false);
  const backRef = useRef<HTMLButtonElement>(null);
  // Hộp xác nhận nhạy cảm: focus khởi đầu vào "Quay lại" (currency-spec bước 3).
  useEffect(() => {
    if (step === "confirm") backRef.current?.focus();
  }, [step]);

  const reset = () => {
    setStep("choose");
    setMode(null);
    setPairMode(false);
    setRateText("");
    setFromAmount("");
    setToAmount("");
    setError(null);
    setPreview(null);
    setStale(false);
    setShowRounding(false);
    setDownloadError(null);
    setUncertain(false);
    form.reset();
  };

  /** Tỷ giá dạng phân số `new = old × num / den`, hoặc câu lỗi theo copy-vi-currency. */
  const rate = (): { num: number; den: number } | string => {
    if (pairMode) {
      const a = Number(fromAmount.replace(/\./g, ""));
      const b = Number(toAmount.replace(/\./g, ""));
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a <= 0 || b <= 0)
        return "Nhập hai số nguyên lớn hơn 0 để xác định tỷ giá.";
      if (a > 1_000_000_000 || b > 1_000_000_000)
        return "Tỷ giá này vượt phạm vi tính. Kiểm tra lại các số hoặc nhập theo hai số tiền.";
      return { num: b, den: a };
    }
    if (!rateText.trim()) return "Nhập tỷ giá.";
    const r = parseRate(rateText);
    if (r === "invalid") return "Nhập tỷ giá lớn hơn 0, ví dụ 0,005.";
    if (r === "out_of_range")
      return "Tỷ giá này vượt phạm vi tính. Kiểm tra lại các số hoặc nhập theo hai số tiền.";
    return r;
  };

  const previewInput = (): ChangeCurrencyInput | string => {
    if (mode === null) return "Chọn một cách đổi để xem trước.";
    if (mode === "relabel") return { idempotencyKey: form.idempotencyKey, to, mode, dryRun: true };
    const r = rate();
    if (typeof r === "string") return r;
    return {
      idempotencyKey: form.idempotencyKey,
      to,
      mode,
      rateNum: r.num,
      rateDen: r.den,
      dryRun: true,
    };
  };

  const loadPreview = async (probe = false) => {
    const i: ChangeCurrencyInput | string = probe
      ? { idempotencyKey: crypto.randomUUID(), to, mode: "relabel", dryRun: true }
      : previewInput();
    if (typeof i === "string") {
      setError(i);
      return;
    }
    setError(null);
    setChecking(true);
    try {
      const r = await changeCurrency(i);
      if (r.ok) {
        setPreview(probe && !r.data.isEmpty ? null : r.data);
        setStep(probe ? (r.data.isEmpty ? "empty" : "choose") : "preview");
      } else {
        setError(r.error.fieldErrors?.rateNum?.[0] ?? r.error.message);
      }
    } catch {
      setError("Chưa tải được bản xem trước. Giữ các lựa chọn hiện tại và thử lại.");
    } finally {
      setChecking(false);
    }
  };

  const submit = async () => {
    const previewFingerprint = preview?.previewFingerprint;
    if (!previewFingerprint) return;
    const result = await form.run<ChangeCurrencyResult>((key) =>
      changeCurrency({
        idempotencyKey: key,
        to: preview.to,
        mode: preview.mode,
        rateNum: preview.rateNum ?? undefined,
        rateDen: preview.rateDen ?? undefined,
        previewFingerprint,
      }),
    );
    if (!result) {
      setUncertain(true);
      return;
    }
    setUncertain(false);
    if (!result.ok) {
      const details = result.error.details;
      if (result.error.code === "CONFLICT" && details?.currentRecordCount !== undefined) {
        setStale(true);
        setPreview(null);
        setStep("choose");
        if (details.currentCurrency !== currency) {
          setError("Dữ liệu vừa thay đổi. Đơn vị hiện tại đã đổi, hãy kiểm tra lại chiều quy đổi.");
          setRateText("");
          setFromAmount("");
          setToAmount("");
          router.refresh();
        } else {
          setError(
            `Dữ liệu vừa thay đổi. Hiện có ${details.currentRecordCount} bản ghi chứa tiền và ${details.currentFlaggedPeriods} kỳ đã chốt. Hãy xem trước lại.`,
          );
        }
        if (step === "empty") setMode("relabel");
      }
      return;
    }
    setReviewPeriods(
      result.replayed ? preview.flaggedPeriodStarts : result.data.flaggedPeriodStarts,
    );
    toast.success(`Đã đổi đơn vị tiền sang ${CURRENCY_NAMES[result.data.to]}.`);
    setOpen(false);
    reset();
    router.refresh();
  };

  const downloadBackup = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const response = await fetch("/api/backup?format=gz");
      const filename = response.headers
        .get("Content-Disposition")
        ?.match(/filename="([^"]+)"/)?.[1];
      if (!response.ok || !filename) throw new Error("Backup download failed");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      setDownloadError("Chưa tải được bản sao lưu. Thử lại.");
    } finally {
      setDownloading(false);
    }
  };

  const rateLabel =
    preview && preview.rateNum && preview.rateDen
      ? formatRate(preview.rateNum, preview.rateDen, preview.from, preview.to)
      : null;
  const affected = preview?.mode === "relabel" ? preview.displayAffected : preview?.affected;
  const groups = Object.entries(affected ?? {}).filter(([, count]) => count > 0);
  const count = groups.reduce((sum, [, n]) => sum + n, 0);
  const footer = "flex shrink-0 flex-wrap justify-end gap-2 border-t bg-popover pt-3";

  return (
    <div className="flex flex-col gap-2" data-testid="currency-section">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Đơn vị tiền</p>
          <p className="text-sm text-muted-foreground" data-testid="currency-current">
            Đơn vị đang dùng: {CURRENCY_NAMES[currency]}
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            reset();
            setOpen(true);
            setStep("loading");
            void loadPreview(true);
          }}
          data-testid="open-change-currency"
        >
          Đổi đơn vị
        </Button>
      </div>
      <p className="type-caption font-medium text-muted-foreground">
        Ngày giao dịch vẫn tính theo giờ Tokyo sau khi đổi đơn vị.
      </p>

      {reviewPeriods.length > 0 ? (
        <details className="text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary">
            Xem kỳ cần xem lại ({reviewPeriods.length})
          </summary>
          <ul className="space-y-2">
            {reviewPeriods.map((start) => (
              <li key={start}>
                <Link
                  className="text-primary underline"
                  href={pageHref("/ngan-sach", {
                    kind: budgetMode === "pay_period" ? "payPeriod" : "month",
                    anchor: start,
                  })}
                >
                  Kỳ bắt đầu {formatDateFullVi(start)}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Lịch sử đổi đơn vị</summary>
        {history.length === 0 ? (
          <p className="text-muted-foreground">Chưa đổi đơn vị tiền.</p>
        ) : (
          <ul className="space-y-2">
            {history.map(({ id, createdAt, from, to, mode, rateNum, rateDen }) => (
              <li key={id} className="rounded-md border p-2">
                <time
                  dateTime={new Date(createdAt).toISOString()}
                  className="text-muted-foreground"
                >
                  {tokyoDateTime.format(createdAt)}
                </time>
                <p>
                  {from} → {to} · {mode === "convert" ? "Quy đổi theo tỷ giá" : "Chỉ đổi ký hiệu"}
                </p>
                {rateNum && rateDen ? (
                  <p className="num">{formatRate(rateNum, rateDen, from, to)}</p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </details>

      <ResponsiveDialog
        open={open}
        onOpenChange={(o) => {
          if (!form.pending && !checking && !uncertain) setOpen(o);
        }}
        title={
          step === "confirm"
            ? `Đổi từ ${CURRENCY_NAMES[currency]} sang ${CURRENCY_NAMES[to]}?`
            : step === "preview"
              ? `Xem trước thay đổi · ${currency} đến ${to}`
              : `Đổi đơn vị tiền · ${currency} đến ${to}`
        }
        testId="change-currency-dialog"
        initialFocus={step === "confirm" ? "[data-cancel]" : undefined}
        className={cn(
          "grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-xl",
          (step === "choose" || step === "preview") &&
            "max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-none max-sm:translate-x-0 max-sm:rounded-none",
        )}
      >
        {step === "loading" ? (
          <div>
            {checking ? (
              <p role="status">Đang kiểm tra dữ liệu trong sổ…</p>
            ) : (
              <>
                <FormError message={error} />
                <Button type="button" onClick={() => loadPreview(true)}>
                  Thử lại
                </Button>
              </>
            )}
          </div>
        ) : null}

        {step === "empty" ? (
          <div className="flex flex-col gap-3">
            <p>Sổ chưa có bản ghi tiền. Lưu đơn vị {CURRENCY_NAMES[to]}?</p>
            <FormError message={form.formError} />
            <div className={footer}>
              <Button
                type="button"
                variant="outline"
                disabled={form.pending || uncertain}
                onClick={() => setOpen(false)}
              >
                Hủy
              </Button>
              <Button type="button" disabled={form.pending} onClick={submit}>
                {form.pending ? "Đang lưu…" : "Lưu đơn vị"}
              </Button>
            </div>
          </div>
        ) : null}

        {step === "choose" ? (
          <div className="flex min-h-0 flex-col gap-3">
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">Chọn cách đổi đơn vị</legend>
                <div className="flex flex-col gap-2">
                  {(
                    [
                      [
                        "relabel",
                        "Chỉ đổi ký hiệu",
                        `Dùng khi bạn đã nhập đúng số nhưng chọn nhầm đơn vị. Ví dụ ${formatMoney(36000, currency)} sẽ hiển thị là ${formatMoney(36000, to)}.`,
                      ],
                      ["convert", "Quy đổi theo tỷ giá", "Đổi các số tiền theo tỷ giá bạn nhập."],
                    ] as const
                  ).map(([value, title, desc]) => (
                    <label
                      key={value}
                      className={cn(
                        "flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3",
                        mode === value ? "border-primary bg-accent" : "border-input bg-card",
                      )}
                    >
                      <input
                        type="radio"
                        name="currency-mode"
                        value={value}
                        checked={mode === value}
                        onChange={() => {
                          setMode(value);
                          setError(null);
                        }}
                        className="mt-1 size-4 accent-[var(--primary)]"
                      />
                      <span className="text-sm">
                        <span className="block font-medium">{title}</span>
                        <span className="num text-muted-foreground">{desc}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {mode === "convert" ? (
                <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
                  {pairMode ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label={`Số tiền theo ${currency}`}>
                        {(p) => (
                          <Input
                            {...p}
                            inputMode="numeric"
                            className="num"
                            value={fromAmount}
                            onChange={(e) => setFromAmount(e.target.value)}
                          />
                        )}
                      </Field>
                      <Field label={`Số tiền theo ${to}`}>
                        {(p) => (
                          <Input
                            {...p}
                            inputMode="numeric"
                            className="num"
                            value={toAmount}
                            onChange={(e) => setToAmount(e.target.value)}
                          />
                        )}
                      </Field>
                      <p className="type-caption font-medium text-muted-foreground sm:col-span-2">
                        Ví dụ 180 VND = 1 JPY.
                      </p>
                    </div>
                  ) : (
                    <Field
                      label={`Tỷ giá · 1 ${currency} bằng bao nhiêu ${to}`}
                      hint={`${currency === "JPY" ? "Ví dụ 180." : "Ví dụ 0,005."} Tỷ giá này do bạn nhập.`}
                    >
                      {(p) => (
                        <Input
                          {...p}
                          inputMode="decimal"
                          className="num"
                          value={rateText}
                          onChange={(e) => setRateText(e.target.value)}
                          data-testid="rate-input"
                        />
                      )}
                    </Field>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="self-start"
                    onClick={() => setPairMode((v) => !v)}
                  >
                    {pairMode ? "Nhập tỷ giá một số" : "Nhập tỷ giá theo hai số tiền"}
                  </Button>
                </div>
              ) : null}

              <FormError message={error} />
            </div>
            <div className={footer}>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Hủy
              </Button>
              <Button
                type="button"
                onClick={() => loadPreview()}
                disabled={checking}
                data-testid="currency-preview"
              >
                {checking ? "Đang chuẩn bị bản xem trước…" : "Xem trước thay đổi"}
              </Button>
            </div>
          </div>
        ) : null}

        {step === "preview" && preview ? (
          <div className="flex min-h-0 flex-col gap-3 text-sm" data-testid="currency-preview-panel">
            <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
              {stale ? (
                <p
                  role="alert"
                  className="rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 font-medium text-warning"
                >
                  Dữ liệu vừa thay đổi. Xem lại số bản ghi và các số tiền mới trước khi xác nhận.
                </p>
              ) : null}
              <p className="num">
                {preview.mode === "relabel" ? (
                  <>
                    <strong>Chỉ đổi ký hiệu</strong> · {count} bản ghi chứa tiền sẽ hiển thị theo{" "}
                    {CURRENCY_NAMES[to]}. Các con số giữ nguyên.
                  </>
                ) : (
                  <>
                    <strong>Quy đổi theo tỷ giá</strong> · {rateLabel} · {count} bản ghi trong phạm
                    vi quy đổi
                  </>
                )}
              </p>
              {groups.length > 0 ? (
                <details>
                  <summary className="min-h-11 cursor-pointer py-2 font-medium text-primary">
                    Xem số bản ghi theo nhóm
                  </summary>
                  <ul className="num grid grid-cols-2 gap-x-4 gap-y-1 pt-1">
                    {groups.map(([k, n]) => (
                      <li key={k} className="flex justify-between gap-2">
                        <span className="text-muted-foreground">{GROUP_LABELS[k] ?? k}</span>
                        <span>{n}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <p>{preview.flaggedPeriods} kỳ đã chốt cần xem lại.</p>
              {preview.examples.length > 0 ? (
                <div data-testid="currency-examples">
                  <h3 className="pb-1 font-medium">Ví dụ đổi đơn vị</h3>
                  <ul className="flex flex-col gap-2 sm:hidden">
                    {preview.examples.map((example) => (
                      <li key={example.table} className="rounded-md border p-2">
                        <p className="font-medium">{example.label}</p>
                        <dl className="num grid grid-cols-[auto_1fr] gap-x-3">
                          <dt>Trước</dt>
                          <dd>{formatMoney(example.before, preview.from)}</dd>
                          <dt>Sau</dt>
                          <dd className="font-semibold">
                            {formatMoney(example.after, preview.to)}
                          </dd>
                        </dl>
                      </li>
                    ))}
                  </ul>
                  <table className="hidden w-full sm:table" aria-label="Ví dụ đổi đơn vị">
                    <thead>
                      <tr className="border-b text-muted-foreground">
                        <th scope="col" className="py-1 text-left">
                          Khoản
                        </th>
                        <th scope="col" className="py-1 text-right">
                          Trước
                        </th>
                        <th scope="col" className="py-1 text-right">
                          Sau
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.examples.map((example) => (
                        <tr key={example.table} className="border-b last:border-0">
                          <th scope="row" className="py-1 text-left font-medium">
                            {example.label}
                          </th>
                          <td className="num py-1 text-right">
                            {formatMoney(example.before, preview.from)}
                          </td>
                          <td className="num py-1 text-right font-semibold">
                            {formatMoney(example.after, preview.to)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
              {preview.mode === "convert" ? (
                <div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-expanded={showRounding}
                    onClick={() => setShowRounding((v) => !v)}
                  >
                    Xem cách làm tròn
                  </Button>
                  {showRounding ? (
                    <p className="text-muted-foreground">
                      Số tiền được làm tròn tới số nguyên gần nhất. Khi nằm đúng giữa hai số, Sổ
                      Tiền chọn số chẵn gần nhất. Chênh lệch làm tròn được đưa vào dòng cuối để tổng
                      dòng tách hoặc tổng phân bổ vẫn khớp.
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted p-3">
                <p>Bạn nên tải bản sao lưu trước khi đổi đơn vị để giữ một bản dữ liệu hiện tại.</p>
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  disabled={downloading}
                  onClick={downloadBackup}
                >
                  <Download aria-hidden="true" />
                  {downloading
                    ? "Đang tải bản sao lưu…"
                    : downloadError
                      ? "Thử lại tải bản sao lưu"
                      : "Tải bản sao lưu"}
                </Button>
                <FormError message={downloadError} />
              </div>
            </div>
            <div className={footer}>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setStale(false);
                  setStep("choose");
                }}
              >
                Quay lại
              </Button>
              <Button
                type="button"
                onClick={() => setStep("confirm")}
                data-testid="currency-continue"
              >
                Tiếp tục
              </Button>
            </div>
          </div>
        ) : null}

        {step === "confirm" && preview ? (
          <div className="flex flex-col gap-3 text-sm" data-testid="currency-confirm-panel">
            <p className="flex gap-2">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
              <span className="num">
                {preview.mode === "relabel"
                  ? `Bạn sẽ đổi cách hiển thị tiền cho ${count} bản ghi. Các con số giữ nguyên.`
                  : `${count} bản ghi sẽ được quy đổi theo tỷ giá bạn nhập. ${rateLabel}.`}
              </span>
            </p>
            <p>{preview.flaggedPeriods} kỳ đã chốt cần xem lại.</p>
            <FormError message={form.formError} />
            <div className={footer}>
              <Button
                type="button"
                variant="outline"
                data-cancel
                ref={backRef}
                disabled={form.pending || uncertain}
                onClick={() => setStep("preview")}
              >
                Quay lại
              </Button>
              <Button
                type="button"
                onClick={submit}
                disabled={form.pending}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                data-testid="currency-confirm"
              >
                {form.pending
                  ? "Đang đổi đơn vị…"
                  : preview.mode === "relabel"
                    ? "Xác nhận chỉ đổi ký hiệu"
                    : "Xác nhận quy đổi"}
              </Button>
            </div>
          </div>
        ) : null}
      </ResponsiveDialog>
    </div>
  );
}

const tokyoDateTime = new Intl.DateTimeFormat("vi-VN", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Tokyo",
});

/** "1 JPY bằng 180 VND" (hoặc "180 VND = 1 JPY" khi phân số không gọn). */
function formatRate(num: number, den: number, from: Currency, to: Currency): string {
  if (den === 1) return `1 ${from} bằng ${num.toLocaleString("vi-VN")} ${to}`;
  const dec = num / den;
  const decText = dec.toLocaleString("vi-VN", { maximumFractionDigits: 10 });
  if (
    Number.isFinite(dec) &&
    Math.abs(Number(decText.replace(/\./g, "").replace(",", ".")) - dec) < 1e-12
  ) {
    return `1 ${from} bằng ${decText} ${to}`;
  }
  return `${num.toLocaleString("vi-VN")} ${to} = ${den.toLocaleString("vi-VN")} ${from}`;
}
