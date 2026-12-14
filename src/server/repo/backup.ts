/**
 * Sao lưu và khôi phục toàn bộ dữ liệu nghiệp vụ (D13.6).
 *
 * - Xuất: đọc thẳng từng bảng trong `BACKUP_TABLES` bằng SQL thô, sắp theo khóa chính, nên hai lần xuất
 *   liên tiếp trên cùng dữ liệu cho cùng nội dung (trừ `exportedAt`).
 * - Khôi phục: một transaction duy nhất (do action mở bằng `withWriteTransaction`): xóa sạch dữ liệu nghiệp vụ
 *   rồi chèn lại theo thứ tự cha → con. Trigger "chỉ thêm" của sổ cái (SEC-6) được mở khóa bằng
 *   `ledger_reset_guard` giống `deleteBusinessData`/`seed --reset`, chỉ trong transaction này.
 * - Tên bảng và cột lấy từ schema Drizzle (hằng), giá trị luôn là tham số; lỗi DB không lộ SQL ra ngoài.
 *
 * Không `server-only` để test/script dùng được; code ứng dụng gọi qua action/route đã có cổng chủ sở hữu.
 */
import { createHash } from "node:crypto";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { eq, getTableName, is, sql } from "drizzle-orm";
import * as main from "@/db/schema";
import * as planning from "@/db/planning-schema";
import * as imported from "@/db/import-schema";
import * as savings from "@/db/savings-schema";
import * as advisor from "@/db/advisor-schema";
import * as loans from "@/db/loans-schema";
import {
  BACKUP_SCHEMA_VERSION,
  BACKUP_TABLES,
  OPTIONAL_BACKUP_TABLES,
  type BackupTable,
} from "@/contracts/wave3/backup";
import {
  createBackupEnvelope,
  createMigratorRegistry,
  type BackupData,
  type BackupEnvelope,
  type BackupSpec,
  type ReferenceRule,
} from "@/domain/backup";
import type { Executor } from "./executor";
import { DEFAULT_SETTINGS, getSettings, readSettings } from "./settings";

/** Phiên bản ứng dụng ghi vào bản sao lưu (chỉ để tham khảo; so khớp dựa vào `schemaVersion`). */
export const APP_VERSION = "0.1.0";

/** Giới hạn kích thước tệp khôi phục sau giải nén (byte, UTF-8; D17). */
export const MAX_RESTORE_BYTES = 50 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Mô tả bảng (suy ra từ schema Drizzle)
// ---------------------------------------------------------------------------

export interface TableInfo {
  name: BackupTable;
  columns: string[];
  /** Cột khóa chính `id` là số (chỉ `settings`): xuất dạng chuỗi để mọi bản ghi có `id` chuỗi. */
  numericId: boolean;
  /** Cột khóa ngoại trỏ về chính bảng (để chèn cha trước con, xóa lá trước). */
  selfRefColumn: string | null;
  foreignKeys: { column: string; refTable: string; nullable: boolean }[];
}

function buildTableInfos(): Map<string, TableInfo> {
  const tables = new Map<string, SQLiteTable>();
  for (const mod of [main, planning, imported, savings, advisor, loans]) {
    for (const value of Object.values(mod)) {
      if (is(value, SQLiteTable)) tables.set(getTableName(value), value);
    }
  }
  const infos = new Map<string, TableInfo>();
  for (const name of BACKUP_TABLES) {
    const table = tables.get(name);
    if (!table) throw new Error(`Thiếu bảng ${name} trong schema`);
    const config = getTableConfig(table);
    const idColumn = config.columns.find((c) => c.name === "id");
    const foreignKeys = config.foreignKeys.flatMap((fk) => {
      const ref = fk.reference();
      const column = ref.columns[0];
      if (!column || ref.columns.length !== 1) return [];
      return [
        {
          column: column.name,
          refTable: getTableName(ref.foreignTable),
          nullable: !column.notNull,
        },
      ];
    });
    infos.set(name, {
      name,
      columns: config.columns.map((c) => c.name).filter((column) => column !== "money_epoch"),
      numericId: idColumn?.dataType === "number",
      selfRefColumn: foreignKeys.find((f) => f.refTable === name)?.column ?? null,
      foreignKeys,
    });
  }
  return infos;
}

let cachedInfos: Map<string, TableInfo> | undefined;
export function tableInfos(): Map<string, TableInfo> {
  cachedInfos ??= buildTableInfos();
  return cachedInfos;
}

/** Bảng không sao lưu nhưng có khóa ngoại vào bảng nghiệp vụ: phải xóa trước khi khôi phục. */
/**
 * Bảng không sao lưu nhưng bị xóa khi reset/khôi phục: dòng thô của lô nhập, sự kiện cảnh báo
 * (tính lại được) và lịch sử đổi đơn vị tiền D18 (đơn vị hiện hành nằm trong `settings`).
 */
const NON_BACKUP_DEPENDENTS = ["alert_events", "import_rows", "currency_changes"] as const;

/** Khai báo cho `parseBackup`: phiên bản hiện tại, migrator, bảng bắt buộc, tham chiếu chéo (suy từ khóa ngoại). */
export function buildBackupSpec(): BackupSpec {
  const references: ReferenceRule[] = [];
  for (const info of tableInfos().values()) {
    for (const fk of info.foreignKeys) {
      references.push({
        table: info.name,
        field: fk.column,
        refTable: fk.refTable,
        nullable: fk.nullable,
      });
    }
  }
  return {
    currentVersion: BACKUP_SCHEMA_VERSION,
    // Phiên bản 1 là phiên bản đầu tiên: chưa có migrator. Thêm migrator ở đây khi nâng phiên bản.
    registry: createMigratorRegistry([]),
    requiredTables: BACKUP_TABLES.filter((t) => !OPTIONAL_BACKUP_TABLES.includes(t)),
    references,
  };
}

// ---------------------------------------------------------------------------
// Xuất
// ---------------------------------------------------------------------------

type Cell = string | number | boolean | null;
type RawRow = Record<string, Cell>;

function normalizeCell(value: unknown): Cell {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  throw new Error("Giá trị cột không hỗ trợ trong bản sao lưu");
}

export async function readTableRows(ex: Executor, info: TableInfo): Promise<RawRow[]> {
  const rows = await ex.all<Record<string, unknown>>(
    sql`SELECT * FROM ${sql.identifier(info.name)} ORDER BY ${sql.identifier("id")}`,
  );
  return rows.map((row) => {
    const out: RawRow = {};
    for (const column of info.columns) out[column] = normalizeCell(row[column]);
    if (info.numericId && out.id !== null) out.id = String(out.id);
    return out;
  });
}

/** Toàn bộ dữ liệu nghiệp vụ dạng `{ bảng: hàng[] }` (đọc trong cùng một snapshot nếu `ex` là transaction). */
export async function exportBackupData(ex: Executor): Promise<BackupData> {
  const data: BackupData = {};
  for (const name of BACKUP_TABLES) {
    data[name] = await readTableRows(ex, tableInfos().get(name)!);
  }
  return data;
}

export async function exportBackupEnvelope(
  ex: Executor,
  now: Date = new Date(),
): Promise<BackupEnvelope> {
  return createBackupEnvelope({
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now,
    appVersion: APP_VERSION,
    data: await exportBackupData(ex),
  });
}

/** Số bản ghi hiện tại theo bảng. */
export async function currentCounts(ex: Executor): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const name of BACKUP_TABLES) {
    const rows = await ex.all<{ n: number }>(
      sql`SELECT count(*) AS n FROM ${sql.identifier(name)}`,
    );
    counts[name] = Number(rows[0]?.n ?? 0);
  }
  return counts;
}

/** Băm trạng thái hiện tại (dùng cho `previewToken`: dữ liệu đổi sau xem trước ⇒ CONFLICT). */
export async function stateFingerprint(ex: Executor): Promise<string> {
  const hash = createHash("sha256");
  for (const name of BACKUP_TABLES) {
    const rows = await readTableRows(ex, tableInfos().get(name)!);
    hash.update(`${name}\n${JSON.stringify(rows)}\n`);
  }
  return hash.digest("hex");
}

export function previewTokenFor(fileSha256: string, fingerprint: string): string {
  return createHash("sha256").update(`${fileSha256}:${fingerprint}`).digest("hex");
}

export const sha256Hex = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

// ---------------------------------------------------------------------------
// Kiểm tệp trước khi ghi
// ---------------------------------------------------------------------------

export interface RestoreDataIssue {
  table: string;
  index: number | null;
  message: string;
}

/** Bảng/cột lạ và kiểu giá trị sai. Lỗi ràng buộc DB (CHECK, trigger) sẽ bắt ở lúc chèn và rollback. */
export function validateRestoreShape(data: BackupData): RestoreDataIssue[] {
  const issues: RestoreDataIssue[] = [];
  const infos = tableInfos();
  for (const table of Object.keys(data)) {
    if (!infos.has(table)) {
      issues.push({ table, index: null, message: "Bảng không có trong ứng dụng" });
    }
  }
  for (const info of infos.values()) {
    const rows = data[info.name] ?? [];
    const known = new Set(info.columns);
    rows.forEach((row, index) => {
      const record = row as Record<string, unknown>;
      for (const [key, value] of Object.entries(record)) {
        if (!known.has(key)) {
          issues.push({ table: info.name, index, message: `Cột lạ: ${key}` });
        } else if (
          value !== null &&
          typeof value !== "string" &&
          typeof value !== "number" &&
          typeof value !== "boolean"
        ) {
          issues.push({ table: info.name, index, message: `Giá trị sai ở cột ${key}` });
        }
      }
    });
  }
  return issues.slice(0, 100);
}

// ---------------------------------------------------------------------------
// Ghi (gọi trong withWriteTransaction)
// ---------------------------------------------------------------------------

/** Xóa toàn bộ dữ liệu nghiệp vụ (không đụng bảng auth, `restore_runs`, `ledger_reset_guard` sau khi xong). */
export async function wipeBusinessData(ex: Executor): Promise<void> {
  await ex.run(sql`INSERT OR IGNORE INTO ledger_reset_guard (id) VALUES (1)`);
  for (const name of NON_BACKUP_DEPENDENTS) {
    await ex.run(sql`DELETE FROM ${sql.identifier(name)}`);
  }
  for (const name of [...BACKUP_TABLES].reverse()) {
    const info = tableInfos().get(name)!;
    if (info.selfRefColumn) {
      // RESTRICT tự tham chiếu kiểm theo từng dòng: bóc lá trước (phí chuyển, reversal, chuỗi luật tách).
      const t = sql.identifier(name);
      const c = sql.identifier(info.selfRefColumn);
      for (let pass = 0; pass < 10_000; pass++) {
        const res = await ex.run(
          sql`DELETE FROM ${t} WHERE ${sql.identifier("id")} NOT IN (SELECT ${c} FROM ${t} WHERE ${c} IS NOT NULL)`,
        );
        if (res.rowsAffected === 0) break;
      }
    }
    await ex.run(sql`DELETE FROM ${sql.identifier(name)}`);
  }
  await ex.run(sql`DELETE FROM ledger_reset_guard`);
}

/** Sắp hàng để cha chèn trước con trong cùng một bảng (tự tham chiếu). Hàng mồ côi giữ ở cuối. */
function orderForInsert(rows: RawRow[], selfRef: string | null): RawRow[] {
  if (!selfRef) return rows;
  const placed = new Set<string>();
  const ordered: RawRow[] = [];
  let pending = rows;
  while (pending.length > 0) {
    const next: RawRow[] = [];
    const before = ordered.length;
    for (const row of pending) {
      const parent = row[selfRef];
      if (parent === null || parent === undefined || placed.has(String(parent))) {
        ordered.push(row);
        placed.add(String(row.id));
      } else {
        next.push(row);
      }
    }
    if (ordered.length === before) {
      ordered.push(...next); // không tiến triển: để DB báo lỗi tham chiếu
      break;
    }
    pending = next;
  }
  return ordered;
}

/** Số tham số tối đa mỗi câu INSERT (SQLite mặc định 32766; chừa dư). */
const MAX_PARAMS = 8_000;

async function insertRows(ex: Executor, info: TableInfo, rows: RawRow[]): Promise<void> {
  const table = sql.identifier(info.name);
  const ordered = orderForInsert(rows, info.selfRefColumn);
  let i = 0;
  while (i < ordered.length) {
    const columns = Object.keys(ordered[i]!).sort();
    const signature = columns.join(",");
    const perRow = Math.max(1, columns.length);
    const maxRows = Math.max(1, Math.floor(MAX_PARAMS / perRow));
    const chunk: RawRow[] = [];
    while (
      i < ordered.length &&
      chunk.length < maxRows &&
      Object.keys(ordered[i]!).sort().join(",") === signature
    ) {
      chunk.push(ordered[i]!);
      i++;
    }
    const cell = (row: RawRow, column: string) => {
      const value = row[column];
      if (column === "id" && info.numericId) return Number(value);
      return typeof value === "boolean" ? (value ? 1 : 0) : (value ?? null);
    };
    await ex.run(
      sql`INSERT INTO ${table} (${sql.join(
        columns.map((c) => sql.identifier(c)),
        sql`, `,
      )}) VALUES ${sql.join(
        chunk.map(
          (row) =>
            sql`(${sql.join(
              columns.map((c) => sql`${cell(row, c)}`),
              sql`, `,
            )})`,
        ),
        sql`, `,
      )}`,
    );
  }
}

/** Ghi đè toàn bộ: xóa rồi chèn theo thứ tự cha → con. Trả số bản ghi theo bảng. */
export async function restoreBusinessData(
  ex: Executor,
  data: BackupData,
): Promise<Record<string, number>> {
  const moneyEpoch = (await readSettings(ex))?.moneyEpoch ?? DEFAULT_SETTINGS.moneyEpoch;
  await wipeBusinessData(ex);
  const counts: Record<string, number> = {};
  for (const name of BACKUP_TABLES) {
    const rows = (data[name] ?? []) as RawRow[];
    counts[name] = rows.length;
    if (rows.length > 0) await insertRows(ex, tableInfos().get(name)!, rows);
  }
  // Phiên bản thuộc về sổ đang mở, kể cả khi bản sao lưu đến từ đơn vị khác.
  await getSettings(ex);
  await ex
    .update(main.settings)
    .set({ moneyEpoch: moneyEpoch + 1, updatedAt: sql`${main.settings.updatedAt}` })
    .where(eq(main.settings.id, 1));
  return counts;
}
