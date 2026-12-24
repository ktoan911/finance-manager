/**
 * D54: khoản định kỳ tự ghi khi đến hạn, và "Đã trả" một chạm cho một lần đến hạn.
 *
 * Một lần đến hạn được ghi thành giao dịch chi (đúng số tiền, tài khoản, danh mục của lần đó) và
 * khớp luôn với khoản kế hoạch, nên dự báo Dòng tiền không đếm hai lần. Khóa chống trùng
 * `rec:<ruleId>:<ngày gốc>` ⇒ cron chạy lại hay bấm hai lần cũng chỉ có một giao dịch.
 */
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, maxDate, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { expandRecurrence, isOccurrenceDate, type Occurrence } from "@/domain/planning";
import type { Db } from "@/db/create-client";
import { withWriteTransaction, type Executor } from "./executor";
import { matchPlannedItem } from "./planned";
import { domainGuard, loadLinks, loadRule, type OccurrencePayload } from "./recurring";
import { createTransaction } from "./transactions";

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
  name: string;
  amount: number;
  date: LocalDate;
}

/** Ghi một lần đến hạn thành giao dịch chi và khớp với kế hoạch. */
export async function recordOccurrence(
  ex: Executor,
  d: { ruleId: string; originalDate: LocalDate; amount?: number | null; note?: string | null },
  today: LocalDate,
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
  const idempotencyKey = `rec:${occ.key}`;
  const links = await loadLinks(ex, [row.id]);
  const link = links.get(occ.key);
  if (link?.planned.status === "matched" && link.planned.matchedTransactionId)
    return {
      transactionId: link.planned.matchedTransactionId,
      replayed: true,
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
  const tx = await createTransaction(ex, {
    type: "expense",
    date,
    amount,
    accountId: occ.payload.accountId,
    merchant: row.name,
    note: d.note ?? occ.payload.note ?? "Khoản định kỳ",
    splits: [{ categoryId, amount }],
    idempotencyKey,
  });
  const transactionId = tx.data.transaction.id;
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
  return { transactionId, replayed: tx.replayed, name: row.name, amount, date };
}

/**
 * Cron sáng: ghi các lần đến hạn (tới hôm nay) của mọi lịch đang bật tự ghi. Mỗi lần ghi trong một
 * transaction riêng: một lần lỗi (tài khoản đã lưu trữ…) không chặn các lần khác.
 */
export async function runAutoRecord(
  db: Db,
  today: LocalDate,
): Promise<{ recorded: RecordedOccurrence[]; failed: { name: string; reason: string }[] }> {
  const rules = await db
    .select()
    .from(p.recurringRules)
    .where(
      and(
        isNotNull(p.recurringRules.autoRecordSince),
        isNull(p.recurringRules.archivedAt),
        eq(p.recurringRules.direction, "out"),
      ),
    );
  const recorded: RecordedOccurrence[] = [];
  const failed: { name: string; reason: string }[] = [];
  for (const r of rules) {
    const since = r.autoRecordSince as LocalDate;
    const from = maxDate(since, addDays(today, -AUTO_RECORD_LOOKBACK_DAYS));
    if (from > today) continue;
    const loaded = await loadRule(db, r.id);
    const occs = domainGuard(() =>
      expandRecurrence(loaded.rule, { start: from, endExclusive: addDays(today, 1) }),
    ).filter((o) => o.active && o.originalDate >= since && o.date <= today);
    for (const o of occs) {
      try {
        const res = await withWriteTransaction(db, (tx) =>
          recordOccurrence(tx, { ruleId: r.id, originalDate: o.originalDate }, today),
        );
        if (!res.replayed) recorded.push(res);
      } catch (error) {
        failed.push({
          name: r.name,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return { recorded, failed };
}
