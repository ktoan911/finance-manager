"use client";

import { showCurrencyChanged } from "@/hooks/use-action-form";

import { useMoney, useMoneyEpoch } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, FileUp, Loader2, TriangleAlert } from "lucide-react";
import {
  transactionQueryToSearchParams,
  type AccountRef,
  type CategoryRef,
  type Result,
} from "@/contracts";
import {
  CSV_DELIMITERS,
  IMPORT_ENCODINGS,
  MAX_IMPORT_FILE_BYTES,
  type AbandonImportInput,
  type CommitImportInput,
  type CsvDelimiter,
  type ImportEncoding,
  type ImportMappingData,
  type ImportPreviewVM,
  type ImportResultVM,
  type ImportRowDecision,
  type ImportRowVM,
  type PreviewImportInput,
} from "@/contracts/wave3";
import { addDays, type LocalDate } from "@/domain/dates";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { FormError, NativeSelect } from "@/components/forms/field";
import { Notice } from "@/components/states/notice";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fmtDate, fmtDateFull } from "@/lib/ui/format";
import { cn } from "@/lib/utils";
import {
  DELIMITER_LABELS,
  ENCODING_LABELS,
  fileToBase64,
  formatBytes,
  mappingFromRoles,
  ROLE_LABELS,
  rolesFromMapping,
  STATUS_LABELS,
  STEP_LABELS,
  type ColumnRole,
} from "./import-labels";
import {
  ImportAiAssist,
  RuleSuggestions,
  ruleCandidates,
  type CreateRuleAction,
  type SuggestCategoriesAction,
} from "./import-ai";

export interface ImportActions {
  previewImport: (input: PreviewImportInput) => Promise<Result<ImportPreviewVM>>;
  commitImport: (input: CommitImportInput) => Promise<Result<ImportResultVM>>;
  abandonImport: (input: AbandonImportInput) => Promise<Result<{ batchId: string }>>;
  /** UX #13: AI gán danh mục cho dòng còn trống (chỉ có khi trợ lý AI bật). */
  suggestCategories?: SuggestCategoriesAction;
  /** UX #13: tạo quy tắc từ các gán mới sau khi nhập. */
  createRule?: CreateRuleAction;
}

type Step = 1 | 2 | 3 | 4 | "done";
type RowFilter = "all" | "needs" | "error" | "duplicate" | "exists" | "ready" | "skipped";
/** UI3-7: dòng chỉ "Sẵn sàng nhập" khi đủ điều kiện như nút Tiếp tục kiểm. */
type Readiness = "ready" | "needs" | "skipped";

const ROW_PAGE = 100;

export function ImportWizard({
  accounts,
  categories,
  today,
  initialAccountId,
  actions,
}: {
  accounts: AccountRef[];
  categories: CategoryRef[];
  today: LocalDate;
  initialAccountId?: string;
  actions: ImportActions;
}) {
  const money = useMoney();
  const moneyEpoch = useMoneyEpoch();
  const active = accounts.filter((a) => !a.archived);
  const [step, setStep] = useState<Step>(1);
  const [accountId, setAccountId] = useState(
    initialAccountId && active.some((a) => a.id === initialAccountId)
      ? initialAccountId
      : (active[0]?.id ?? ""),
  );
  const [file, setFile] = useState<{ name: string; size: number; base64: string } | null>(null);
  const [encoding, setEncoding] = useState<ImportEncoding | "">("");
  const [delimiter, setDelimiter] = useState<CsvDelimiter | "">("");
  const [preview, setPreview] = useState<ImportPreviewVM | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [roles, setRoles] = useState<ColumnRole[]>([]);
  const [dateOrder, setDateOrder] = useState<ImportMappingData["dateOrder"]>("auto");
  const [negativeIs, setNegativeIs] = useState<"outflow" | "inflow">("outflow");
  const [hasHeader, setHasHeader] = useState(true);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<Record<number, ImportRowDecision | null>>({});
  const [rowCategories, setRowCategories] = useState<Record<number, string>>({});
  /** UX #13: dòng → danh mục AI đã gợi ý (nhãn "Gợi ý AI" khi người dùng chưa đổi). */
  const [aiLines, setAiLines] = useState<Record<number, string>>({});
  /** Tài khoản đối ứng khi nhập thành chuyển nội bộ; `""` = người dùng chọn ghi là chi/thu. */
  const [rowTransfers, setRowTransfers] = useState<Record<number, string>>({});
  const [lineErrors, setLineErrors] = useState<Record<number, string[]>>({});
  const [filter, setFilter] = useState<RowFilter>("all");
  const [shown, setShown] = useState(ROW_PAGE);
  const [comparing, setComparing] = useState<number | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResultVM | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [saveProfile, setSaveProfile] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const fileInputId = useId();
  const dirty = Object.keys(decisions).length > 0 || Object.keys(rowCategories).length > 0;
  const account = active.find((a) => a.id === accountId);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const runPreview = async (
    f: { name: string; base64: string },
    opts: {
      encoding?: ImportEncoding | "";
      delimiter?: CsvDelimiter | "";
      mapping?: ImportMappingData;
      accountId?: string;
    } = {},
  ): Promise<ImportPreviewVM | null> => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setError(null);
    setBusy(opts.mapping ? "Đang kiểm tra từng dòng…" : "Đang đọc tệp…");
    try {
      const enc = opts.encoding ?? encoding;
      const del = opts.delimiter ?? delimiter;
      const r = await actions.previewImport({
        accountId: opts.accountId ?? accountId,
        fileName: f.name,
        fileBase64: f.base64,
        ...(enc ? { encoding: enc } : {}),
        ...(del ? { delimiter: del } : {}),
        ...(opts.mapping ? { mapping: opts.mapping } : {}),
      });
      if (!r.ok) {
        setError(r.error.fieldErrors?.file?.[0] ?? r.error.message);
        return null;
      }
      setPreview(r.data);
      return r.data;
    } catch {
      setError("Không đọc được tệp CSV. Chọn tệp khác hoặc kiểm tra mã hóa.");
      return null;
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const resetDraft = () => {
    setDecisions({});
    setRowCategories({});
    setAiLines({});
    setFilter("all");
    setShown(ROW_PAGE);
    setComparing(null);
    setResult(null);
    setCommitError(null);
  };

  const loadFile = async (f: File) => {
    setError(null);
    if (f.size === 0) return setError("Tệp không có dòng dữ liệu.");
    if (f.size > MAX_IMPORT_FILE_BYTES) {
      return setError(`Tệp vượt giới hạn ${formatBytes(MAX_IMPORT_FILE_BYTES)}.`);
    }
    if (preview) void actions.abandonImport({ batchId: preview.batchId }).catch(() => undefined);
    resetDraft();
    setPreview(null);
    const base64 = await fileToBase64(f);
    const next = { name: f.name, size: f.size, base64 };
    setFile(next);
    const p = await runPreview(next);
    if (p) {
      setRoles(rolesFromMapping(p.mapping, columnCountOf(p)));
      setDateOrder(p.mapping.dateOrder);
      setHasHeader(p.mapping.hasHeader);
      if (p.mapping.amount.kind === "signed") setNegativeIs(p.mapping.amount.negativeIs);
    }
  };

  const chooseFile = (f: File | undefined) => {
    if (!f) return;
    if (dirty) setPendingFile(f);
    else void loadFile(f);
  };

  const rereadWith = async (opts: {
    encoding?: ImportEncoding | "";
    delimiter?: CsvDelimiter | "";
  }) => {
    if (!file) return;
    const p = await runPreview(file, opts);
    if (p) setRoles(rolesFromMapping(p.mapping, columnCountOf(p)));
  };

  const goCheck = async () => {
    if (!preview || !file) return;
    const m = mappingFromRoles(roles, preview.mapping, { dateOrder, negativeIs, hasHeader });
    if (!m.ok) {
      setMappingError(m.message);
      return;
    }
    setMappingError(null);
    const p = await runPreview(file, { mapping: m.mapping });
    if (!p) return;
    if (p.mappingIssues.length > 0) {
      setMappingError(p.mappingIssues.map((i) => i.message).join(" "));
      return;
    }
    setStep(3);
  };

  const rows = useMemo(() => preview?.rows ?? [], [preview]);
  const decisionOf = (r: ImportRowVM): ImportRowDecision | null =>
    r.line in decisions ? (decisions[r.line] ?? null) : r.decision;
  const setDecision = (line: number, d: ImportRowDecision | null) =>
    setDecisions((prev) => ({ ...prev, [line]: d }));

  const transferOf = (r: ImportRowVM): string | null =>
    r.line in rowTransfers
      ? rowTransfers[r.line] || null
      : (r.suggestedTransfer?.account.id ?? null);
  const categoryOf = (r: ImportRowVM): string | null =>
    rowCategories[r.line] || r.suggestedCategory?.id || null;
  const readinessOf = (r: ImportRowVM): Readiness => {
    const d = decisionOf(r);
    if (d === "skip") return "skipped";
    if (r.status === "error" || d === null) return "needs";
    if (!transferOf(r) && !categoryOf(r)) return "needs";
    return "ready";
  };

  const stats = useMemo(() => {
    const dec = (r: ImportRowVM) => (r.line in decisions ? decisions[r.line] : r.decision);
    const transfer = (r: ImportRowVM) =>
      r.line in rowTransfers
        ? rowTransfers[r.line] || null
        : (r.suggestedTransfer?.account.id ?? null);
    const toImport = rows.filter((r) => {
      const d = dec(r);
      return r.status !== "error" && (d === "import" || d === "keep_both");
    });
    const undecided = rows.filter((r) => dec(r) === null || dec(r) === undefined);
    const missingCategory = toImport.filter(
      (r) => !transfer(r) && !(rowCategories[r.line] || r.suggestedCategory?.id),
    );
    const transfers = toImport.filter((r) => transfer(r)).length;
    const skipped = rows.filter((r) => dec(r) === "skip");
    const dates = toImport.flatMap((r) => (r.date ? [r.date] : [])).sort();
    return {
      toImport,
      undecided,
      missingCategory,
      transfers,
      skipped,
      keptBoth: toImport.filter((r) => dec(r) === "keep_both").length,
      inflow: toImport.reduce((s, r) => s + Math.max(0, r.signedAmount ?? 0), 0),
      outflow: toImport.reduce((s, r) => s + Math.max(0, -(r.signedAmount ?? 0)), 0),
      min: dates[0] as LocalDate | undefined,
      max: dates[dates.length - 1] as LocalDate | undefined,
      errors: rows.filter((r) => r.status === "error").length,
      duplicates: rows.filter(
        (r) => r.status === "possible_duplicate" || r.status === "external_id_conflict",
      ).length,
    };
  }, [rows, decisions, rowCategories, rowTransfers]);

  const commit = async () => {
    if (!preview || inFlight.current) return;
    inFlight.current = true;
    setCommitError(null);
    setBusy("Đang nhập giao dịch…");
    try {
      const r = await actions.commitImport({
        moneyEpoch,
        batchId: preview.batchId,
        idempotencyKey: preview.idempotencyKey,
        decisions: rows.flatMap((row): CommitImportInput["decisions"] => {
          const d = decisionOf(row);
          if (!d) return [];
          if (d === "skip") return [{ line: row.line, decision: d, categoryId: null }];
          const transferAccountId = transferOf(row);
          return [
            transferAccountId
              ? { line: row.line, decision: d, transferAccountId }
              : {
                  line: row.line,
                  decision: d,
                  categoryId: categoryOf(row),
                  transferAccountId: null,
                },
          ];
        }),
        ...(saveProfile && account ? { saveProfileAs: `Sao kê ${account.name}` } : {}),
      });
      if (r.ok) {
        if (r.replayed) toast.info("Lần nhập này đã được ghi trước đó. Đây là kết quả cũ.");
        setResult(r.data);
        setConfirmOpen(false);
        setStep("done");
      } else if (showCurrencyChanged(r.error)) {
        setConfirmOpen(false);
        setCommitError(r.error.message);
      } else if (r.error.code === "CONFLICT") {
        setConfirmOpen(false);
        setCommitError("Dữ liệu đã đổi từ lúc xem trước. Kiểm tra các dòng được đánh dấu.");
        setStep(3);
      } else {
        const byLine: Record<number, string[]> = {};
        for (const [k, msgs] of Object.entries(r.error.fieldErrors ?? {})) {
          const m = /(\d+)/.exec(k);
          if (m) byLine[Number(m[1])] = msgs;
        }
        setLineErrors(byLine);
        const lineMsgs = Object.values(byLine).flat();
        setCommitError(
          `Chưa nhập được các dòng đã chọn. Bản nhập nháp vẫn còn. ${lineMsgs.length ? lineMsgs.slice(0, 3).join(" ") : r.error.message}`,
        );
        if (lineMsgs.length) {
          setConfirmOpen(false);
          setStep(3);
        }
      }
    } catch {
      setCommitError("Chưa xác nhận được kết quả. Thử lại để kiểm tra lần nhập hiện tại.");
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const stepIndex = step === "done" ? 4 : step;
  const stepTitle = step === "done" ? "Kết quả" : STEP_LABELS[step - 1];

  return (
    <div className="flex flex-col gap-5" data-testid="import-wizard">
      <ol aria-label="Các bước nhập CSV" className="hidden gap-2 md:flex">
        {STEP_LABELS.map((label, i) => {
          const n = i + 1;
          const current = stepIndex === n && step !== "done";
          return (
            <li
              key={label}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex min-h-11 flex-1 items-center gap-2 rounded-lg border px-3 text-sm font-medium",
                current
                  ? "border-primary bg-accent text-accent-foreground"
                  : n < stepIndex || step === "done"
                    ? "border-border bg-card text-foreground"
                    : "border-border bg-card text-muted-foreground",
              )}
            >
              <span className="num">{n}.</span> {label}
            </li>
          );
        })}
      </ol>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="text-block font-[650] outline-none lg:text-block-lg"
        data-testid="import-step-heading"
      >
        <span className="md:hidden">Bước {stepIndex}/4 · </span>
        {stepTitle}
      </h2>
      <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {busy ? (
          <span className="inline-flex items-center gap-2">
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
            {busy}
          </span>
        ) : null}
      </p>

      {step === 1 ? (
        <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="imp-account" className="text-sm font-medium">
                Tài khoản mặc định
              </label>
              <NativeSelect
                id="imp-account"
                value={accountId}
                onChange={(e) => {
                  setAccountId(e.target.value);
                  if (file) void runPreview(file, { accountId: e.target.value });
                }}
              >
                {active.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="imp-encoding" className="text-sm font-medium">
                Mã hóa
              </label>
              <NativeSelect
                id="imp-encoding"
                value={encoding}
                onChange={(e) => {
                  const v = e.target.value as ImportEncoding | "";
                  setEncoding(v);
                  void rereadWith({ encoding: v });
                }}
              >
                <option value="">Tự nhận dạng</option>
                {IMPORT_ENCODINGS.map((e) => (
                  <option key={e} value={e}>
                    {ENCODING_LABELS[e]}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="imp-delimiter" className="text-sm font-medium">
                Dấu phân cách
              </label>
              <NativeSelect
                id="imp-delimiter"
                value={delimiter}
                onChange={(e) => {
                  const v = e.target.value as CsvDelimiter | "";
                  setDelimiter(v);
                  void rereadWith({ delimiter: v });
                }}
              >
                <option value="">Tự nhận dạng</option>
                {CSV_DELIMITERS.map((d) => (
                  <option key={d} value={d}>
                    {DELIMITER_LABELS[d]}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              chooseFile(e.dataTransfer.files[0]);
            }}
            className={cn(
              "flex flex-col items-start gap-3 rounded-xl border-2 border-dashed p-5 sm:items-center sm:text-center",
              dragOver ? "border-primary bg-accent/40" : "border-border",
            )}
          >
            <FileUp aria-hidden="true" className="size-6 text-muted-foreground" />
            <p className="text-sm">Kéo tệp CSV vào đây hoặc chọn tệp</p>
            <input
              ref={fileInputRef}
              id={fileInputId}
              type="file"
              accept=".csv,text/csv,text/plain"
              className="sr-only"
              data-testid="import-file-input"
              onChange={(e) => {
                chooseFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button type="button" onClick={() => fileInputRef.current?.click()}>
              {file ? "Đổi tệp" : "Chọn tệp CSV"}
            </Button>
            <label htmlFor={fileInputId} className="sr-only">
              Tệp CSV
            </label>
            <p className="text-caption font-medium text-muted-foreground">
              UTF-8, UTF-8 có BOM hoặc Shift-JIS / CP932 · tối đa{" "}
              {formatBytes(MAX_IMPORT_FILE_BYTES)}
            </p>
          </div>

          <FormError message={error} />

          {file && preview ? (
            <div className="flex flex-col gap-3" data-testid="import-file-summary">
              <p className="text-sm">
                <span className="font-medium">{file.name}</span> · {formatBytes(file.size)} · Đã
                nhận dạng {ENCODING_LABELS[preview.decode.encoding]} ·{" "}
                {DELIMITER_LABELS[preview.delimiter]} ·{" "}
                <span className="num">{preview.counts.total}</span> dòng
              </p>
              {preview.decode.replacementCount > 0 || preview.decode.confidence === "low" ? (
                <Notice tone="warning" role="status">
                  Chữ hiển thị bị lỗi? Thử chọn mã hóa khác.
                  {preview.decode.alternatives.length
                    ? ` Có thể là ${preview.decode.alternatives.map((a) => ENCODING_LABELS[a]).join(", ")}.`
                    : ""}
                </Notice>
              ) : null}
              <SampleTable preview={preview} />
            </div>
          ) : null}

          <div className="flex flex-wrap justify-between gap-2">
            <Button asChild variant="outline">
              <Link href="/giao-dich">Hủy</Link>
            </Button>
            <Button
              type="button"
              disabled={!preview || Boolean(busy)}
              onClick={() => setStep(2)}
              data-testid="import-next"
            >
              Tiếp tục
            </Button>
          </div>
        </section>
      ) : null}

      {step === 2 && preview ? (
        <section className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-5">
          <p className="text-sm text-muted-foreground">
            {preview.fileName} · {ENCODING_LABELS[preview.decode.encoding]} · Tài khoản{" "}
            {account?.name}
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="imp-date-order" className="text-sm font-medium">
                Định dạng ngày
              </label>
              <NativeSelect
                id="imp-date-order"
                value={dateOrder}
                onChange={(e) => setDateOrder(e.target.value as ImportMappingData["dateOrder"])}
              >
                <option value="auto">Tự nhận dạng</option>
                <option value="ymd">Đọc theo năm/tháng/ngày</option>
                <option value="dmy">Đọc theo ngày/tháng/năm</option>
                <option value="mdy">Đọc theo tháng/ngày/năm</option>
              </NativeSelect>
            </div>
            {roles.includes("amount") ? (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="imp-sign" className="text-sm font-medium">
                  Quy ước dấu tiền
                </label>
                <NativeSelect
                  id="imp-sign"
                  value={negativeIs}
                  onChange={(e) => setNegativeIs(e.target.value as "outflow" | "inflow")}
                >
                  <option value="outflow">Số âm là tiền ra</option>
                  <option value="inflow">Số dương là tiền ra</option>
                </NativeSelect>
              </div>
            ) : null}
            <label className="flex min-h-11 items-center gap-3 self-end">
              <input
                type="checkbox"
                checked={hasHeader}
                onChange={(e) => setHasHeader(e.target.checked)}
                className="size-4 accent-[var(--primary)]"
              />
              <span className="text-sm">Dòng đầu tiên là tiêu đề</span>
            </label>
          </div>
          <MappingTable preview={preview} roles={roles} onChange={setRoles} />
          <p className="text-caption font-medium text-muted-foreground">
            Tài khoản lấy theo Tài khoản mặc định. Số tiền được chuẩn hóa thành nguyên{" "}
            {money.unitWord}; tiền ra là chi, tiền vào là thu hoặc hoàn tiền.
          </p>
          <FormError message={mappingError ?? error} />
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="outline" onClick={() => setStep(1)}>
              Quay lại
            </Button>
            <Button
              type="button"
              onClick={goCheck}
              disabled={Boolean(busy)}
              data-testid="import-next"
            >
              Tiếp tục
            </Button>
          </div>
        </section>
      ) : null}

      {step === 3 && preview ? (
        <section className="flex flex-col gap-4" data-testid="import-check">
          {commitError ? <FormError message={commitError} /> : null}
          <div className="flex flex-wrap gap-2" role="group" aria-label="Lọc dòng">
            {(
              [
                ["all", "Tất cả dòng", rows.length],
                ["needs", "Cần xử lý", rows.filter((r) => readinessOf(r) === "needs").length],
                ["error", "Có lỗi", stats.errors],
                ["duplicate", "Có thể trùng", stats.duplicates],
                ["exists", "Đã có", preview.counts.alreadyExists],
                ["ready", "Sẵn sàng nhập", rows.filter((r) => readinessOf(r) === "ready").length],
                ["skipped", "Bỏ qua", stats.skipped.length],
              ] as const
            ).map(([key, label, n]) => (
              <Button
                key={key}
                type="button"
                size="sm"
                variant={filter === key ? "default" : "outline"}
                aria-pressed={filter === key}
                className="min-h-11"
                onClick={() => {
                  setFilter(key);
                  setShown(ROW_PAGE);
                }}
              >
                {label} <span className="num">({n})</span>
              </Button>
            ))}
          </div>
          {actions.suggestCategories ? (
            <ImportAiAssist
              rows={stats.missingCategory}
              suggest={actions.suggestCategories}
              onSuggested={(byLine) => {
                setRowCategories((p) => ({ ...byLine, ...p }));
                setAiLines((p) => ({ ...p, ...byLine }));
              }}
            />
          ) : null}
          <RowList
            rows={rows.filter((r) => matchesFilter(r, readinessOf(r), filter)).slice(0, shown)}
            aiLines={aiLines}
            today={today}
            categories={categories}
            decisionOf={decisionOf}
            setDecision={setDecision}
            rowCategories={rowCategories}
            setRowCategory={(line, id) => setRowCategories((p) => ({ ...p, [line]: id }))}
            accounts={active.filter((a) => a.id !== preview.account.id)}
            transferOf={transferOf}
            setRowTransfer={(line, id) => setRowTransfers((p) => ({ ...p, [line]: id }))}
            lineErrors={lineErrors}
            comparing={comparing}
            setComparing={setComparing}
            readinessOf={readinessOf}
          />
          {rows.filter((r) => matchesFilter(r, readinessOf(r), filter)).length > shown ? (
            <Button type="button" variant="outline" onClick={() => setShown((s) => s + ROW_PAGE)}>
              Hiện thêm dòng
            </Button>
          ) : null}
          <div
            className="mt-3 flex flex-col gap-2 rounded-xl border border-border bg-popover p-3 sm:flex-row sm:items-center sm:justify-between"
            data-testid="import-check-summary"
          >
            <p className="num text-sm" aria-live="polite">
              {rows.filter((r) => readinessOf(r) === "ready").length} dòng sẵn sàng nhập ·{" "}
              {rows.filter((r) => readinessOf(r) === "needs").length} dòng cần xử lý ·{" "}
              {stats.skipped.length} bỏ qua
              {stats.missingCategory.length > 0 ? (
                <span className="block font-semibold text-negative">
                  Còn {stats.missingCategory.length} dòng cần chọn danh mục.
                </span>
              ) : null}
              {stats.undecided.length > 0 ? (
                <span className="block font-semibold text-negative">
                  Còn {stats.undecided.length} dòng cần sửa hoặc quyết định.
                </span>
              ) : null}
            </p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => setStep(2)}>
                Quay lại
              </Button>
              <Button
                type="button"
                disabled={stats.undecided.length > 0 || stats.missingCategory.length > 0}
                onClick={() => setStep(4)}
                data-testid="import-next"
              >
                Tiếp tục
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      {step === 4 && preview ? (
        <section
          className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 lg:p-5"
          data-testid="import-confirm"
        >
          {stats.toImport.length === 0 ? (
            <Notice
              title="Không còn dòng để nhập."
              action={
                <Button asChild variant="outline">
                  <Link href="/giao-dich">Về Giao dịch</Link>
                </Button>
              }
            >
              Mọi dòng đều đã bỏ qua.
            </Notice>
          ) : (
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Sẽ nhập</dt>
              <dd className="num text-right font-semibold">
                {stats.toImport.length} dòng
                {stats.keptBoth ? ` (gồm ${stats.keptBoth} giữ cả hai)` : ""}
              </dd>
              <dt className="text-muted-foreground">Bỏ qua</dt>
              <dd className="num text-right">
                {stats.skipped.length} dòng
                {stats.skipped.length ? ` (${skipReasons(stats.skipped)})` : ""}
              </dd>
              <dt className="text-muted-foreground">Tài khoản</dt>
              <dd className="text-right">{preview.account.name}</dd>
              <dt className="text-muted-foreground">Khoảng ngày</dt>
              <dd className="num text-right">
                {stats.min && stats.max
                  ? `${fmtDate(stats.min, today)}–${fmtDate(stats.max, today)}`
                  : "—"}
              </dd>
              <dt className="text-muted-foreground">Tổng tiền vào</dt>
              <dd className="num text-right text-positive">
                {money.format(stats.inflow, { sign: "always" })}
              </dd>
              <dt className="text-muted-foreground">Tổng tiền ra</dt>
              <dd className="num text-right">{money.format(-stats.outflow)}</dd>
            </dl>
          )}
          <label className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              checked={saveProfile}
              onChange={(e) => setSaveProfile(e.target.checked)}
              className="size-4 accent-[var(--primary)]"
            />
            <span className="text-sm">Lưu ánh xạ cột cho {preview.account.name}</span>
          </label>
          <FormError message={commitError} />
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="outline" onClick={() => setStep(3)}>
              Kiểm tra lại
            </Button>
            <Button
              type="button"
              disabled={stats.toImport.length === 0 || stats.undecided.length > 0}
              onClick={() => {
                setCommitError(null);
                setConfirmOpen(true);
              }}
              data-testid="import-confirm-open"
            >
              Xác nhận nhập
            </Button>
          </div>
        </section>
      ) : null}

      {step === "done" && result && preview ? (
        <section
          className="flex flex-col gap-3 rounded-xl border border-positive/40 bg-positive-surface p-5"
          data-testid="import-result"
        >
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 aria-hidden="true" className="size-5 text-positive" />
            Đã nhập {result.importedCount} giao dịch.
          </p>
          <p className="text-sm">Đã bỏ qua {result.skippedCount} dòng.</p>
          <p className="num text-sm text-muted-foreground">Lần nhập {result.batchId}</p>
          {actions.createRule ? (
            <RuleSuggestions
              categories={categories}
              createRule={actions.createRule}
              candidates={ruleCandidates(
                stats.toImport
                  .filter((r) => !transferOf(r))
                  .map((r) => ({
                    description: r.description,
                    categoryId: categoryOf(r),
                    fromRule: !(r.line in rowCategories) && r.suggestedBy !== "history",
                  })),
              )}
            />
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href={importedTxHref(preview.account.id, result.dateRange, today)}>
                Xem giao dịch đã nhập
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={reconcileHref(preview.account.id, result.dateRange, result.batchId)}>
                Đối soát tài khoản
              </Link>
            </Button>
          </div>
        </section>
      ) : null}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Nhập ${stats.toImport.length} dòng đã kiểm tra?`}
        cancelLabel="Kiểm tra lại"
        confirmLabel="Xác nhận nhập"
        pendingLabel="Đang nhập giao dịch…"
        pending={busy === "Đang nhập giao dịch…"}
        onConfirm={commit}
        error={commitError}
      >
        <p className="num">
          Ghi vào 1 tài khoản ({preview?.account.name}) từ{" "}
          {stats.min ? fmtDateFull(stats.min) : "—"} đến {stats.max ? fmtDateFull(stats.max) : "—"}.
        </p>
        <p className="num">{stats.skipped.length} dòng đã bỏ qua.</p>
        <p>Gửi lại cùng lần nhập sẽ trả kết quả cũ, không nhập hai lần.</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingFile !== null}
        onOpenChange={(o) => !o && setPendingFile(null)}
        title="Bỏ bản nhập đang sửa?"
        cancelLabel="Quay lại"
        confirmLabel="Đổi tệp"
        onConfirm={() => {
          const f = pendingFile;
          setPendingFile(null);
          if (f) void loadFile(f);
        }}
      >
        <p>Ánh xạ và phần sửa dòng của tệp hiện tại sẽ bị bỏ.</p>
      </ConfirmDialog>
    </div>
  );
}

function columnCountOf(p: ImportPreviewVM): number {
  return Math.max(p.header?.length ?? 0, ...p.rows.slice(0, 20).map((r) => r.cells.length), 0);
}

function matchesFilter(r: ImportRowVM, ready: Readiness, f: RowFilter): boolean {
  switch (f) {
    case "all":
      return true;
    case "needs":
      return ready === "needs";
    case "ready":
      return ready === "ready";
    case "error":
      return r.status === "error";
    case "duplicate":
      return r.status === "possible_duplicate" || r.status === "external_id_conflict";
    case "exists":
      return r.status === "already_exists";
    case "skipped":
      return ready === "skipped";
  }
}

function skipReasons(rows: ImportRowVM[]): string {
  const n = (s: ImportRowVM["status"]) => rows.filter((r) => r.status === s).length;
  const parts = [
    n("error") ? `${n("error")} có lỗi` : null,
    n("already_exists") ? `${n("already_exists")} đã có` : null,
    n("possible_duplicate") + n("external_id_conflict")
      ? `${n("possible_duplicate") + n("external_id_conflict")} nghi trùng`
      : null,
    n("new") ? `${n("new")} bỏ chủ động` : null,
  ].filter(Boolean);
  return parts.join(", ");
}

function importedTxHref(
  accountId: string,
  range: { min: LocalDate; max: LocalDate } | null,
  today: LocalDate,
): string {
  const p = transactionQueryToSearchParams({
    accountId,
    time: range
      ? { kind: "custom", start: range.min, endExclusive: addDays(range.max, 1) }
      : { kind: "month", anchor: today },
  });
  return `/giao-dich?${p.toString()}`;
}

export function reconcileHref(
  accountId: string,
  range: { min: LocalDate; max: LocalDate } | null,
  batchId?: string,
): string {
  const p = new URLSearchParams();
  if (range) {
    p.set("from", range.min);
    p.set("to", range.max);
  }
  if (batchId) p.set("batch", batchId);
  return `/tai-khoan/${encodeURIComponent(accountId)}/doi-soat?${p.toString()}`;
}

function SampleTable({ preview }: { preview: ImportPreviewVM }) {
  const sample = preview.rows.slice(0, 4);
  const cols = columnCountOf(preview);
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">Dòng mẫu đọc được từ tệp</caption>
        {preview.header ? (
          <thead className="bg-muted">
            <tr>
              <th scope="col" className="px-3 py-2 text-left font-semibold">
                Dòng
              </th>
              {preview.header.map((h, i) => (
                <th
                  key={i}
                  scope="col"
                  className="px-3 py-2 text-left font-semibold whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {sample.map((r) => (
            <tr key={r.line} className="border-t border-border">
              <th scope="row" className="num px-3 py-2 text-left font-medium">
                {r.line}
              </th>
              {Array.from({ length: cols }, (_, i) => (
                <td key={i} className="px-3 py-2 whitespace-nowrap">
                  {r.cells[i] ?? ""}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MappingTable({
  preview,
  roles,
  onChange,
}: {
  preview: ImportPreviewVM;
  roles: ColumnRole[];
  onChange: (roles: ColumnRole[]) => void;
}) {
  const sampleRow = preview.rows.find((r) => r.status !== "error") ?? preview.rows[0];
  return (
    <ul
      className="flex flex-col divide-y divide-border rounded-lg border border-border"
      data-testid="mapping-table"
    >
      <li className="hidden grid-cols-3 gap-3 bg-muted px-3 py-2 text-sm font-semibold md:grid">
        <span>Cột trong tệp</span>
        <span>Cột trong Sổ Tiền</span>
        <span>Giá trị mẫu</span>
      </li>
      {roles.map((role, i) => {
        const name = preview.header?.[i] || `Cột ${i + 1}`;
        const id = `map-col-${i}`;
        return (
          <li key={i} className="grid gap-2 px-3 py-2 md:grid-cols-3 md:items-center md:gap-3">
            <label htmlFor={id} className="font-medium">
              {name}
            </label>
            <NativeSelect
              id={id}
              value={role}
              onChange={(e) => {
                const next = [...roles];
                next[i] = e.target.value as ColumnRole;
                onChange(next);
              }}
            >
              <option value="">Bỏ qua cột</option>
              {(Object.keys(ROLE_LABELS) as Exclude<ColumnRole, "">[]).map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </NativeSelect>
            <span className="truncate text-sm text-muted-foreground">
              <span className="md:hidden">Giá trị mẫu · </span>
              {sampleRow?.cells[i] || "—"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function RowList({
  rows,
  today,
  categories,
  decisionOf,
  setDecision,
  rowCategories,
  setRowCategory,
  accounts,
  transferOf,
  setRowTransfer,
  lineErrors,
  readinessOf,
  comparing,
  setComparing,
  aiLines,
}: {
  rows: ImportRowVM[];
  today: LocalDate;
  categories: CategoryRef[];
  decisionOf: (r: ImportRowVM) => ImportRowDecision | null;
  setDecision: (line: number, d: ImportRowDecision | null) => void;
  rowCategories: Record<number, string>;
  setRowCategory: (line: number, id: string) => void;
  accounts: AccountRef[];
  transferOf: (r: ImportRowVM) => string | null;
  setRowTransfer: (line: number, id: string) => void;
  lineErrors: Record<number, string[]>;
  readinessOf: (r: ImportRowVM) => Readiness;
  comparing: number | null;
  setComparing: (line: number | null) => void;
  aiLines: Record<number, string>;
}) {
  const money = useMoney();
  const usable = (r: ImportRowVM) =>
    categories.filter(
      (c) => !c.archived && ((r.signedAmount ?? 0) > 0 ? true : c.kind === "expense"),
    );
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-border p-4 text-sm">
        Không có dòng nào trong nhóm này.
      </p>
    );
  }
  return (
    <ul className="flex flex-col gap-2" data-testid="import-rows">
      {rows.map((r) => {
        const d = decisionOf(r);
        const skipped = d === "skip";
        const catId = rowCategories[r.line] ?? r.suggestedCategory?.id ?? "";
        const dup = r.duplicates[0];
        return (
          <li
            key={r.line}
            data-testid={`import-row-${r.line}`}
            className={cn(
              "flex flex-col gap-2 rounded-xl border bg-card p-3",
              r.status === "error" && !skipped ? "border-negative/50" : "border-border",
              skipped && "bg-muted/40",
            )}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2">
                <span className="num font-semibold">Dòng {r.line}</span>
                {r.status === "new" && readinessOf(r) === "needs" ? (
                  <Badge variant="secondary" className="bg-warning-surface text-warning">
                    <TriangleAlert aria-hidden="true" />
                    Cần chọn danh mục
                  </Badge>
                ) : (
                  <Badge
                    variant="secondary"
                    className={cn(r.status === "error" && "bg-negative-surface text-negative")}
                  >
                    {r.status === "error" ? <TriangleAlert aria-hidden="true" /> : null}
                    {STATUS_LABELS[r.status]}
                  </Badge>
                )}
                {skipped ? <Badge variant="outline">Bỏ qua</Badge> : null}
                {d === "keep_both" ? <Badge variant="outline">Giữ cả hai</Badge> : null}
              </span>
              <span className="num text-sm">
                {r.date ? fmtDate(r.date, today) : "—"} ·{" "}
                {r.signedAmount === null ? (
                  "—"
                ) : (
                  <span className={cn("font-semibold", r.signedAmount > 0 && "text-positive")}>
                    {money.format(r.signedAmount, { sign: r.signedAmount > 0 ? "always" : "auto" })}
                  </span>
                )}
              </span>
            </div>
            <p className="text-sm">{r.description ?? r.cells.join(" · ")}</p>
            {r.issues.length ? (
              <ul className="flex flex-col gap-1 text-sm font-medium text-negative">
                {r.issues.map((i, k) => (
                  <li key={k}>
                    {i.message}
                    {i.value ? (
                      <span className="text-muted-foreground"> · Giá trị trong tệp: {i.value}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {r.status === "possible_duplicate" && dup ? (
              <p className="text-sm text-warning">
                Có thể trùng vì cùng ngày, số tiền và nội dung
                {dup.source === "file" ? ` với dòng ${dup.line}` : " với giao dịch đã có"}. Kiểm tra
                trước khi giữ cả hai.
              </p>
            ) : null}
            {r.status === "external_id_conflict" ? (
              <p className="text-sm text-warning">
                Mã ngoài {r.externalId} đã được dùng nhưng chi tiết hai khoản khác nhau.
              </p>
            ) : null}
            {r.status === "already_exists" ? (
              <p className="text-sm text-muted-foreground">
                Đã có giao dịch với mã ngoài {r.externalId ?? "—"}.
              </p>
            ) : null}
            {comparing === r.line && dup ? (
              <div
                className="grid gap-2 rounded-lg bg-muted p-3 text-sm sm:grid-cols-2"
                data-testid="duplicate-compare"
              >
                <div>
                  <p className="font-semibold">Dòng {r.line} (tệp này)</p>
                  <p className="num">
                    {r.date ? fmtDateFull(r.date) : "—"} ·{" "}
                    {r.signedAmount === null ? "—" : money.format(r.signedAmount)}
                  </p>
                  <p>{r.description}</p>
                </div>
                <div>
                  <p className="font-semibold">
                    {dup.source === "file" ? `Dòng ${dup.line}` : "Giao dịch đã có"}
                  </p>
                  <p className="num">
                    {dup.date ? fmtDateFull(dup.date) : "—"} ·{" "}
                    {dup.signedAmount === null ? "—" : money.format(dup.signedAmount)}
                  </p>
                  <p>{dup.description}</p>
                </div>
              </div>
            ) : null}
            {lineErrors[r.line]?.length ? (
              <ul className="text-sm font-medium text-negative" role="alert">
                {lineErrors[r.line]!.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>
            ) : null}
            {r.status !== "error" && !skipped ? (
              <div className="flex flex-col gap-1 sm:max-w-xs">
                <label
                  htmlFor={`row-kind-${r.line}`}
                  className="text-caption font-medium text-muted-foreground"
                >
                  Ghi dòng {r.line} thành
                </label>
                <NativeSelect
                  id={`row-kind-${r.line}`}
                  value={transferOf(r) ?? ""}
                  onChange={(e) => setRowTransfer(r.line, e.target.value)}
                >
                  <option value="">
                    {(r.signedAmount ?? 0) > 0 ? "Thu hoặc hoàn tiền" : "Chi"}
                  </option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      Chuyển nội bộ {(r.signedAmount ?? 0) > 0 ? "từ" : "sang"} {a.name}
                    </option>
                  ))}
                </NativeSelect>
                {r.suggestedTransfer ? (
                  <span className="text-caption font-medium text-muted-foreground">
                    Gợi ý chuyển nội bộ với {r.suggestedTransfer.account.name}. Xác nhận tài khoản
                    nguồn và đích cho khoản chuyển này.
                  </span>
                ) : null}
              </div>
            ) : null}
            {r.status !== "error" && !skipped && !transferOf(r) ? (
              <div className="flex flex-col gap-1 sm:max-w-xs">
                <label
                  htmlFor={`row-cat-${r.line}`}
                  className="text-caption font-medium text-muted-foreground"
                >
                  Danh mục dòng {r.line}
                </label>
                <NativeSelect
                  id={`row-cat-${r.line}`}
                  value={catId}
                  onChange={(e) => setRowCategory(r.line, e.target.value)}
                >
                  <option value="">Chọn danh mục</option>
                  {usable(r).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </NativeSelect>
                {r.suggestedByRule && !(r.line in rowCategories) ? (
                  <span className="text-caption font-medium text-muted-foreground">
                    Gợi ý theo quy tắc {r.suggestedByRule.name}.
                  </span>
                ) : r.suggestedBy === "history" && !(r.line in rowCategories) ? (
                  <span className="text-caption font-medium text-muted-foreground">
                    Gợi ý theo lịch sử cửa hàng.
                  </span>
                ) : aiLines[r.line] && aiLines[r.line] === rowCategories[r.line] ? (
                  <span className="text-caption font-medium text-muted-foreground">
                    Gợi ý AI, xem lại trước khi nhập.
                  </span>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {dup && (r.status === "possible_duplicate" || r.status === "external_id_conflict") ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  aria-expanded={comparing === r.line}
                  onClick={() => setComparing(comparing === r.line ? null : r.line)}
                >
                  So sánh
                </Button>
              ) : null}
              {r.status === "possible_duplicate" && d !== "keep_both" ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => setDecision(r.line, "keep_both")}
                >
                  Giữ cả hai
                </Button>
              ) : null}
              {r.status === "already_exists" && dup?.transactionId ? (
                <Button asChild size="sm" variant="outline" className="min-h-11">
                  <Link href={`/giao-dich?q=${encodeURIComponent(r.description ?? "")}`}>
                    Xem giao dịch đã có
                  </Link>
                </Button>
              ) : null}
              {skipped ? (
                r.status === "already_exists" ? null : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => setDecision(r.line, r.status === "new" ? "import" : null)}
                  >
                    Khôi phục dòng
                  </Button>
                )
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-11"
                  onClick={() => setDecision(r.line, "skip")}
                  aria-label={`Bỏ qua dòng ${r.line}`}
                >
                  Bỏ qua dòng
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
