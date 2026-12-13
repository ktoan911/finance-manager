"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Download, TriangleAlert } from "lucide-react";
import type { ChangeCurrencyInput, ChangeCurrencyResult, Result } from "@/contracts";
import { convertHalfEven, CURRENCIES, formatMoney, type Currency } from "@/domain/money";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResponsiveDialog } from "@/components/common/responsive-dialog";
import { Field, FormError } from "@/components/forms/field";
import { useActionForm } from "@/hooks/use-action-form";
import { CURRENCY_NAMES } from "@/lib/ui/labels";
import { parseRate } from "@/lib/ui/rate";
import { cn } from "@/lib/utils";

export type ChangeCurrencyAction = (
  input: ChangeCurrencyInput,
) => Promise<Result<ChangeCurrencyResult>>;

/** Khoản mẫu cho bảng "Ví dụ đổi đơn vị" (tên + số tiền thật trong sổ). */
export interface CurrencySample {
  label: string;
  amount: number;
}

const GROUP_LABELS: Record<string, string> = {
  transactions: "Giao dịch",
  transaction_splits: "Dòng tách",
  accounts: "Tài khoản",
  budget_allocations: "Phân bổ ngân sách",
  budget_movements: "Thay đổi phân bổ",
  categories: "Danh mục",
  planned_items: "Kế hoạch",
  settings: "Cài đặt",
  period_snapshots: "Số liệu chốt kỳ",
};

type Step = "choose" | "preview" | "confirm";
type Mode = "relabel" | "convert";

/**
 * Cài đặt → Đơn vị tiền (D18, currency-spec §2): chọn cách đổi → xem trước bằng `dryRun` (số bản
 * ghi, ví dụ trước/sau, khuyên tải bản sao lưu) → xác nhận nhạy cảm. Một `idempotencyKey` cho cả
 * lần đổi (useActionForm); chỉ đổi bề mặt sang đơn vị mới sau khi máy chủ xác nhận.
 */
export function CurrencySection({
  currency,
  samples,
  changeCurrency,
}: {
  currency: Currency;
  samples: CurrencySample[];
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

  const input = (key: string, dryRun: boolean): ChangeCurrencyInput | string => {
    if (mode === null) return "Chọn một cách đổi để xem trước.";
    if (mode === "relabel") return { idempotencyKey: key, to, mode, dryRun };
    const r = rate();
    if (typeof r === "string") return r;
    return { idempotencyKey: key, to, mode, rateNum: r.num, rateDen: r.den, dryRun };
  };

  const loadPreview = async () => {
    const i = input(form.idempotencyKey, true);
    if (typeof i === "string") {
      setError(i);
      return;
    }
    setError(null);
    setChecking(true);
    try {
      const r = await changeCurrency(i);
      if (r.ok) {
        setPreview(r.data);
        setStep("preview");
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
    // Kiểm lại số bản ghi ngay trước khi ghi: khác bản xem trước → quay về xem trước.
    const check = input(form.idempotencyKey, true);
    if (typeof check === "string") return;
    try {
      const fresh = await changeCurrency(check);
      if (fresh.ok && preview && fresh.data.affectedTotal !== preview.affectedTotal) {
        setPreview(fresh.data);
        setStale(true);
        setStep("preview");
        return;
      }
    } catch {
      /* vẫn để bước ghi báo lỗi/không rõ kết quả */
    }
    const result = await form.run<ChangeCurrencyResult>(async (key) => {
      const i = input(key, false);
      if (typeof i === "string") throw new Error(i);
      return changeCurrency(i);
    });
    if (!result) return;
    if (!result.ok) {
      if (result.error.code === "CONFLICT") {
        setStale(true);
        await loadPreview();
      }
      return;
    }
    toast.success(`Đã đổi đơn vị tiền sang ${CURRENCY_NAMES[result.data.to]}.`);
    setOpen(false);
    reset();
    router.refresh();
  };

  const rateLabel =
    preview && preview.mode === "convert" && preview.rateNum && preview.rateDen
      ? formatRate(preview.rateNum, preview.rateDen, currency, to)
      : null;
  const after = (amount: number) => {
    if (!preview || preview.mode === "relabel" || !preview.rateNum || !preview.rateDen)
      return formatMoney(amount, to);
    try {
      return formatMoney(convertHalfEven(amount, preview.rateNum, preview.rateDen), to);
    } catch {
      return "Vượt giới hạn";
    }
  };
  const groups = preview ? Object.entries(preview.affected).filter(([, n]) => n > 0) : [];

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
          }}
          data-testid="open-change-currency"
        >
          Đổi đơn vị
        </Button>
      </div>
      <p className="type-caption font-medium text-muted-foreground">
        Ngày giao dịch vẫn tính theo giờ Tokyo sau khi đổi đơn vị.
      </p>

      <ResponsiveDialog
        open={open}
        onOpenChange={(o) => {
          if (!form.pending) setOpen(o);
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
        className="sm:max-w-xl"
      >
        {step === "choose" ? (
          <div className="flex flex-col gap-4">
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
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Hủy
              </Button>
              <Button
                type="button"
                onClick={loadPreview}
                disabled={checking}
                data-testid="currency-preview"
              >
                {checking ? "Đang chuẩn bị bản xem trước…" : "Xem trước thay đổi"}
              </Button>
            </div>
          </div>
        ) : null}

        {step === "preview" && preview ? (
          <div className="flex flex-col gap-4 text-sm" data-testid="currency-preview-panel">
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
                  <strong>Chỉ đổi ký hiệu</strong> · {preview.affectedTotal} bản ghi chứa tiền sẽ
                  hiển thị theo {CURRENCY_NAMES[to]}. Các con số giữ nguyên.
                </>
              ) : (
                <>
                  <strong>Quy đổi theo tỷ giá</strong> · {rateLabel} · {preview.affectedTotal} bản
                  ghi trong phạm vi quy đổi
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
            {samples.length > 0 ? (
              <table className="w-full" data-testid="currency-examples">
                <caption className="pb-1 text-left font-medium">Ví dụ đổi đơn vị</caption>
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    <th scope="col" className="py-1 text-left font-medium">
                      Khoản
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      Trước
                    </th>
                    <th scope="col" className="py-1 text-right font-medium">
                      Sau
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {samples.map((s) => (
                    <tr key={s.label} className="border-b border-border last:border-0">
                      <th scope="row" className="py-1 text-left font-medium">
                        {s.label}
                      </th>
                      <td className="num py-1 text-right">{formatMoney(s.amount, currency)}</td>
                      <td className="num py-1 text-right font-semibold">{after(s.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
                    Số tiền được làm tròn tới số nguyên gần nhất. Khi nằm đúng giữa hai số, Sổ Tiền
                    chọn số chẵn gần nhất. Chênh lệch làm tròn được đưa vào dòng cuối để tổng dòng
                    tách hoặc tổng phân bổ vẫn khớp.
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted p-3">
              <p>Bạn nên tải bản sao lưu trước khi đổi đơn vị để giữ một bản dữ liệu hiện tại.</p>
              <Button asChild variant="outline" className="self-start">
                <Link href="/cai-dat/sao-luu" target="_blank" rel="noopener">
                  <Download aria-hidden="true" />
                  Tải bản sao lưu
                </Link>
              </Button>
            </div>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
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
                  ? `Bạn sẽ đổi cách hiển thị tiền cho ${preview.affectedTotal} bản ghi. Các con số giữ nguyên.`
                  : `${preview.affectedTotal} bản ghi sẽ được quy đổi theo tỷ giá bạn nhập. ${rateLabel}.`}
              </span>
            </p>
            <FormError message={form.formError} />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                data-cancel
                ref={backRef}
                disabled={form.pending}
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
