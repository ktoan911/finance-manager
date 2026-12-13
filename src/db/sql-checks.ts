/**
 * Helper CHECK/cột dùng chung cho schema Đợt 2/3 (`planning-schema.ts`, `import-schema.ts`).
 * Chặt hơn helper nội bộ của `schema.ts` (Đợt 1) theo rà soát bảo mật:
 * - SEC-3: cột tiền/đếm phải thật sự là INTEGER (`typeof(x) = 'integer'`), không nhận 1.5 hay '100abc'.
 * - SEC-5: ngày phải có thật (`x IS date(x)`), không chỉ khớp GLOB.
 * File này không khớp glob `src/db/*schema.ts` của drizzle.config nên không sinh bảng.
 */
import { sql, type SQL } from "drizzle-orm";
import { integer, text, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

export const MAX_ABS_YEN_SQL = sql.raw("1000000000000");

/** `'a', 'b'` cho CHECK … IN (…). Chỉ dùng với hằng enum nội bộ. */
export const inList = (values: readonly string[]): SQL =>
  sql.raw(values.map((v) => `'${v.replace(/'/g, "''")}'`).join(", "));

/** Cột enum NOT NULL hoặc NULL: `x IN (…)` (NULL tự qua nếu cột cho phép NULL). */
export const enumCheck = (column: AnySQLiteColumn, values: readonly string[]): SQL =>
  sql`(${column} IN (${inList(values)}))`;

/** Ngày `YYYY-MM-DD` có thật. NULL qua (cột NOT NULL tự chặn NULL). */
export const realDateCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} IS NULL OR (${column} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND ${column} IS date(${column})))`;

/** Số nguyên SQLite thật (không REAL/TEXT). NULL qua. */
export const isIntegerCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} IS NULL OR typeof(${column}) = 'integer')`;

/** Tiền có dấu: INTEGER, |x| ≤ 1e12 (D3). NULL qua. */
export const yenCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} IS NULL OR (typeof(${column}) = 'integer' AND abs(${column}) <= ${MAX_ABS_YEN_SQL}))`;

/** Tiền > 0. NULL qua. */
export const positiveYenCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} IS NULL OR (typeof(${column}) = 'integer' AND ${column} > 0 AND ${column} <= ${MAX_ABS_YEN_SQL}))`;

/** Tiền ≥ 0. NULL qua. */
export const nonNegativeYenCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} IS NULL OR (typeof(${column}) = 'integer' AND ${column} >= 0 AND ${column} <= ${MAX_ABS_YEN_SQL}))`;

/** Số nguyên trong [min, max]. NULL qua. */
export const intRangeCheck = (column: AnySQLiteColumn, min: number, max: number): SQL =>
  sql`(${column} IS NULL OR (typeof(${column}) = 'integer' AND ${column} BETWEEN ${sql.raw(String(min))} AND ${sql.raw(String(max))}))`;

/** Boolean lưu 0/1. */
export const boolCheck = (column: AnySQLiteColumn): SQL => sql`(${column} IN (0, 1))`;

/** Chuỗi không rỗng sau trim, tối đa `max` ký tự. NULL qua. */
export const textCheck = (column: AnySQLiteColumn, max: number): SQL =>
  sql`(${column} IS NULL OR (typeof(${column}) = 'text' AND length(trim(${column})) > 0 AND length(${column}) <= ${sql.raw(String(max))}))`;

/** JSON hợp lệ (kiểu dữ liệu chi tiết do Zod trong contracts kiểm). NULL qua. */
export const jsonCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} IS NULL OR json_valid(${column}))`;

// ---------------------------------------------------------------------------
// Helper của bảng Đợt 1 (`schema.ts`). Giữ NGUYÊN văn bản SQL như migration 0003 để drizzle-kit
// không tái tạo bảng Đợt 1; khác helper ở trên ở chỗ không tự cho qua NULL (cột tự xử lý NULL).
// ---------------------------------------------------------------------------

/**
 * Ngày `YYYY-MM-DD` có thật (SEC-5): đúng mẫu VÀ `date(x)` trả lại đúng chuỗi đó
 * (`date('2026-02-30')` = '2026-03-02', `date('2026-19-39')` = NULL ⇒ bị loại).
 */
export const isoDateCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${column} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND ${column} IS date(${column}))`;

/** Số nguyên thật (SEC-3): cột INTEGER của SQLite vẫn nhận REAL/TEXT nếu không kiểm `typeof`. */
export const isInteger = (column: AnySQLiteColumn): SQL => sql`typeof(${column}) = 'integer'`;

/** Tiền JPY (D3, SEC-3): số nguyên và |x| ≤ 1e12. */
export const yenRangeCheck = (column: AnySQLiteColumn): SQL =>
  sql`(${isInteger(column)} AND abs(${column}) <= ${MAX_ABS_YEN_SQL})`;

// ---------------------------------------------------------------------------
// Cột chuẩn
// ---------------------------------------------------------------------------

export const idColumn = () =>
  text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

export const createdAtColumn = () =>
  integer("created_at")
    .notNull()
    .$defaultFn(() => Date.now());

export const updatedAtColumn = () =>
  integer("updated_at")
    .notNull()
    .$defaultFn(() => Date.now())
    .$onUpdateFn(() => Date.now());
