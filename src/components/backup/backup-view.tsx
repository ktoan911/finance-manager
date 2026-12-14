"use client";

import { useMoney } from "@/components/providers/currency-provider";

import Link from "next/link";
import { useRef, useState } from "react";
import { CheckCircle2, Download, FileJson, Loader2 } from "lucide-react";
import type { Result } from "@/contracts";
import {
  BACKUP_SCHEMA_VERSION,
  MAX_RESTORE_DECOMPRESSED_BYTES,
  MAX_RESTORE_WIRE_BYTES,
  type ConfirmRestoreInput,
  type PreviewRestoreInput,
  type RestorePreviewVM,
  type RestoreResultVM,
} from "@/contracts/wave3";
import type { LocalDate } from "@/domain/dates";
import { fmtDateFull } from "@/lib/ui/format";
import { ConfirmDialog } from "@/components/common/confirm-dialog";
import { Notice } from "@/components/states/notice";
import { Button } from "@/components/ui/button";
import { useActionForm } from "@/hooks/use-action-form";

export interface BackupActions {
  previewRestore: (input: PreviewRestoreInput) => Promise<Result<RestorePreviewVM>>;
  confirmRestore: (input: ConfirmRestoreInput) => Promise<Result<RestoreResultVM>>;
}

const GROUPS: { label: string; match: (t: string) => boolean }[] = [
  { label: "Tài khoản", match: (t) => t === "accounts" },
  { label: "Giao dịch", match: (t) => t.startsWith("transaction") },
  {
    label: "Kỳ và phân bổ",
    match: (t) => /^(budget_periods|budget_allocations|budget_movements|period_)/.test(t),
  },
  { label: "Quỹ", match: (t) => t.startsWith("goal") },
  {
    label: "Kế hoạch",
    match: (t) => /^(planned|recurr|card_|budget_method|budget_template)/.test(t),
  },
  {
    label: "Chi hộ và hoàn tiền",
    match: (t) => /^(people|cost_share|reimbursement|refund)/.test(t),
  },
  { label: "Nhập và đối soát", match: (t) => /^(import_batches|reconciliations)/.test(t) },
  { label: "Cài đặt", match: () => true },
];

const groupOf = (t: string) => GROUPS.find((g) => g.match(t))!.label;

/**
 * Bảng chính của nhóm: số hiển thị là số bản ghi của bảng này (UI3-9: "Giao dịch · 69" ở cả xem trước, hộp xác
 * nhận và kết quả); các bản ghi liên quan (dòng tách, phân bổ…) ghi riêng dưới tên nhóm.
 */
const PRIMARY: Record<string, { table: string; unit: string }> = {
  "Tài khoản": { table: "accounts", unit: "tài khoản" },
  "Giao dịch": { table: "transactions", unit: "giao dịch" },
  "Kỳ và phân bổ": { table: "budget_periods", unit: "kỳ" },
  Quỹ: { table: "goals", unit: "quỹ" },
  "Kế hoạch": { table: "planned_items", unit: "khoản kế hoạch" },
  "Chi hộ và hoàn tiền": { table: "cost_shares", unit: "khoản chia" },
  "Nhập và đối soát": { table: "reconciliations", unit: "lần đối soát" },
};
type Payload = { content: string } | { contentGzipBase64: string };

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/**
 * Chuẩn bị nội dung gửi server (D17): tệp `.json.gz` gửi nguyên dạng nén; tệp `.json` được nén gzip bằng
 * `CompressionStream` nếu trình duyệt hỗ trợ. Trả thêm văn bản JSON đã giải nén để hiện tóm tắt.
 */
async function preparePayload(f: File): Promise<{ payload: Payload; text: string | null }> {
  const bytes = new Uint8Array(await f.arrayBuffer());
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isGzip) {
    let text: string | null = null;
    try {
      text = new TextDecoder().decode(await pipe(bytes, new DecompressionStream("gzip")));
    } catch {
      text = null;
    }
    return { payload: { contentGzipBase64: toBase64(bytes) }, text };
  }
  const text = new TextDecoder().decode(bytes);
  if (typeof CompressionStream === "undefined") return { payload: { content: text }, text };
  return {
    payload: { contentGzipBase64: toBase64(await pipe(bytes, new CompressionStream("gzip"))) },
    text,
  };
}

const wireLength = (p: Payload) => ("content" in p ? p.content.length : p.contentGzipBase64.length);

/** Sao lưu JSON và khôi phục toàn bộ (wave3-spec §6). */
export function BackupView({ actions }: { actions: BackupActions }) {
  const money = useMoney();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{
    name: string;
    payload: Payload;
    exportedAt: string | null;
    txCount: number | null;
  } | null>(null);
  const [preview, setPreview] = useState<RestorePreviewVM | null>(null);
  const [checking, setChecking] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<RestoreResultVM | null>(null);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [stale, setStale] = useState(false);
  const restore = useActionForm();

  const check = async (f: { name: string; payload: Payload }) => {
    setChecking(true);
    setFileError(null);
    setPreview(null);
    setStale(false);
    try {
      const r = await actions.previewRestore({ fileName: f.name, ...f.payload });
      if (r.ok) setPreview(r.data);
      else if (r.error.code === "UNAUTHORIZED") setNeedsLogin(true);
      else setFileError(r.error.fieldErrors?.content?.[0] ?? r.error.message);
    } catch {
      setFileError("Không đọc được tệp JSON.");
    } finally {
      setChecking(false);
    }
  };

  const choose = async (f: File | undefined) => {
    if (!f) return;
    setResult(null);
    if (f.size > MAX_RESTORE_DECOMPRESSED_BYTES) {
      setFile(null);
      setFileError("Tệp vượt giới hạn 50 MB.");
      return;
    }
    let prepared: Awaited<ReturnType<typeof preparePayload>>;
    try {
      prepared = await preparePayload(f);
    } catch {
      setFile(null);
      setFileError("Không đọc được tệp JSON.");
      return;
    }
    if (wireLength(prepared.payload) >= MAX_RESTORE_WIRE_BYTES) {
      setFile(null);
      setFileError("Tệp quá lớn để gửi: sau khi nén cần dưới khoảng 3 MB.");
      return;
    }
    const content = prepared.text ?? "";
    let exportedAt: string | null = null;
    let txCount: number | null = null;
    try {
      const j = JSON.parse(content.replace(/^﻿/, "")) as {
        exportedAt?: string;
        data?: { transactions?: unknown[] };
      };
      exportedAt = typeof j.exportedAt === "string" ? j.exportedAt : null;
      txCount = Array.isArray(j.data?.transactions) ? j.data.transactions.length : null;
    } catch {
      // Server báo lỗi cụ thể; ở đây chỉ để hiện tóm tắt nếu đọc được.
    }
    const next = { name: f.name, payload: prepared.payload, exportedAt, txCount };
    setFile(next);
    restore.reset();
    await check(next);
  };

  const confirm = async () => {
    if (!preview || !file) return;
    const r = await restore.run((idempotencyKey) =>
      actions.confirmRestore({
        idempotencyKey,
        previewHash: preview.previewHash,
        previewToken: preview.previewToken,
        confirmReplaceAll: true,
        ...file.payload,
      }),
    );
    if (!r) return; // lỗi chưa rõ: giữ khóa, thông điệp đã đặt trong form
    if (r.ok) {
      setResult(r.data);
      setConfirming(false);
      setPreview(null);
    } else if (r.error.code === "CONFLICT") {
      setConfirming(false);
      setStale(true);
    } else if (r.error.code === "UNAUTHORIZED") {
      setConfirming(false);
      setNeedsLogin(true);
    } else {
      restore.setFormError(
        `Khôi phục chưa hoàn tất. Dữ liệu hiện tại vẫn được giữ. ${r.error.message}`,
      );
    }
  };

  const groups = preview
    ? Object.entries(
        preview.tables.reduce<
          Record<string, { current: number; incoming: number; tables: typeof preview.tables }>
        >((acc, t) => {
          const g = (acc[groupOf(t.table)] ??= { current: 0, incoming: 0, tables: [] });
          g.current += t.current;
          g.incoming += t.incoming;
          g.tables.push(t);
          return acc;
        }, {}),
      )
    : [];
  const exportedDate = file?.exportedAt
    ? new Date(file.exportedAt).toLocaleDateString("vi-VN", { timeZone: "Asia/Tokyo" })
    : "—";

  return (
    <div className="grid items-start gap-4 lg:grid-cols-12 desk:gap-6">
      <section
        aria-labelledby="backup-heading"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-5 lg:p-5"
      >
        <h2 id="backup-heading" className="text-block font-[650] lg:text-block-lg">
          Sao lưu JSON
        </h2>
        <Notice tone="warning">
          Tệp này chứa dữ liệu tài chính. Lưu ở nơi bạn kiểm soát quyền truy cập.
        </Notice>
        <Button asChild className="self-start">
          <a href="/api/backup" download data-testid="backup-download">
            <Download aria-hidden="true" />
            Tải bản sao lưu
          </a>
        </Button>
        <a
          href="/api/backup?format=gz"
          download
          className="inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-4 hover:underline"
        >
          Tải bản nén (.json.gz)
        </a>
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">
            Xem dữ liệu có trong bản sao
          </summary>
          <p className="text-muted-foreground">
            Phiên bản dữ liệu {BACKUP_SCHEMA_VERSION}. Gồm tài khoản (kể cả đã lưu trữ), giao dịch,
            phân bổ và lịch sử, kỳ đã chốt, kế hoạch, quỹ, quy tắc, chi hộ, đối soát và cài đặt
            nghiệp vụ. Tài khoản đăng nhập và phiên đăng nhập không nằm trong bản sao.
          </p>
        </details>
      </section>

      <section
        aria-labelledby="restore-heading"
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 lg:col-span-7 lg:p-5"
      >
        <h2 id="restore-heading" className="text-block font-[650] lg:text-block-lg">
          Khôi phục từ tệp
        </h2>
        <input
          ref={inputRef}
          type="file"
          accept=".json,.gz,application/json,application/gzip"
          className="sr-only"
          aria-label="Tệp JSON"
          data-testid="restore-file-input"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => inputRef.current?.click()}
            disabled={checking}
          >
            <FileJson aria-hidden="true" />
            {file ? "Đổi tệp" : "Chọn tệp JSON"}
          </Button>
          {file ? <span className="text-sm">{file.name}</span> : null}
        </div>
        <p role="status" aria-live="polite" className="text-sm text-muted-foreground">
          {checking ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              Đang kiểm tra dữ liệu…
            </span>
          ) : null}
        </p>
        {needsLogin ? (
          <Notice
            tone="negative"
            title="Phiên đăng nhập đã hết. Đăng nhập lại để khôi phục."
            action={
              <Button asChild variant="outline">
                <Link href="/login">Đăng nhập</Link>
              </Button>
            }
          />
        ) : null}
        {fileError ? (
          <Notice tone="negative" role="alert" title={fileError}>
            Chọn tệp khác.
          </Notice>
        ) : null}
        {stale && file ? (
          <Notice
            tone="warning"
            role="alert"
            title="Dữ liệu hiện tại vừa thay đổi. Xem trước lại để xác nhận đúng phiên bản."
            action={
              <Button type="button" variant="outline" onClick={() => check(file)}>
                Xem trước lại
              </Button>
            }
          />
        ) : null}

        {preview ? (
          <div className="flex flex-col gap-3" data-testid="restore-preview">
            <p className="num text-sm">
              Phiên bản tệp {preview.fileSchemaVersion} · Dải phiên bản hỗ trợ 1–
              {preview.appSchemaVersion}
              {preview.dateRange
                ? ` · Giao dịch ${fmtDateFull(preview.dateRange.min as LocalDate)} đến ${fmtDateFull(preview.dateRange.max as LocalDate)}`
                : ""}
            </p>
            {preview.support === "too_new" ? (
              <Notice tone="negative" role="alert">
                Phiên bản tệp {preview.fileSchemaVersion} chưa được hỗ trợ. Có thể khôi phục các
                phiên bản 1–
                {preview.appSchemaVersion}.
              </Notice>
            ) : null}
            {preview.support === "needs_migration" ? (
              <Notice>
                Dữ liệu sẽ được chuyển từ phiên bản {preview.fileSchemaVersion} sang{" "}
                {preview.appSchemaVersion} trước khi khôi phục. {preview.migrationNotes.join(" ")}
              </Notice>
            ) : null}
            {preview.errors.length ? (
              <details
                open
                className="rounded-lg border border-negative/40 bg-negative-surface p-3 text-sm"
              >
                <summary className="min-h-11 cursor-pointer font-semibold text-negative">
                  Xem vấn đề ({preview.errors.length})
                </summary>
                <ul className="mt-1 flex flex-col gap-1">
                  {preview.errors.slice(0, 50).map((e, i) => (
                    <li key={i}>
                      {e.table ? `${e.table}${e.index !== null ? ` #${e.index + 1}` : ""}: ` : ""}
                      {e.message}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {groups.length ? (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm" data-testid="restore-table">
                  <caption className="sr-only">Số bản ghi hiện tại và sau khôi phục</caption>
                  <thead className="bg-muted">
                    <tr>
                      <th scope="col" className="px-3 py-2 text-left font-semibold">
                        Nhóm dữ liệu
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">
                        Hiện tại
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-semibold">
                        Sau khôi phục
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {groups.map(([label, g]) => {
                      const primary = PRIMARY[label];
                      const main = primary
                        ? g.tables.find((t) => t.table === primary.table)
                        : undefined;
                      const cur = main ? main.current : g.current;
                      const inc = main ? main.incoming : g.incoming;
                      return (
                        <tr key={label} className="border-t border-border">
                          <th scope="row" className="px-3 py-2 text-left font-medium">
                            {label}
                            {main && g.incoming !== main.incoming ? (
                              <span className="num block text-caption font-medium text-muted-foreground">
                                {g.incoming} bản ghi, gồm {main.incoming} {primary!.unit}
                              </span>
                            ) : null}
                            <span className="block text-caption font-medium text-muted-foreground">
                              {g.incoming > g.current
                                ? "Sẽ thêm"
                                : g.incoming < g.current
                                  ? "Có bản ghi không còn sau khôi phục"
                                  : "Sẽ thay thế"}
                            </span>
                          </th>
                          <td className="num px-3 py-2 text-right">{cur}</td>
                          <td className="num px-3 py-2 text-right font-semibold">{inc}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
            <div className="flex flex-wrap justify-between gap-2">
              <Button asChild variant="outline">
                <a href="/api/backup" download>
                  <Download aria-hidden="true" />
                  Tải bản sao hiện tại
                </a>
              </Button>
              <Button
                type="button"
                disabled={!preview.canRestore || preview.support === "too_new"}
                onClick={() => {
                  restore.setFormError(null);
                  setConfirming(true);
                }}
                data-testid="restore-continue"
              >
                Tiếp tục xác nhận
              </Button>
            </div>
          </div>
        ) : null}

        {result ? (
          <div
            className="flex flex-col gap-2 rounded-lg border border-positive/40 bg-positive-surface p-4"
            data-testid="restore-result"
          >
            <p className="flex items-center gap-2 font-semibold">
              <CheckCircle2 aria-hidden="true" className="size-5 text-positive" />
              Đã khôi phục {result.counts.transactions ?? 0} giao dịch và dữ liệu liên quan.
            </p>
            <p className="num text-sm">
              {new Date(result.restoredAt).toLocaleString("vi-VN", { timeZone: "Asia/Tokyo" })} ·
              Tổng số dư thanh khoản {money.format(result.totalLiquidBalance)}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline">
                <Link href="/tai-khoan">Đối soát tài khoản</Link>
              </Button>
              <Button asChild>
                <Link href="/">Về Trang chủ</Link>
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Thay thế dữ liệu tài chính hiện tại?"
        cancelLabel="Quay lại"
        confirmLabel="Xác nhận khôi phục"
        pendingLabel="Đang khôi phục…"
        destructive
        pending={restore.pending}
        onConfirm={confirm}
        error={restore.formError}
      >
        <p className="num">
          Bản sao {file?.name} chứa{" "}
          {preview?.tables.find((t) => t.table === "transactions")?.incoming ??
            file?.txCount ??
            "?"}{" "}
          giao dịch, tạo ngày {exportedDate}. Xem danh sách thay đổi trước khi tiếp tục.
        </p>
        <p className="font-semibold">
          Toàn bộ dữ liệu tài chính hiện tại sẽ được thay bằng nội dung tệp.
        </p>
        <p>
          <a
            href="/api/backup"
            download
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Tải bản sao hiện tại
          </a>{" "}
          trước khi khôi phục nếu bạn cần quay lại.
        </p>
      </ConfirmDialog>
    </div>
  );
}
