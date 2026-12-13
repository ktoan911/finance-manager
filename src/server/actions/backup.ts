"use server";
/**
 * STUB (frontend Đợt 3): `previewRestore` kiểm tệp bằng `src/domain/backup` (không ghi), số hiện
 * tại lấy từ fixture; `confirmRestore` trả NOT_IMPLEMENTED. Backend thay cả file (D13.6).
 * Route `GET /api/backup` và `GET /api/export/transactions.csv` do backend viết.
 */
import { AppError, ok, type Result } from "@/contracts";
import {
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  backupVersionSupport,
  confirmRestoreInputSchema,
  previewRestoreInputSchema,
  type BackupTable,
  type ConfirmRestoreInput,
  type PreviewRestoreInput,
  type RestorePreviewVM,
  type RestoreResultVM,
} from "@/contracts/wave3";
import { createMigratorRegistry, parseBackup } from "@/domain/backup";
import { currentBackupCounts, fakeHex64 } from "@/fixtures/ui-wave3";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import { getToday } from "@/server/clock";
import { notImplemented } from "@/server/wave3-stub-support";

const MAX_RESTORE_CHARS = 50 * 1024 * 1024;

export async function previewRestore(
  input: PreviewRestoreInput,
): Promise<Result<RestorePreviewVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(previewRestoreInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const { content } = parsed.data;
    if (content.length > MAX_RESTORE_CHARS) {
      throw new AppError("VALIDATION", "Tệp vượt giới hạn 50 MB.");
    }
    const fileSha256 = fakeHex64(content);
    const result = parseBackup(content, {
      currentVersion: BACKUP_SCHEMA_VERSION,
      registry: createMigratorRegistry([]),
      requiredTables: ["accounts", "categories", "transactions"],
      references: [
        { table: "transactions", field: "account_id", refTable: "accounts" },
        { table: "transaction_splits", field: "transaction_id", refTable: "transactions" },
        { table: "transaction_splits", field: "category_id", refTable: "categories" },
      ],
    });
    const current = currentBackupCounts(getToday());
    if (!result.ok) {
      const e = result.error;
      if (e.fileVersion !== undefined && (e.code === "version_too_new" || e.code === "version_too_old")) {
        return ok({
          fileSha256,
          fileSchemaVersion: e.fileVersion,
          appSchemaVersion: BACKUP_SCHEMA_VERSION,
          support: backupVersionSupport(e.fileVersion),
          migrationNotes: [],
          tables: [],
          dateRange: null,
          errors: [{ table: "", index: null, message: e.message }],
          canRestore: false,
          previewToken: fakeHex64(`token:${content.length}`).slice(0, 32),
        });
      }
      throw new AppError("VALIDATION", e.message, {
        file: [e.table ? `${e.message} (nhóm ${e.table}${e.recordIndex !== undefined ? `, bản ghi ${e.recordIndex + 1}` : ""})` : e.message],
      });
    }
    const counts = new Map(result.summary.tables.map((t) => [t.table, t.count]));
    const tables = BACKUP_TABLES.filter((t) => counts.has(t) || (current[t] ?? 0) > 0).map(
      (table: BackupTable) => ({
        table,
        current: current[table] ?? 0,
        incoming: counts.get(table) ?? 0,
      }),
    );
    const dates = (result.envelope.data.transactions ?? [])
      .map((r) => (r as Record<string, unknown>).date)
      .filter((d): d is string => typeof d === "string")
      .sort();
    return ok({
      fileSha256,
      fileSchemaVersion: result.fileVersion,
      appSchemaVersion: BACKUP_SCHEMA_VERSION,
      support: backupVersionSupport(result.fileVersion),
      migrationNotes: result.migrations.map(
        (m) => m.description ?? `Chuyển từ phiên bản ${m.from} sang ${m.to}`,
      ),
      tables,
      dateRange: dates.length ? { min: dates[0]!, max: dates[dates.length - 1]! } : null,
      errors: result.issues.map((i) => ({ table: i.table, index: null, message: i.message })),
      canRestore: result.restorable,
      previewToken: fakeHex64(`token:${fileSha256}`).slice(0, 32),
    });
  } catch (error) {
    return toErr(error);
  }
}

export async function confirmRestore(input: ConfirmRestoreInput): Promise<Result<RestoreResultVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(confirmRestoreInputSchema, input);
  if (!parsed.ok) return parsed;
  return notImplemented("Khôi phục");
}
