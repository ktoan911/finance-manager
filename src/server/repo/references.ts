/**
 * D46 (kiểm thử POT-01): xóa cứng an toàn kể cả khi kết nối không bật `PRAGMA foreign_keys`
 * (Turso tắt mặc định và PRAGMA chỉ có hiệu lực trên kết nối đã chạy nó). Danh sách khóa ngoại đọc
 * từ chính schema SQLite (`pragma_foreign_key_list`), nên bảng mới thêm sau này cũng được tính.
 * Cùng file: kiểm tra toàn vẹn dữ liệu chỉ đọc cho trang Cài đặt → Dữ liệu.
 */
import { sql } from "drizzle-orm";
import type { DataIntegrityReport } from "@/contracts/integrity";
import { DomainError } from "@/domain/errors";
import type { Executor } from "./executor";

interface ForeignKeyRef {
  tbl: string;
  col: string;
  onDelete: string;
}

/** Các cột (bảng con) có khóa ngoại trỏ tới bảng `parent`. */
export async function foreignKeysTo(ex: Executor, parent: string): Promise<ForeignKeyRef[]> {
  return ex.all<ForeignKeyRef>(sql`
    SELECT m.name AS tbl, f."from" AS col, f.on_delete AS onDelete
    FROM sqlite_master m, pragma_foreign_key_list(m.name) f
    WHERE m.type = 'table' AND f."table" = ${parent}
  `);
}

/**
 * Xóa dòng `id` của bảng `parent` như khi bật khóa ngoại: còn dòng nào tham chiếu kiểu RESTRICT /
 * NO ACTION ⇒ CONFLICT với `conflictMessage`; SET NULL ⇒ đặt NULL; CASCADE ⇒ xóa dòng con trước
 * (đệ quy tối đa 3 tầng cho bảng có cột `id`). Trả số dòng cha đã xóa.
 */
export async function deleteRowCheckingReferences(
  ex: Executor,
  parent: string,
  id: string,
  conflictMessage: string,
  depth = 0,
): Promise<number> {
  const refs = await foreignKeysTo(ex, parent);
  const cascade: ForeignKeyRef[] = [];
  const setNull: ForeignKeyRef[] = [];
  for (const r of refs) {
    const action = r.onDelete.toUpperCase();
    if (action === "CASCADE") {
      cascade.push(r);
      continue;
    }
    if (action === "SET NULL") {
      setNull.push(r);
      continue;
    }
    const [row] = await ex.all<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM ${sql.identifier(r.tbl)} WHERE ${sql.identifier(r.col)} = ${id}`,
    );
    if ((row?.n ?? 0) > 0) throw new DomainError("CONFLICT", conflictMessage);
  }
  for (const r of setNull) {
    await ex.run(
      sql`UPDATE ${sql.identifier(r.tbl)} SET ${sql.identifier(r.col)} = NULL WHERE ${sql.identifier(r.col)} = ${id}`,
    );
  }
  for (const r of cascade) {
    // Xóa từng dòng con theo cùng luật (để cháu của nó cũng được xử lý), tối đa 3 tầng.
    const hasId = await ex.all<{ n: number }>(
      sql`SELECT COUNT(*) AS n FROM pragma_table_info(${r.tbl}) WHERE name = 'id'`,
    );
    if (depth < 3 && (hasId[0]?.n ?? 0) > 0) {
      const children = await ex.all<{ id: string }>(
        sql`SELECT id FROM ${sql.identifier(r.tbl)} WHERE ${sql.identifier(r.col)} = ${id}`,
      );
      for (const c of children)
        await deleteRowCheckingReferences(ex, r.tbl, c.id, conflictMessage, depth + 1);
    } else {
      await ex.run(
        sql`DELETE FROM ${sql.identifier(r.tbl)} WHERE ${sql.identifier(r.col)} = ${id}`,
      );
    }
  }
  const deleted = await ex.all<{ id: string }>(
    sql`DELETE FROM ${sql.identifier(parent)} WHERE id = ${id} RETURNING id`,
  );
  return deleted.length;
}

/** Chỉ đọc. Chạy được dù khóa ngoại có được bật trên kết nối hay không. */
export async function checkDataIntegrity(ex: Executor): Promise<DataIntegrityReport> {
  const orphans = await ex.all<{ table: string }>(sql`PRAGMA foreign_key_check`);
  const [splits] = await ex.all<{ n: number }>(sql`
    SELECT COUNT(*) AS n FROM transactions t
    WHERE t.deleted_at IS NULL AND t.type IN ('expense', 'income')
      AND t.amount <> (SELECT COALESCE(SUM(s.amount), 0) FROM transaction_splits s WHERE s.transaction_id = t.id)
  `);
  const [overlaps] = await ex.all<{ n: number }>(sql`
    SELECT COUNT(*) AS n FROM budget_periods a JOIN budget_periods b
      ON a.id < b.id AND a.start < b.end_exclusive AND b.start < a.end_exclusive
  `);
  const tables = [...new Set(orphans.map((o) => String(o.table)))];
  return {
    orphanRows: orphans.length,
    orphanTables: tables.slice(0, 10),
    splitMismatches: Number(splits?.n ?? 0),
    overlappingPeriods: Number(overlaps?.n ?? 0),
  };
}
