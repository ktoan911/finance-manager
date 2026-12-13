/**
 * Xem trước và thực hiện khôi phục (D13.6). Tách khỏi action để test không cần giả lập đăng nhập;
 * action `previewRestore`/`confirmRestore` chỉ thêm cổng chủ sở hữu, Zod và `revalidatePath`.
 */
import { eq } from "drizzle-orm";
import * as w3 from "@/db/import-schema";
import type { Db } from "@/db/create-client";
import {
  backupVersionSupport,
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  type ConfirmRestoreInput,
  type RestorePreviewVM,
  type RestoreResultVM,
} from "@/contracts/wave3/backup";
import { AppError } from "@/contracts/result";
import { parseBackup, type BackupData, type ParseBackupResult } from "@/domain/backup";
import { loadDataSet } from "./views/dataset";
import type { LocalDate } from "@/domain/dates";
import { computeCurrentBalance } from "@/domain/cashflow";
import { yen } from "@/domain/money";
import {
  MAX_RESTORE_BYTES,
  buildBackupSpec,
  currentCounts,
  previewTokenFor,
  restoreBusinessData,
  sha256Hex,
  stateFingerprint,
  validateRestoreShape,
  type RestoreDataIssue,
} from "./backup";
import { withWriteTransaction, type Executor } from "./executor";

// ---------------------------------------------------------------------------
// Bộ đệm ngắn hạn của tệp đã xem trước (dự phòng khi client không gửi lại `content`)
// ---------------------------------------------------------------------------

const PREVIEW_TTL_MS = 15 * 60 * 1000;
const PREVIEW_MAX_ENTRIES = 3;
const globalCache = globalThis as unknown as {
  __soTienRestorePreviews?: Map<string, { content: string; at: number }>;
};
const previews = (globalCache.__soTienRestorePreviews ??= new Map());

function rememberPreview(sha: string, content: string) {
  const now = Date.now();
  for (const [key, value] of previews) if (now - value.at > PREVIEW_TTL_MS) previews.delete(key);
  previews.set(sha, { content, at: now });
  while (previews.size > PREVIEW_MAX_ENTRIES) {
    const oldest = previews.keys().next().value;
    if (oldest === undefined) break;
    previews.delete(oldest);
  }
}

function recallPreview(sha: string): string | null {
  const hit = previews.get(sha);
  if (!hit || Date.now() - hit.at > PREVIEW_TTL_MS) {
    previews.delete(sha);
    return null;
  }
  return hit.content;
}

// ---------------------------------------------------------------------------
// Xem trước
// ---------------------------------------------------------------------------

/** Kiểm kích thước theo byte UTF-8 (ném VALIDATION). */
export function assertRestoreSize(content: string): void {
  // `length` là cận dưới của số byte; kiểm rẻ trước, chính xác sau.
  if (
    content.length > MAX_RESTORE_BYTES ||
    Buffer.byteLength(content, "utf8") > MAX_RESTORE_BYTES
  ) {
    throw new AppError(
      "VALIDATION",
      `Tệp quá lớn (tối đa ${Math.floor(MAX_RESTORE_BYTES / 1024 / 1024)} MB).`,
    );
  }
}

const STRUCTURAL_CODES = new Set([
  "invalid_json",
  "wrong_format",
  "invalid_envelope",
  "invalid_records",
  "missing_table",
  "migration_failed",
]);

function dateRangeOf(data: BackupData): { min: string; max: string } | null {
  let min: string | null = null;
  let max: string | null = null;
  for (const row of data.transactions ?? []) {
    const date = (row as { date?: unknown }).date;
    if (typeof date !== "string") continue;
    if (min === null || date < min) min = date;
    if (max === null || date > max) max = date;
  }
  return min !== null && max !== null ? { min, max } : null;
}

export interface PreviewComputation {
  vm: RestorePreviewVM;
  parsed: Extract<ParseBackupResult, { ok: true }> | null;
}

/**
 * Đọc + kiểm tệp, đối chiếu với dữ liệu hiện tại. Không ghi gì.
 * Lỗi cấu trúc (không phải JSON, sai định dạng, thiếu bảng…) ném `AppError` VALIDATION;
 * phiên bản không hỗ trợ và vấn đề tham chiếu trả về trong VM với `canRestore: false`.
 */
export async function computeRestorePreview(
  ex: Executor,
  content: string,
): Promise<PreviewComputation> {
  assertRestoreSize(content);
  const fileSha256 = sha256Hex(content);
  const spec = buildBackupSpec();
  const parsed = parseBackup(content, spec);
  const fingerprint = await stateFingerprint(ex);
  const previewToken = previewTokenFor(fileSha256, fingerprint);
  const current = await currentCounts(ex);

  if (!parsed.ok) {
    const { error } = parsed;
    if (STRUCTURAL_CODES.has(error.code)) {
      throw new AppError("VALIDATION", error.message);
    }
    // version_too_new / version_too_old: hiện xem trước để người dùng thấy lý do, không cho xác nhận.
    const fileVersion = error.fileVersion ?? 0;
    return {
      parsed: null,
      vm: {
        fileSha256,
        fileSchemaVersion: fileVersion,
        appSchemaVersion: BACKUP_SCHEMA_VERSION,
        support: fileVersion > BACKUP_SCHEMA_VERSION ? "too_new" : "needs_migration",
        migrationNotes: [],
        tables: BACKUP_TABLES.map((table) => ({
          table,
          current: current[table] ?? 0,
          incoming: 0,
        })),
        dateRange: null,
        errors: [{ table: "", index: null, message: error.message }],
        canRestore: false,
        previewToken,
      },
    };
  }

  const shapeIssues: RestoreDataIssue[] = validateRestoreShape(parsed.envelope.data);
  const errors = [
    ...parsed.issues.slice(0, 100).map((i) => ({
      table: i.table,
      index: null as number | null,
      message: i.message,
    })),
    ...shapeIssues,
  ];
  return {
    parsed,
    vm: {
      fileSha256,
      fileSchemaVersion: parsed.fileVersion,
      appSchemaVersion: BACKUP_SCHEMA_VERSION,
      support: backupVersionSupport(parsed.fileVersion),
      migrationNotes: parsed.migrations.map(
        (m) => m.description ?? `Chuyển dữ liệu từ phiên bản ${m.from} sang ${m.to}`,
      ),
      tables: BACKUP_TABLES.map((table) => ({
        table,
        current: current[table] ?? 0,
        incoming: parsed.envelope.data[table]?.length ?? 0,
      })),
      dateRange: dateRangeOf(parsed.envelope.data),
      errors,
      canRestore: parsed.restorable && shapeIssues.length === 0,
      previewToken,
    },
  };
}

export async function previewRestoreFromContent(
  db: Db,
  content: string,
): Promise<RestorePreviewVM> {
  const { vm } = await computeRestorePreview(db, content);
  rememberPreview(vm.fileSha256, content);
  return vm;
}

// ---------------------------------------------------------------------------
// Xác nhận
// ---------------------------------------------------------------------------

async function totalLiquid(db: Db, today: LocalDate): Promise<number> {
  const ds = await loadDataSet(db);
  return computeCurrentBalance(ds.cashflowAccounts, ds.ledger, today).total;
}

async function replayResult(
  db: Db,
  run: w3.RestoreRunRow,
  today: LocalDate,
): Promise<RestoreResultVM> {
  return {
    restoredAt: run.restoredAt,
    counts: JSON.parse(run.counts) as Record<string, number>,
    totalLiquidBalance: yen(await totalLiquid(db, today)),
  };
}

export interface RestoreOutcome {
  result: RestoreResultVM;
  replayed: boolean;
}

/**
 * Ghi đè toàn bộ dữ liệu nghiệp vụ bằng tệp đã xem trước, trong MỘT transaction ghi:
 * (1) cùng `idempotencyKey` đã chạy → trả kết quả gốc; (2) dữ liệu hiện tại đổi so với bản xem trước → CONFLICT;
 * (3) xóa + chèn lại; (4) ghi `restore_runs`. Lỗi bất kỳ (CHECK, trigger, khóa ngoại) ⇒ rollback, dữ liệu cũ nguyên vẹn.
 */
export async function confirmRestoreFromContent(
  db: Db,
  input: ConfirmRestoreInput & { idempotencyKey: string },
  today: LocalDate,
  now: number = Date.now(),
): Promise<RestoreOutcome> {
  const existing = await db
    .select()
    .from(w3.restoreRuns)
    .where(eq(w3.restoreRuns.idempotencyKey, input.idempotencyKey))
    .get();
  if (existing) return { result: await replayResult(db, existing, today), replayed: true };

  const content = input.content ?? recallPreview(input.fileSha256);
  if (content === null || content === undefined) {
    throw new AppError("CONFLICT", "Phiên xem trước đã hết hạn. Hãy tải lại tệp và xem trước lại.");
  }
  assertRestoreSize(content);
  if (sha256Hex(content) !== input.fileSha256) {
    throw new AppError("CONFLICT", "Tệp không khớp bản đã xem trước. Hãy xem trước lại.");
  }
  const parsed = parseBackup(content, buildBackupSpec());
  if (!parsed.ok) throw new AppError("VALIDATION", parsed.error.message);
  if (!parsed.restorable) {
    throw new AppError("VALIDATION", "Tệp có lỗi tham chiếu. Sửa tệp rồi xem trước lại.");
  }
  if (validateRestoreShape(parsed.envelope.data).length > 0) {
    throw new AppError("VALIDATION", "Tệp có dữ liệu lạ. Sửa tệp rồi xem trước lại.");
  }

  let outcome:
    { counts: Record<string, number>; run: w3.RestoreRunRow } | { replay: w3.RestoreRunRow };
  try {
    outcome = await withWriteTransaction(db, async (tx) => {
      const again = await tx
        .select()
        .from(w3.restoreRuns)
        .where(eq(w3.restoreRuns.idempotencyKey, input.idempotencyKey))
        .get();
      if (again) return { replay: again };

      const token = previewTokenFor(input.fileSha256, await stateFingerprint(tx));
      if (token !== input.previewToken) {
        throw new AppError(
          "CONFLICT",
          "Dữ liệu hiện tại đã thay đổi sau lần xem trước. Hãy xem trước lại.",
        );
      }
      const counts = await restoreBusinessData(tx, parsed.envelope.data);
      const [run] = await tx
        .insert(w3.restoreRuns)
        .values({
          idempotencyKey: input.idempotencyKey,
          fileSha256: input.fileSha256,
          fileSchemaVersion: parsed.fileVersion,
          appSchemaVersion: BACKUP_SCHEMA_VERSION,
          counts: JSON.stringify(counts),
          restoredAt: now,
        })
        .returning();
      return { counts, run: run! };
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Hai lần gửi song song cùng khóa: bên chậm vi phạm UNIQUE → trả kết quả của bên nhanh.
    const winner = await db
      .select()
      .from(w3.restoreRuns)
      .where(eq(w3.restoreRuns.idempotencyKey, input.idempotencyKey))
      .get();
    if (winner) return { result: await replayResult(db, winner, today), replayed: true };
    console.error("[restore] failed, rolled back", error);
    throw new AppError(
      "CONFLICT",
      "Không khôi phục được vì dữ liệu trong tệp vi phạm ràng buộc. Dữ liệu hiện tại được giữ nguyên.",
    );
  }
  if ("replay" in outcome)
    return { result: await replayResult(db, outcome.replay, today), replayed: true };
  return {
    result: {
      restoredAt: outcome.run.restoredAt,
      counts: outcome.counts,
      totalLiquidBalance: yen(await totalLiquid(db, today)),
    },
    replayed: false,
  };
}

export type { Executor };
