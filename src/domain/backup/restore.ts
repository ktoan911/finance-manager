/**
 * Đọc, kiểm và xem trước tệp sao lưu. Không biết schema cụ thể: backend khai báo bảng bắt buộc, tham chiếu
 * chéo và migrator qua `BackupSpec`.
 */
import { backupEnvelopeSchema, type BackupData, type BackupEnvelope } from "./envelope";
import { runMigrations, type MigrationStep, type MigratorRegistry } from "./migrate";

export interface ReferenceRule {
  /** Bảng chứa khóa ngoại. */
  table: string;
  /** Cột khóa ngoại (giá trị chuỗi hoặc null/undefined nếu `nullable`). */
  field: string;
  /** Bảng được trỏ tới (khóa là `id`). */
  refTable: string;
  nullable?: boolean;
}

export interface BackupSpec {
  /** Phiên bản schema mà bản chạy hiện tại ghi và đọc trực tiếp. */
  currentVersion: number;
  registry: MigratorRegistry;
  /** Bảng phải có mặt (có thể rỗng). */
  requiredTables: readonly string[];
  references?: readonly ReferenceRule[];
}

export type BackupErrorCode =
  | "invalid_json"
  | "wrong_format"
  | "invalid_envelope"
  | "version_too_new"
  | "version_too_old"
  | "migration_failed"
  | "missing_table"
  | "invalid_records";

export interface BackupError {
  code: BackupErrorCode;
  /** Thông điệp tiếng Việt cho người dùng. */
  message: string;
  /** Mục liên quan nếu xác định được. */
  table?: string;
  recordIndex?: number;
  fileVersion?: number;
  /** Dải phiên bản có thể khôi phục. */
  supported?: { min: number; max: number };
}

export interface BackupIssue {
  code: "dangling_reference" | "duplicate_id";
  table: string;
  recordId: string;
  field?: string;
  refTable?: string;
  refId?: string;
  message: string;
}

export interface TableCount {
  table: string;
  count: number;
}

export interface BackupSummary {
  schemaVersion: number;
  exportedAt: string;
  appVersion: string;
  tables: TableCount[];
  totalRecords: number;
}

export type ParseBackupResult =
  | {
      ok: true;
      /** Đã chuyển lên `currentVersion` nếu cần. */
      envelope: BackupEnvelope;
      fileVersion: number;
      /** Các bước chuyển đổi đã áp dụng (hiện trong bản xem trước). */
      migrations: MigrationStep[];
      summary: BackupSummary;
      /** Tham chiếu sai / trùng id. Rỗng = có thể khôi phục. */
      issues: BackupIssue[];
      restorable: boolean;
    }
  | { ok: false; error: BackupError };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function fail(error: BackupError): ParseBackupResult {
  return { ok: false, error };
}

export function summarizeBackup(envelope: BackupEnvelope): BackupSummary {
  const tables = Object.entries(envelope.data)
    .map(([table, rows]) => ({ table, count: rows.length }))
    .sort((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : 0));
  return {
    schemaVersion: envelope.schemaVersion,
    exportedAt: envelope.exportedAt,
    appVersion: envelope.appVersion,
    tables,
    totalRecords: tables.reduce((n, t) => n + t.count, 0),
  };
}

/** Kiểm mỗi bản ghi là đối tượng có `id` chuỗi không rỗng. Trả lỗi đầu tiên. */
function checkRecords(data: BackupData): BackupError | null {
  for (const [table, rows] of Object.entries(data)) {
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!isObject(row) || typeof row.id !== "string" || row.id === "") {
        return {
          code: "invalid_records",
          table,
          recordIndex: i,
          message: `Tệp thiếu id trong nhóm dữ liệu ${table} (bản ghi thứ ${i + 1}).`,
        };
      }
    }
  }
  return null;
}

/** Trùng id trong một bảng và tham chiếu tới bản ghi không có trong tệp. */
export function findBackupIssues(
  data: BackupData,
  references: readonly ReferenceRule[] = [],
): BackupIssue[] {
  const issues: BackupIssue[] = [];
  const ids = new Map<string, Set<string>>();
  for (const [table, rows] of Object.entries(data)) {
    const set = new Set<string>();
    for (const row of rows) {
      const id = (row as { id: string }).id;
      if (set.has(id)) {
        issues.push({
          code: "duplicate_id",
          table,
          recordId: id,
          message: `Bản ghi ${id} trong ${table} bị trùng id.`,
        });
      }
      set.add(id);
    }
    ids.set(table, set);
  }
  for (const rule of references) {
    const rows = data[rule.table] ?? [];
    const target = ids.get(rule.refTable) ?? new Set<string>();
    for (const row of rows) {
      const rec = row as Record<string, unknown>;
      const value = rec[rule.field];
      if (value === null || value === undefined) {
        if (rule.nullable) continue;
        issues.push({
          code: "dangling_reference",
          table: rule.table,
          recordId: String(rec.id),
          field: rule.field,
          refTable: rule.refTable,
          message: `Tệp thiếu ${rule.field} trong ${rule.table} (bản ghi ${String(rec.id)}).`,
        });
        continue;
      }
      if (typeof value !== "string" || !target.has(value)) {
        issues.push({
          code: "dangling_reference",
          table: rule.table,
          recordId: String(rec.id),
          field: rule.field,
          refTable: rule.refTable,
          refId: String(value),
          message: `Bản ghi ${String(rec.id)} tham chiếu tới ${rule.refTable} ${String(value)} không tồn tại.`,
        });
      }
    }
  }
  return issues;
}

/** Đọc tệp (văn bản JSON hoặc giá trị đã parse), kiểm phiên bản, migrate nếu cần, kiểm cấu trúc và tham chiếu. */
export function parseBackup(input: string | unknown, spec: BackupSpec): ParseBackupResult {
  let raw: unknown = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input.charCodeAt(0) === 0xfeff ? input.slice(1) : input);
    } catch {
      return fail({ code: "invalid_json", message: "Không đọc được tệp JSON." });
    }
  }
  if (!isObject(raw) || raw.format !== "so-tien-backup") {
    return fail({ code: "wrong_format", message: "Đây không phải tệp sao lưu của Sổ Tiền." });
  }
  const parsed = backupEnvelopeSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path.join(".") || "tệp";
    return fail({
      code: "invalid_envelope",
      message: `Tệp thiếu hoặc sai ${path} trong phần đầu của bản sao lưu.`,
    });
  }
  let envelope = parsed.data;
  const fileVersion = envelope.schemaVersion;
  const min = spec.registry.oldestSupported(spec.currentVersion);
  const supported = { min, max: spec.currentVersion };
  const range = min === spec.currentVersion ? `${min}` : `${min}–${spec.currentVersion}`;

  if (fileVersion > spec.currentVersion) {
    return fail({
      code: "version_too_new",
      fileVersion,
      supported,
      message: `Phiên bản tệp ${fileVersion} chưa được hỗ trợ. Có thể khôi phục các phiên bản ${range}.`,
    });
  }
  const chain = spec.registry.plan(fileVersion, spec.currentVersion);
  if (chain === null) {
    return fail({
      code: "version_too_old",
      fileVersion,
      supported,
      message: `Phiên bản tệp ${fileVersion} chưa được hỗ trợ. Có thể khôi phục các phiên bản ${range}.`,
    });
  }
  let migrations: MigrationStep[] = [];
  if (chain.length > 0) {
    try {
      envelope = {
        ...envelope,
        data: runMigrations(envelope.data, chain),
        schemaVersion: spec.currentVersion,
      };
    } catch {
      return fail({
        code: "migration_failed",
        fileVersion,
        supported,
        message: `Không chuyển được dữ liệu từ phiên bản ${fileVersion} sang ${spec.currentVersion}.`,
      });
    }
    migrations = chain.map(({ from, to, description }) => ({
      from,
      to,
      ...(description ? { description } : {}),
    }));
  }
  for (const table of spec.requiredTables) {
    if (!(table in envelope.data)) {
      return fail({ code: "missing_table", table, message: `Tệp thiếu nhóm dữ liệu ${table}.` });
    }
  }
  const recordError = checkRecords(envelope.data);
  if (recordError) return fail(recordError);

  const issues = findBackupIssues(envelope.data, spec.references);
  return {
    ok: true,
    envelope,
    fileVersion,
    migrations,
    summary: summarizeBackup(envelope),
    issues,
    restorable: issues.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Xem trước khôi phục (ghi đè toàn bộ)
// ---------------------------------------------------------------------------

export interface TableDiff {
  table: string;
  /** Số bản ghi hiện tại. */
  current: number;
  /** Số bản ghi sau khôi phục (= trong tệp). */
  after: number;
  /** Có trong tệp, chưa có hiện tại. */
  added: number;
  /** Có ở cả hai (sẽ bị thay bằng bản trong tệp). */
  replaced: number;
  /** Có hiện tại nhưng không có trong tệp (sẽ không còn). */
  removed: number;
}

/**
 * Khôi phục toàn bộ: dữ liệu hiện tại bị thay hoàn toàn bằng tệp. `currentIds` = id hiện có theo bảng;
 * bảng hiện có mà tệp không có vẫn được liệt kê (sẽ không còn).
 */
export function previewRestore(
  envelope: BackupEnvelope,
  currentIds: Readonly<Record<string, readonly string[]>>,
): TableDiff[] {
  const tables = [...new Set([...Object.keys(envelope.data), ...Object.keys(currentIds)])].sort();
  return tables.map((table) => {
    const incoming = new Set((envelope.data[table] ?? []).map((r) => (r as { id: string }).id));
    const current = new Set(currentIds[table] ?? []);
    let replaced = 0;
    for (const id of incoming) if (current.has(id)) replaced++;
    return {
      table,
      current: current.size,
      after: incoming.size,
      added: incoming.size - replaced,
      replaced,
      removed: current.size - replaced,
    };
  });
}
