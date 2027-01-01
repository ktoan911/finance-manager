/**
 * D54: khoản định kỳ tự ghi khi đến hạn, và "Đã trả" một chạm cho một lần đến hạn.
 *
 * Một lần đến hạn được ghi thành giao dịch chi (đúng số tiền, tài khoản, danh mục của lần đó) và
 * khớp luôn với khoản kế hoạch, nên dự báo Dòng tiền không đếm hai lần. Khóa chống trùng
 * `rec:<ruleId>:<ngày gốc>` ⇒ cron chạy lại hay bấm hai lần cũng chỉ có một giao dịch.
 */
import { and, asc, between, eq, isNotNull, isNull, like } from "drizzle-orm";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, maxDate, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { expandRecurrence, isOccurrenceDate, type Occurrence } from "@/domain/planning";
import type { Db } from "@/db/create-client";
import { withWriteTransaction, type Executor } from "./executor";
import { matchPlannedItem } from "./planned";
import { domainGuard, loadLinks, loadRule, loadRules, type OccurrencePayload } from "./recurring";
import { createTransaction } from "./transactions";

/** D67: khoản chi ghi tay cách ngày đến hạn tối đa chừng này ngày được coi là chính lần đó. */
export const AUTO_RECORD_ADOPT_DAYS = 3;

/** Cron bị lỡ vài ngày vẫn ghi bù các lần trong khoảng này. */
export const AUTO_RECORD_LOOKBACK_DAYS = 14;

export async function setRuleAutoRecord(
  ex: Executor,
  ruleId: string,
  on: boolean,
  today: LocalDate,
): Promise<{ autoRecordSince: LocalDate | null }> {
  const { row } = await loadRule(ex, ruleId);
  if (row.archivedAt !== null) throw new DomainError("CONFLICT", "Lịch đã kết thúc");
  if (on) {
    if (row.direction !== "out")
      throw new DomainError("VALIDATION", "Chỉ khoản chi mới tự ghi được", {
        autoRecord: ["Chỉ khoản chi mới tự ghi được"],
      });
    if (!row.categoryId)
      throw new DomainError("VALIDATION", "Chọn danh mục cho lịch này trước khi bật tự ghi", {
        categoryId: ["Chọn danh mục cho lịch này trước khi bật tự ghi"],
      });
  }
  const since = on ? (row.autoRecordSince ?? today) : null;
  await ex
    .update(p.recurringRules)
    .set({ autoRecordSince: since })
    .where(eq(p.recurringRules.id, ruleId));
  return { autoRecordSince: since };
}

function findOccurrence(
  loaded: Awaited<ReturnType<typeof loadRule>>,
  originalDate: LocalDate,
): Occurrence<OccurrencePayload> | undefined {
  return domainGuard(() =>
    expandRecurrence(loaded.rule, {
      start: addDays(originalDate, -1),
      endExclusive: addDays(originalDate, 1),
    }),
  ).find((o) => o.originalDate === originalDate);
}

export interface RecordedOccurrence {
  transactionId: string;
  replayed: boolean;
  /** D67: khớp với khoản chi bạn đã ghi tay, không tạo giao dịch mới. */
  adopted: boolean;
  name: string;
  amount: number;
  date: LocalDate;
}

/**
 * D67: khoản chi đã ghi tay cho lần này (cùng danh mục, đúng số tiền, lệch ≤ 3 ngày, chưa khớp kế
 * hoạch nào, không phải do app tự ghi). Có thì khớp luôn thay vì ghi thêm một khoản trùng.
 */
async function findManualPayment(
  ex: Executor,
  d: { categoryId: string; amount: number; date: LocalDate },
): Promise<string | null> {
  const rows = await ex
    .select({ id: s.transactions.id, key: s.transactions.idempotencyKey })
    .from(s.transactions)
    .innerJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, s.transactions.id))
    .leftJoin(s.plannedItems, eq(s.plannedItems.matchedTransactionId, s.transactions.id))
    .where(
      and(
        isNull(s.transactions.deletedAt),
        eq(s.transactions.type, "expense"),
        eq(s.transactions.amount, d.amount),
        eq(s.transactionSplits.categoryId, d.categoryId),
        between(
          s.transactions.date,
          addDays(d.date, -AUTO_RECORD_ADOPT_DAYS),
          addDays(d.date, AUTO_RECORD_ADOPT_DAYS),
        ),
        isNull(s.plannedItems.id),
      ),
    )
    .orderBy(asc(s.transactions.date), asc(s.transactions.createdAt));
  return rows.find((r) => !r.key?.startsWith("rec:"))?.id ?? null;
}

/** Ghi một lần đến hạn thành giao dịch chi và khớp với kế hoạch. */
export async function recordOccurrence(
  ex: Executor,
  d: { ruleId: string; originalDate: LocalDate; amount?: number | null; note?: string | null },
  today: LocalDate,
  opts: { adoptManual?: boolean } = {},
): Promise<RecordedOccurrence> {
  const loaded = await loadRule(ex, d.ruleId);
  const { row } = loaded;
  if (row.direction !== "out")
    throw new DomainError("VALIDATION", "Chỉ ghi nhanh được khoản chi định kỳ");
  if (!isOccurrenceDate(loaded.rule, d.originalDate))
    throw new DomainError("VALIDATION", "Ngày này không phải một lần của lịch", {
      originalDate: ["Ngày này không phải một lần của lịch"],
    });
  const occ = findOccurrence(loaded, d.originalDate);
  if (!occ) throw new DomainError("NOT_FOUND", "Không tìm thấy lần đến hạn này");
  const baseKey = `rec:${occ.key}`;
  const links = await loadLinks(ex, [row.id]);
  const link = links.get(occ.key);
  if (link?.planned.status === "matched" && link.planned.matchedTransactionId)
    return {
      transactionId: link.planned.matchedTransactionId,
      replayed: true,
      adopted: false,
      name: row.name,
      amount: link.planned.amount,
      date: link.planned.date as LocalDate,
    };
  if (!occ.active) throw new DomainError("CONFLICT", "Lần này đã bỏ qua hoặc lịch đang tạm dừng");
  const categoryId = occ.payload.categoryId ?? row.categoryId;
  if (!categoryId)
    throw new DomainError("VALIDATION", "Lịch chưa có danh mục", {
      categoryId: ["Chọn danh mục cho lịch này trước"],
    });
  const amount = d.amount ?? occ.payload.amount;
  // Trả sớm thì ghi ngày hôm nay; đến hạn rồi thì ghi đúng ngày đến hạn.
  const date = occ.date <= today ? occ.date : today;
  const manualId = opts.adoptManual
    ? await findManualPayment(ex, { categoryId, amount, date: occ.date })
    : null;
  let transactionId = manualId;
  if (!transactionId) {
    // Giao dịch của lần này từng bị xóa ⇒ bấm "Đã trả" lại dùng khóa mới (khóa cũ trỏ bản đã xóa).
    const deleted = await ex
      .select({ id: s.transactions.id })
      .from(s.transactions)
      .where(
        and(
          like(s.transactions.idempotencyKey, `${baseKey}%`),
          isNotNull(s.transactions.deletedAt),
        ),
      );
    const tx = await createTransaction(ex, {
      type: "expense",
      date,
      amount,
      accountId: occ.payload.accountId,
      merchant: row.name,
      note: d.note ?? occ.payload.note ?? "Khoản định kỳ",
      splits: [{ categoryId, amount }],
      idempotencyKey: deleted.length > 0 ? `${baseKey}:${deleted.length + 1}` : baseKey,
    });
    transactionId = tx.data.transaction.id;
  }
  if (link && link.planned.status !== "cancelled") {
    await matchPlannedItem(ex, link.planned.id, transactionId, "close");
  } else if (!link) {
    const [planned] = await ex
      .insert(s.plannedItems)
      .values({
        date: occ.date,
        direction: "out",
        amount: occ.payload.amount,
        accountId: occ.payload.accountId,
        categoryId: occ.payload.categoryId,
        label: row.name,
        note: occ.payload.note,
        status: "matched",
        matchedTransactionId: transactionId,
        matchRemainderChoice: "close",
      })
      .returning();
    const linked = await ex
      .insert(p.recurringOccurrences)
      .values({
        ruleId: row.id,
        occurrenceDate: occ.originalDate,
        occurrenceKey: occ.key,
        plannedItemId: planned!.id,
      })
      .onConflictDoNothing()
      .returning();
    if (linked.length === 0) {
      await ex.delete(s.plannedItems).where(eq(s.plannedItems.id, planned!.id));
      const again = (await loadLinks(ex, [row.id])).get(occ.key);
      if (again && again.planned.status === "planned")
        await matchPlannedItem(ex, again.planned.id, transactionId, "close");
    }
  }
  return {
    transactionId,
    replayed: false,
    adopted: manualId !== null,
    name: row.name,
    amount,
    date,
  };
}

export interface AutoRecordResult {
  recorded: RecordedOccurrence[];
  /** Khớp với khoản đã ghi tay, không ghi thêm. */
  adopted: RecordedOccurrence[];
  failed: { name: string; reason: string }[];
}

/**
 * Ghi các lần đến hạn (tới hôm nay) của mọi lịch đang bật tự ghi. Gọi từ cron sáng, lúc mở app và
 * ngay sau khi tạo/bật lịch (D67); chạy lại không ghi trùng. Mỗi lần ghi trong một transaction
 * riêng: một lần lỗi (tài khoản đã lưu trữ…) không chặn các lần khác. Giao dịch tự ghi mà người
 * dùng đã xóa thì không ghi lại.
 */
export async function runAutoRecord(
  db: Db,
  today: LocalDate,
  opts: { ruleIds?: readonly string[] } = {},
): Promise<AutoRecordResult> {
  const out: AutoRecordResult = { recorded: [], adopted: [], failed: [] };
  const rows = await db
    .select({ id: p.recurringRules.id })
    .from(p.recurringRules)
    .where(
      and(
        isNotNull(p.recurringRules.autoRecordSince),
        isNull(p.recurringRules.archivedAt),
        eq(p.recurringRules.direction, "out"),
      ),
    );
  const ids = rows.map((r) => r.id).filter((id) => !opts.ruleIds || opts.ruleIds.includes(id));
  if (ids.length === 0) return out;

  const due: { ruleId: string; name: string; originalDate: LocalDate; key: string }[] = [];
  for (const { row, rule } of await loadRules(db, { ids })) {
    const since = row.autoRecordSince as LocalDate;
    const from = maxDate(since, addDays(today, -AUTO_RECORD_LOOKBACK_DAYS));
    if (from > today) continue;
    for (const o of domainGuard(() =>
      expandRecurrence(rule, { start: from, endExclusive: addDays(today, 1) }),
    )) {
      if (o.active && o.originalDate >= since && o.date <= today)
        due.push({ ruleId: row.id, name: row.name, originalDate: o.originalDate, key: o.key });
    }
  }
  if (due.length === 0) return out;

  // Lọc trước bằng lần đọc gộp: đa số lần mở app không còn gì để ghi.
  const [links, deleted] = await Promise.all([
    loadLinks(db, [...new Set(due.map((d) => d.ruleId))]),
    db
      .select({ key: s.transactions.idempotencyKey })
      .from(s.transactions)
      .where(
        and(like(s.transactions.idempotencyKey, "rec:%"), isNotNull(s.transactions.deletedAt)),
      ),
  ]);
  const removed = new Set(deleted.map((d) => d.key));
  for (const d of due) {
    const status = links.get(d.key)?.planned.status;
    if (status === "matched" || status === "cancelled" || removed.has(`rec:${d.key}`)) continue;
    try {
      const res = await withWriteTransaction(db, (tx) =>
        recordOccurrence(tx, d, today, { adoptManual: true }),
      );
      if (res.adopted) out.adopted.push(res);
      else if (!res.replayed) out.recorded.push(res);
    } catch (error) {
      out.failed.push({
        name: d.name,
        reason: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return out;
}
