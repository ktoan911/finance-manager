/**
 * Truy cập dữ liệu máy tính tiết kiệm: bảng lãi, kịch bản đã lưu, nhắc đáo hạn.
 * Không đụng giao dịch/số dư/ngân sách. Hàm ghi chạy trong `withWriteTransaction`.
 * Idempotency dựa vào UNIQUE(`idempotency_key`).
 */
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { UpsertRateTableData } from "@/contracts/savings";
import * as sv from "@/db/savings-schema";
import { DomainError } from "@/domain/errors";
import { isUniqueViolation, type Executor } from "./executor";

// ---------------------------------------------------------------------------
// Bảng lãi
// ---------------------------------------------------------------------------

export interface RateTableWithRows {
  table: sv.SavingsRateTableRow;
  rows: sv.SavingsRateRowRow[];
}

export async function listRateTables(ex: Executor): Promise<RateTableWithRows[]> {
  const tables = await ex
    .select()
    .from(sv.savingsRateTables)
    .orderBy(asc(sv.savingsRateTables.institution), asc(sv.savingsRateTables.productName));
  if (tables.length === 0) return [];
  const rows = await ex
    .select()
    .from(sv.savingsRateRows)
    .where(
      inArray(
        sv.savingsRateRows.tableId,
        tables.map((t) => t.id),
      ),
    )
    .orderBy(asc(sv.savingsRateRows.termMonths));
  return tables.map((table) => ({ table, rows: rows.filter((r) => r.tableId === table.id) }));
}

export async function getRateTable(ex: Executor, id: string): Promise<RateTableWithRows | null> {
  const table = await ex
    .select()
    .from(sv.savingsRateTables)
    .where(eq(sv.savingsRateTables.id, id))
    .get();
  if (!table) return null;
  const rows = await ex
    .select()
    .from(sv.savingsRateRows)
    .where(eq(sv.savingsRateRows.tableId, id))
    .orderBy(asc(sv.savingsRateRows.termMonths));
  return { table, rows };
}

/** Tạo hoặc sửa bảng (thay toàn bộ dòng). Trùng tổ chức + sản phẩm → CONFLICT. */
export async function upsertRateTable(tx: Executor, d: UpsertRateTableData): Promise<string> {
  const values = {
    institution: d.institution,
    productName: d.productName,
    recordedOn: d.recordedOn,
    source: d.source ?? null,
    ordinaryRatePpm: d.ordinaryRatePpm,
    earlyWithdrawalRatePpm: d.earlyWithdrawalRatePpm ?? null,
    interestBaseUnit: d.interestBaseUnit,
  };
  let id: string;
  try {
    if (d.id) {
      const existing = await getRateTable(tx, d.id);
      if (!existing) throw new DomainError("NOT_FOUND", "Không tìm thấy bảng lãi");
      await tx
        .update(sv.savingsRateTables)
        .set({ ...values, updatedAt: Date.now() })
        .where(eq(sv.savingsRateTables.id, d.id));
      await tx.delete(sv.savingsRateRows).where(eq(sv.savingsRateRows.tableId, d.id));
      id = d.id;
    } else {
      const inserted = await tx
        .insert(sv.savingsRateTables)
        .values(values)
        .returning({ id: sv.savingsRateTables.id })
        .get();
      id = inserted.id;
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new DomainError("CONFLICT", "Đã có bảng lãi cùng tổ chức và tên sản phẩm.", {
        productName: ["Đã có bảng lãi cùng tổ chức và tên sản phẩm."],
      });
    }
    throw error;
  }
  await tx.insert(sv.savingsRateRows).values(
    d.rows.map((r) => ({
      tableId: id,
      termMonths: r.termMonths,
      ratePpm: r.ratePpm,
      compounding: r.compounding,
      interimPayoutMonths: r.interimPayoutMonths ?? null,
      onMaturity: r.onMaturity,
    })),
  );
  return id;
}

export async function deleteRateTable(tx: Executor, id: string): Promise<void> {
  const res = await tx
    .delete(sv.savingsRateTables)
    .where(eq(sv.savingsRateTables.id, id))
    .returning({ id: sv.savingsRateTables.id });
  if (res.length === 0) throw new DomainError("NOT_FOUND", "Không tìm thấy bảng lãi");
}

// ---------------------------------------------------------------------------
// Kịch bản
// ---------------------------------------------------------------------------

export async function listScenarios(ex: Executor): Promise<sv.SavingsScenarioRow[]> {
  return ex
    .select()
    .from(sv.savingsScenarios)
    .orderBy(desc(sv.savingsScenarios.createdAt), asc(sv.savingsScenarios.name));
}

export async function getScenario(ex: Executor, id: string): Promise<sv.SavingsScenarioRow> {
  const row = await ex
    .select()
    .from(sv.savingsScenarios)
    .where(eq(sv.savingsScenarios.id, id))
    .get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy kịch bản");
  return row;
}

export type NewScenario = typeof sv.savingsScenarios.$inferInsert;

/** Ghi kịch bản; cùng `idempotencyKey` trả bản đã có (`replayed`). */
export async function insertScenario(
  tx: Executor,
  row: NewScenario,
): Promise<{ id: string; replayed: boolean }> {
  const existing = await tx
    .select({ id: sv.savingsScenarios.id })
    .from(sv.savingsScenarios)
    .where(eq(sv.savingsScenarios.idempotencyKey, row.idempotencyKey))
    .get();
  if (existing) return { id: existing.id, replayed: true };
  const inserted = await tx
    .insert(sv.savingsScenarios)
    .values(row)
    .returning({ id: sv.savingsScenarios.id })
    .get();
  return { id: inserted.id, replayed: false };
}

export async function deleteScenario(tx: Executor, id: string): Promise<number> {
  const reminders = await countReminders(tx, [id]);
  // D46: xóa nhắc nhở con trực tiếp, không trông vào ON DELETE CASCADE (Turso có thể tắt khóa ngoại).
  await tx.delete(sv.savingsReminders).where(eq(sv.savingsReminders.scenarioId, id));
  const res = await tx
    .delete(sv.savingsScenarios)
    .where(eq(sv.savingsScenarios.id, id))
    .returning({ id: sv.savingsScenarios.id });
  if (res.length === 0) throw new DomainError("NOT_FOUND", "Không tìm thấy kịch bản");
  return reminders.get(id) ?? 0;
}

// ---------------------------------------------------------------------------
// Nhắc đáo hạn
// ---------------------------------------------------------------------------

export async function countReminders(
  ex: Executor,
  scenarioIds?: readonly string[],
): Promise<Map<string, number>> {
  const q = ex
    .select({ scenarioId: sv.savingsReminders.scenarioId, n: sql<number>`count(*)` })
    .from(sv.savingsReminders);
  const rows = await (
    scenarioIds && scenarioIds.length > 0
      ? q.where(inArray(sv.savingsReminders.scenarioId, [...scenarioIds]))
      : q
  ).groupBy(sv.savingsReminders.scenarioId);
  return new Map(rows.map((r) => [r.scenarioId, Number(r.n)]));
}

export async function listReminders(
  ex: Executor,
  scenarioId?: string,
): Promise<(sv.SavingsReminderRow & { scenarioName: string })[]> {
  const q = ex
    .select({ r: sv.savingsReminders, scenarioName: sv.savingsScenarios.name })
    .from(sv.savingsReminders)
    .innerJoin(sv.savingsScenarios, eq(sv.savingsReminders.scenarioId, sv.savingsScenarios.id));
  const rows = await (
    scenarioId ? q.where(eq(sv.savingsReminders.scenarioId, scenarioId)) : q
  ).orderBy(asc(sv.savingsReminders.remindOn), asc(sv.savingsReminders.maturityDate));
  return rows.map(({ r, scenarioName }) => ({ ...r, scenarioName }));
}

export type NewReminder = typeof sv.savingsReminders.$inferInsert;

/** Ghi nhắc; cùng khóa → bản đã có. Đã có nhắc cho đúng mốc đó → CONFLICT. */
export async function insertReminder(
  tx: Executor,
  row: NewReminder,
): Promise<{ id: string; replayed: boolean }> {
  const existing = await tx
    .select({ id: sv.savingsReminders.id })
    .from(sv.savingsReminders)
    .where(eq(sv.savingsReminders.idempotencyKey, row.idempotencyKey))
    .get();
  if (existing) return { id: existing.id, replayed: true };
  try {
    const inserted = await tx
      .insert(sv.savingsReminders)
      .values(row)
      .returning({ id: sv.savingsReminders.id })
      .get();
    return { id: inserted.id, replayed: false };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new DomainError("CONFLICT", "Mốc đáo hạn này đã có lời nhắc.");
    }
    throw error;
  }
}

export async function deleteReminder(tx: Executor, id: string): Promise<void> {
  const res = await tx
    .delete(sv.savingsReminders)
    .where(eq(sv.savingsReminders.id, id))
    .returning({ id: sv.savingsReminders.id });
  if (res.length === 0) throw new DomainError("NOT_FOUND", "Không tìm thấy lời nhắc");
}
