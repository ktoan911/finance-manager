"use server";
/**
 * STUB (frontend Đợt 3). `previewImport` chạy pipeline thuần của `src/domain/import` (không ghi DB,
 * `batchId` giả) để wizard dùng được trước khi backend xong; các action ghi trả `NOT_IMPLEMENTED`.
 * Backend thay cả file: tạo lô `draft`, chống trùng với giao dịch đã có, ghi idempotent (D13.5).
 */
import {
  AppError,
  ok,
  type Result,
} from "@/contracts";
import {
  abandonImportInputSchema,
  commitImportInputSchema,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  previewImportInputSchema,
  saveImportProfileInputSchema,
  type AbandonImportInput,
  type CommitImportInput,
  type ImportPreviewVM,
  type ImportProfileVM,
  type ImportResultVM,
  type ImportRowVM,
  type PreviewImportInput,
  type SaveImportProfileInput,
} from "@/contracts/wave3";
import {
  importIdempotencyKey,
  previewImport as runPreview,
  readCsv,
  suggestMapping,
  type ImportMapping,
} from "@/domain/import";
import { getDb } from "@/db/client";
import { buildCategoryRules, testRules } from "@/fixtures/ui-wave3";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { getToday } from "@/server/clock";
import { formOptions, loadDataSet } from "@/server/repo/views";
import { notImplemented } from "@/server/wave3-stub-support";

function fallbackMapping(columnCount: number, hasHeader: boolean): ImportMapping {
  return {
    version: 1,
    hasHeader,
    dateOrder: "auto",
    dateColumn: 0,
    amount: { kind: "signed", column: Math.min(1, Math.max(0, columnCount - 1)), negativeIs: "outflow" },
  };
}

export async function previewImport(input: PreviewImportInput): Promise<Result<ImportPreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewImportInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const bytes = new Uint8Array(Buffer.from(d.fileBase64, "base64"));
    if (bytes.byteLength > MAX_IMPORT_FILE_BYTES) {
      throw new AppError("VALIDATION", "Tệp vượt giới hạn 5 MB.", {
        file: ["Tệp vượt giới hạn 5 MB."],
      });
    }
    const options = formOptions(await loadDataSet(await getDb()));
    const account = options.accounts.find((a) => a.id === d.accountId);
    if (!account) throw new AppError("NOT_FOUND", "Không tìm thấy tài khoản.");
    if (account.archived) {
      throw new AppError("ARCHIVED", "Tài khoản đã lưu trữ. Chọn tài khoản đang dùng.", {
        accountId: ["Chọn tài khoản đang dùng."],
      });
    }

    const read = readCsv(bytes, {
      ...(d.encoding ? { encoding: d.encoding } : {}),
      ...(d.delimiter ? { delimiter: d.delimiter } : {}),
      ...(d.mapping ? { hasHeader: d.mapping.hasHeader } : {}),
    });
    if (read.data.length === 0 && read.errors.length === 0) {
      throw new AppError("VALIDATION", "Tệp không có dòng dữ liệu.", {
        file: ["Tệp không có dòng dữ liệu."],
      });
    }
    if (read.data.length === 0) {
      throw new AppError(
        "VALIDATION",
        "Không đọc được tệp CSV. Chọn tệp khác hoặc kiểm tra mã hóa.",
        { file: ["Không đọc được tệp CSV. Chọn tệp khác hoặc kiểm tra mã hóa."] },
      );
    }
    if (read.data.length > MAX_IMPORT_ROWS) {
      throw new AppError("VALIDATION", `Tệp vượt giới hạn ${MAX_IMPORT_ROWS} dòng.`);
    }
    const header = read.header?.cells ?? null;
    const columnCount = header?.length ?? read.data[0]?.cells.length ?? 0;
    const base: ImportMapping =
      (d.mapping as ImportMapping | undefined) ??
      (header ? suggestMapping(header) : null) ??
      fallbackMapping(columnCount, read.hasHeader);
    const mapping: ImportMapping = {
      ...base,
      encoding: read.decoded.encoding,
      delimiter: read.delimiter,
      hasHeader: read.hasHeader,
      ...(header ? { headers: header } : {}),
    };
    const preview = runPreview(read, mapping, d.accountId, []);
    const dupByLine = new Map(preview.duplicates.map((x) => [x.line, x]));
    const validByLine = new Map(preview.valid.map((r) => [r.line, r]));
    const rules = buildCategoryRules(getToday());

    const rows: ImportRowVM[] = preview.rows.map((r) => {
      if (!r.ok) {
        return {
          line: r.line,
          cells: r.cells,
          status: "error",
          date: null,
          signedAmount: null,
          description: null,
          externalId: null,
          note: null,
          balance: null,
          issues: r.issues.map((i) => ({ ...i })),
          duplicates: [],
          suggestedCategory: null,
          suggestedByRule: null,
          decision: null,
        };
      }
      const row = r.row;
      const dup = dupByLine.get(r.line);
      const status = dup?.verdict ?? "new";
      const suggestion = testRules(row.description, rules).winner;
      return {
        line: r.line,
        cells: r.cells,
        status,
        date: row.date,
        signedAmount: row.signedAmount,
        description: row.description || null,
        externalId: row.externalId,
        note: row.note || null,
        balance: row.balance,
        issues: [],
        duplicates: (dup?.matches ?? []).map((m) => {
          const other = m.source === "file" ? validByLine.get(m.line) : undefined;
          return {
            source: m.source,
            by: m.by,
            transactionId: m.source === "existing" ? m.transactionId : null,
            line: m.source === "file" ? m.line : null,
            date: other?.date ?? null,
            signedAmount: other?.signedAmount ?? null,
            description: other?.description ?? null,
          };
        }),
        suggestedCategory: suggestion?.category ?? null,
        suggestedByRule: suggestion ? { id: suggestion.id, name: suggestion.name } : null,
        decision: status === "new" ? "import" : status === "already_exists" ? "skip" : null,
      };
    });
    const count = (s: ImportRowVM["status"]) => rows.filter((r) => r.status === s).length;
    const dates = rows.flatMap((r) => (r.date ? [r.date] : [])).sort();
    const key = importIdempotencyKey(bytes, d.accountId, mapping);
    return ok({
      batchId: `stub_${key.slice(0, 16)}`,
      idempotencyKey: key,
      account,
      fileName: d.fileName,
      decode: {
        encoding: read.decoded.encoding,
        confidence: read.decoded.confidence,
        hadBom: read.decoded.hadBom,
        replacementCount: read.decoded.replacementCount,
        alternatives: read.decoded.alternatives,
      },
      delimiter: read.delimiter,
      header,
      mapping,
      mappingIssues: preview.mappingIssues.map((m) => ({ code: m.code, message: m.message })),
      rows,
      counts: {
        total: rows.length,
        new: count("new"),
        error: count("error"),
        alreadyExists: count("already_exists"),
        externalIdConflict: count("external_id_conflict"),
        possibleDuplicate: count("possible_duplicate"),
        undecided: rows.filter((r) => r.decision === null).length,
      },
      dateRange:
        dates.length > 0 ? { min: dates[0]!, max: dates[dates.length - 1]! } : null,
      alreadyImportedBatchId: null,
    });
  } catch (error) {
    return toErr(error);
  }
}

export async function commitImport(input: CommitImportInput): Promise<Result<ImportResultVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(commitImportInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Nhập giao dịch");
}

export async function saveImportProfile(
  input: SaveImportProfileInput,
): Promise<Result<ImportProfileVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(saveImportProfileInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Lưu hồ sơ nhập");
}

export async function abandonImport(input: AbandonImportInput): Promise<Result<{ batchId: string }>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(abandonImportInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Bỏ bản nhập");
}
