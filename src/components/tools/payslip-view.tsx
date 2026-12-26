"use client";

/**
 * D59: Phiếu lương — chụp/chọn ảnh 給与明細, app đọc các dòng bằng AI, bạn xem lại rồi lưu; app so
 * với mức chuẩn (nenkin, bảo hiểm y tế, thất nghiệp, thuế) để tham khảo. Không ghi gì vào sổ.
 */
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { Camera, CircleAlert, CircleCheck, FileText, Loader2, Trash2 } from "lucide-react";
import type { Result } from "@/contracts";
import type {
  DeletePayslipInput,
  PayslipBaselineInput,
  PayslipVM,
  ReadPayslipInput,
  SavePayslipInput,
} from "@/contracts/tools";
import {
  EMPTY_PAYSLIP,
  PAYSLIP_FIELDS,
  type PayslipCheck,
  type PayslipData,
} from "@/domain/payslip";
import { resizeImageToDataUrl } from "@/lib/image-resize";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface PayslipActions {
  readPayslip: (
    i: ReadPayslipInput,
  ) => Promise<Result<{ month: string | null; data: PayslipData }>>;
  savePayslip: (i: SavePayslipInput) => Promise<Result<{ saved: true }>>;
  deletePayslip: (i: DeletePayslipInput) => Promise<Result<{ saved: true }>>;
  updatePayslipBaseline: (i: PayslipBaselineInput) => Promise<Result<{ saved: true }>>;
}

const card = "flex min-w-0 flex-col gap-3 rounded-2xl border border-border bg-card p-5";
const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;
const signed = (n: number) =>
  `${n > 0 ? "+" : n < 0 ? "−" : ""}¥${Math.abs(n).toLocaleString("ja-JP")}`;
const monthText = (m: string) => `${Number(m.slice(5))}/${m.slice(0, 4)}`;
const toText = (d: PayslipData) =>
  Object.fromEntries(PAYSLIP_FIELDS.map((f) => [f.key, d[f.key] === null ? "" : String(d[f.key])]));
const fromText = (t: Record<string, string>): PayslipData => {
  const out = { ...EMPTY_PAYSLIP };
  for (const f of PAYSLIP_FIELDS) {
    const raw = (t[f.key] ?? "").replace(/[^\d-]/g, "");
    out[f.key] = /^-?\d+$/.test(raw) ? Number(raw) : null;
  }
  return out;
};

function CheckRow({ c }: { c: PayslipCheck }) {
  const ok = c.status === "ok";
  return (
    <li className="flex flex-col gap-0.5 py-2" data-testid="payslip-check">
      <div className="num flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5 font-medium">
          {c.status === "missing" ? null : ok ? (
            <CircleCheck aria-hidden="true" className="size-4 text-positive" />
          ) : (
            <CircleAlert aria-hidden="true" className="size-4 text-warning" />
          )}
          {c.label}
        </span>
        <span
          className={cn(
            ok ? "" : c.status === "missing" ? "text-muted-foreground" : "text-warning",
          )}
        >
          {c.actual === null ? "không có trên phiếu" : yen(c.actual)} · chuẩn {yen(c.expected)}
          {c.diff !== null && !ok ? ` (${signed(c.diff)})` : ""}
        </span>
      </div>
      <span className="text-xs text-muted-foreground">{c.note}</span>
    </li>
  );
}

export function PayslipView({ vm, actions }: { vm: PayslipVM; actions: PayslipActions }) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [pending, startTransition] = useTransition();
  const [reading, setReading] = useState(false);
  const [draft, setDraft] = useState<{
    month: string;
    text: Record<string, string>;
    source: "image" | "manual";
  } | null>(null);
  const [openMonth, setOpenMonth] = useState<string | null>(vm.slips[0]?.month ?? null);
  const b = vm.baseline;
  const [base, setBase] = useState({
    standardMonthly: String(b.standardMonthly),
    pensionPct: String(b.pensionPct),
    healthPct: String(b.healthPct),
    employmentPct: String(b.employmentPct),
    incomeTaxMonthly: b.incomeTaxMonthly === null ? "" : String(b.incomeTaxMonthly),
    residentTaxMonthly: String(b.residentTaxMonthly),
  });

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setReading(true);
    try {
      const image = await resizeImageToDataUrl(file, 2400, 0.85, 1600 * 1200);
      const r = await actions.readPayslip({ image });
      if (!r.ok) {
        toast.error(r.error.message);
        setDraft({ month: vm.today.slice(0, 7), text: toText(EMPTY_PAYSLIP), source: "manual" });
        return;
      }
      setDraft({
        month: r.data.month ?? vm.today.slice(0, 7),
        text: toText(r.data.data),
        source: "image",
      });
      toast.success("Đã đọc phiếu lương. Xem lại các số rồi bấm Lưu.");
    } catch {
      toast.error("Không mở được ảnh. Thử ảnh JPEG hoặc PNG.");
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const saveDraft = () => {
    if (!draft) return;
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(draft.month)) {
      toast.error("Chọn tháng lương.");
      return;
    }
    startTransition(async () => {
      const r = await actions.savePayslip({
        month: draft.month,
        data: fromText(draft.text),
        source: draft.source,
      });
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success("Đã lưu phiếu lương.");
        setOpenMonth(draft.month);
        setDraft(null);
        router.refresh();
      }
    });
  };

  const remove = (month: string) =>
    startTransition(async () => {
      const r = await actions.deletePayslip({ month });
      if (!r.ok) toast.error(r.error.message);
      else router.refresh();
    });

  const saveBase = () => {
    const n = (s: string) => Number(s.replace(",", "."));
    const input = {
      standardMonthly: Math.round(n(base.standardMonthly)),
      pensionPct: n(base.pensionPct),
      healthPct: n(base.healthPct),
      employmentPct: n(base.employmentPct),
      incomeTaxMonthly:
        base.incomeTaxMonthly.trim() === "" ? null : Math.round(n(base.incomeTaxMonthly)),
      residentTaxMonthly: Math.round(n(base.residentTaxMonthly) || 0),
    };
    if (Object.values(input).some((v) => v !== null && !Number.isFinite(v))) {
      toast.error("Kiểm tra lại các ô số.");
      return;
    }
    startTransition(async () => {
      const r = await actions.updatePayslipBaseline(input);
      if (!r.ok) toast.error(r.error.message);
      else {
        toast.success("Đã lưu mức chuẩn.");
        router.refresh();
      }
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <section className="flex flex-col gap-4 rounded-2xl border border-primary/30 bg-linear-to-br from-primary/15 via-accent/30 to-card p-5 lg:p-7">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
            <FileText aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight">Phiếu lương</h1>
            <p className="mt-1 max-w-prose text-sm text-muted-foreground">
              Chụp phiếu lương (給与明細): app đọc các dòng và so nenkin, bảo hiểm, thuế với mức
              chuẩn. Chỉ để tham khảo, không ghi gì vào sổ; ảnh không được lưu.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void onFile(e.target.files?.[0])}
            data-testid="payslip-file"
          />
          <Button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={reading || pending}
            data-testid="payslip-upload"
          >
            {reading ? (
              <Loader2 aria-hidden="true" className="animate-spin" />
            ) : (
              <Camera aria-hidden="true" />
            )}
            {reading ? "Đang đọc…" : "Chụp / chọn ảnh phiếu lương"}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={reading || pending}
            onClick={() =>
              setDraft({
                month: vm.today.slice(0, 7),
                text: toText(EMPTY_PAYSLIP),
                source: "manual",
              })
            }
          >
            Nhập tay
          </Button>
        </div>
      </section>

      {draft ? (
        <section className={card} data-testid="payslip-draft">
          <h2 className="font-semibold">
            {draft.source === "image" ? "Số app đọc được: xem lại rồi lưu" : "Nhập số trên phiếu"}
          </h2>
          <label className="flex max-w-xs flex-col gap-1 text-sm font-medium">
            Tháng lương
            <Input
              type="month"
              value={draft.month}
              onChange={(e) => setDraft({ ...draft, month: e.target.value })}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            {PAYSLIP_FIELDS.map((f) => (
              <label key={f.key} className="flex flex-col gap-1 text-sm font-medium">
                {f.label}
                <Input
                  inputMode="numeric"
                  className="num"
                  value={draft.text[f.key] ?? ""}
                  placeholder="—"
                  onChange={(e) =>
                    setDraft({ ...draft, text: { ...draft.text, [f.key]: e.target.value } })
                  }
                />
              </label>
            ))}
          </div>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setDraft(null)}>
              Hủy
            </Button>
            <Button type="button" onClick={saveDraft} disabled={pending} data-testid="payslip-save">
              {pending ? <Loader2 aria-hidden="true" className="animate-spin" /> : null}
              Lưu phiếu {draft.month ? monthText(draft.month) : ""}
            </Button>
          </div>
        </section>
      ) : null}

      {vm.slips.length === 0 && !draft ? (
        <p className="text-sm text-muted-foreground">Chưa có phiếu lương nào.</p>
      ) : null}

      {vm.slips.map((s) => {
        const open = openMonth === s.month;
        const bad = s.comparison.checks.filter((c) => c.status === "high" || c.status === "low");
        return (
          <section key={s.month} className={card} data-testid="payslip-slip">
            <button
              type="button"
              className="flex min-h-11 flex-wrap items-center justify-between gap-2 text-left"
              onClick={() => setOpenMonth(open ? null : s.month)}
              aria-expanded={open}
            >
              <span className="font-semibold">Lương tháng {monthText(s.month)}</span>
              <span className="num text-sm">
                {s.data.net !== null ? `Thực nhận ${yen(s.data.net)} · ` : ""}
                <span className={bad.length > 0 ? "font-medium text-warning" : "text-positive"}>
                  {bad.length > 0 ? `${bad.length} chỗ khác mức chuẩn` : "Khớp mức chuẩn"}
                </span>
              </span>
            </button>
            {open ? (
              <>
                <ul className="flex flex-col divide-y divide-border">
                  {s.comparison.checks.map((c) => (
                    <CheckRow key={c.key} c={c} />
                  ))}
                </ul>
                {s.comparison.arithmetic ? (
                  <p
                    className={cn(
                      "num rounded-xl p-3 text-sm",
                      s.comparison.arithmetic.ok ? "bg-muted" : "bg-warning-surface text-warning",
                    )}
                  >
                    Tổng lương − khấu trừ = {yen(s.comparison.arithmetic.computedNet)}
                    {s.comparison.arithmetic.ok
                      ? ""
                      : ` (lệch ${signed(s.comparison.arithmetic.diff)} so với thực nhận)`}
                    . {s.comparison.arithmetic.note}
                  </p>
                ) : null}
                {s.comparison.changes.length > 0 ? (
                  <div className="flex flex-col gap-1 text-sm">
                    <span className="font-medium">So với phiếu tháng trước</span>
                    <ul className="num flex flex-col gap-0.5 text-muted-foreground">
                      {s.comparison.changes.map((ch) => (
                        <li key={ch.key}>
                          {ch.label}: {yen(ch.previous)} → {yen(ch.actual)} (
                          {signed(ch.actual - ch.previous)})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <details className="text-sm">
                  <summary className="min-h-11 cursor-pointer py-2 font-medium">
                    Tất cả các dòng
                  </summary>
                  <ul className="num flex flex-col gap-0.5 text-muted-foreground">
                    {PAYSLIP_FIELDS.map((f) => (
                      <li key={f.key}>
                        {f.label}: {s.data[f.key] === null ? "—" : yen(s.data[f.key]!)}
                      </li>
                    ))}
                  </ul>
                </details>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setDraft({ month: s.month, text: toText(s.data), source: s.source })
                    }
                  >
                    Sửa số
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => remove(s.month)}
                    disabled={pending}
                    aria-label={`Xóa phiếu lương tháng ${monthText(s.month)}`}
                  >
                    <Trash2 aria-hidden="true" />
                    Xóa
                  </Button>
                </div>
              </>
            ) : null}
          </section>
        );
      })}

      <details className={card}>
        <summary className="min-h-11 cursor-pointer py-2 font-semibold">Mức chuẩn để so</summary>
        <div className="grid gap-3 sm:grid-cols-2">
          {(
            [
              ["standardMonthly", "Lương chuẩn tính bảo hiểm (標準報酬月額, ¥)"],
              ["pensionPct", "Nenkin, phần bạn đóng (%)"],
              ["healthPct", "Bảo hiểm y tế, phần bạn đóng (%)"],
              ["employmentPct", "Bảo hiểm thất nghiệp (%)"],
              ["incomeTaxMonthly", "Thuế thu nhập dự kiến mỗi tháng (¥, để trống = không so)"],
              ["residentTaxMonthly", "Thuế thị dân mỗi tháng (¥)"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="flex flex-col gap-1 text-sm font-medium">
              {label}
              <Input
                inputMode="decimal"
                className="num"
                value={base[k]}
                onChange={(e) => setBase({ ...base, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Mặc định theo sổ tay của bạn: lương chuẩn 47 man, nenkin 9,15%, y tế 5,04% (協会けんぽ
          Tokyo 9,85% + 0,23%, chia đôi), thất nghiệp 0,5%, thuế thu nhập khoảng ¥7.200, thuế thị
          dân 0 tới 5/2028. Tỷ lệ y tế đổi mỗi tháng 3; lương chuẩn đổi khi công ty xét lại (thường
          tháng 9).
        </p>
        <Button
          type="button"
          size="sm"
          className="self-start"
          onClick={saveBase}
          disabled={pending}
        >
          Lưu mức chuẩn
        </Button>
      </details>
    </div>
  );
}
