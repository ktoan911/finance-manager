/**
 * Gợi ý khớp kế hoạch ↔ giao dịch bằng quy tắc thấy được (spec Đợt 2 §4): cùng hướng, cùng tài
 * khoản, số tiền và ngày gần. Kế hoạch trả thẻ chỉ khớp transfer từ tài khoản trả sang ĐÚNG thẻ.
 * Không ghi gì; thao tác khớp dùng `matchPlannedItem`/`unmatchPlannedItem` của Đợt 1.
 */
import { and, eq, gte, isNull, lt } from "drizzle-orm";
import type { MatchCandidateVM, MatchCandidatesVM } from "@/contracts/wave2";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatYen, yen } from "@/domain/money";
import { balanceEffects } from "@/domain/transactions";
import type { Executor } from "./executor";
import { groupJoined, loadFeesOf, loadTransactionsByIds } from "./transactions";
import { plannedRef, transactionRowVM, type CoreData } from "./views";

export interface MatchQuery {
  plannedItemId?: string | undefined;
  transactionId?: string | undefined;
  searchDays: number;
  q?: string | undefined;
}

/** Tác động có dấu của giao dịch lên một tài khoản. */
function effectOn(t: s.TransactionRow, accountId: string): number {
  let net = 0;
  for (const e of balanceEffects({
    type: t.type,
    amount: yen(t.amount),
    accountId: t.accountId,
    toAccountId: t.toAccountId,
  })) {
    if (e.accountId === accountId) net += e.amount;
  }
  return net;
}

/** Giao dịch có thể là "thực hiện" của kế hoạch không (bỏ qua số tiền/ngày). */
function compatible(plan: s.PlannedItemRow, t: s.TransactionRow, cardId: string | null): boolean {
  if (t.deletedAt !== null || t.type === "adjustment") return false;
  if (cardId)
    return t.type === "transfer" && t.accountId === plan.accountId && t.toAccountId === cardId;
  const effect = effectOn(t, plan.accountId);
  return plan.direction === "out" ? effect < 0 : effect > 0;
}

const text = (t: s.TransactionRow) => `${t.merchant ?? ""} ${t.note ?? ""}`.toLowerCase();

interface Ranked {
  plan: s.PlannedItemRow;
  tx: s.TransactionRow;
  dayDiff: number;
  amountMatches: boolean;
  elsewhere: boolean;
}

function reasonsOf(r: Ranked): string[] {
  const out: string[] = [];
  out.push(
    r.amountMatches
      ? "Cùng số tiền"
      : `Số tiền khác ${formatYen(Math.abs(effectOn(r.tx, r.plan.accountId)))} so với ${formatYen(r.plan.amount)}`,
  );
  out.push(r.dayDiff === 0 ? "Cùng ngày" : `Lệch ${Math.abs(r.dayDiff)} ngày`);
  if (r.elsewhere) out.push("Đã được khớp ở nơi khác");
  return out;
}

/** D20: xếp theo độ lệch số tiền rồi độ lệch ngày (ứng viên đã khớp nơi khác xuống cuối). */
const amountGap = (r: Ranked) => Math.abs(Math.abs(effectOn(r.tx, r.plan.accountId)) - r.plan.amount);
const rankKey = (r: Ranked) => [r.elsewhere ? 1 : 0, amountGap(r), Math.abs(r.dayDiff)];

function compareRanked(a: Ranked, b: Ranked): number {
  const ka = rankKey(a);
  const kb = rankKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! - kb[i]!;
  return a.tx.date < b.tx.date ? -1 : a.tx.date > b.tx.date ? 1 : a.tx.id.localeCompare(b.tx.id);
}

/** Tự chọn chỉ khi ứng viên đầu cùng số tiền, chưa khớp nơi khác và không có ứng viên ngang hạng. */
function autoSelect(sorted: Ranked[], idOf: (r: Ranked) => string): string | null {
  const [first, second] = sorted;
  if (!first || !first.amountMatches || first.elsewhere) return null;
  if (second && compareRankOnly(first, second) === 0) return null;
  return idOf(first);
}

function compareRankOnly(a: Ranked, b: Ranked) {
  const ka = rankKey(a);
  const kb = rankKey(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i]! - kb[i]!;
  return 0;
}

export async function buildMatchCandidates(
  ex: Executor,
  ds: CoreData,
  query: MatchQuery,
  today: LocalDate,
): Promise<MatchCandidatesVM> {
  const statements = await ex.select().from(p.cardStatements);
  const cardOfPlan = new Map(
    statements.filter((x) => x.plannedItemId).map((x) => [x.plannedItemId!, x.cardAccountId]),
  );
  const matchedTx = new Map(
    ds.plannedRows
      .filter((x) => x.matchedTransactionId)
      .map((x) => [x.matchedTransactionId!, x.id]),
  );
  const q = query.q?.trim().toLowerCase();

  if (query.plannedItemId) {
    const plan = ds.plannedRows.find((x) => x.id === query.plannedItemId);
    if (!plan) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản kế hoạch");
    const date = plan.date as LocalDate;
    const range = {
      start: addDays(date, -query.searchDays),
      endExclusive: addDays(date, query.searchDays + 1),
    };
    const cardId = cardOfPlan.get(plan.id) ?? null;
    // BE-3: chỉ nạp giao dịch còn hiệu lực trong cửa sổ tìm kiếm (một câu JOIN dòng tách).
    const entries = groupJoined(
      await ex
        .select({ t: s.transactions, sp: s.transactionSplits })
        .from(s.transactions)
        .leftJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, s.transactions.id))
        .where(
          and(
            isNull(s.transactions.deletedAt),
            gte(s.transactions.date, range.start),
            lt(s.transactions.date, range.endExclusive),
          ),
        ),
    );
    const entryById = new Map(entries.map((e) => [e.row.id, e]));
    const ranked: Ranked[] = entries
      .map((e) => e.row)
      .filter((t) => compatible(plan, t, cardId))
      .filter((t) => !q || text(t).includes(q))
      .map((t) => ({
        plan,
        tx: t,
        dayDiff: diffDays(date, t.date as LocalDate),
        amountMatches: Math.abs(effectOn(t, plan.accountId)) === plan.amount,
        elsewhere: (matchedTx.get(t.id) ?? plan.id) !== plan.id,
      }))
      .sort(compareRanked);
    const fees = await loadFeesOf(
      ex,
      ranked.filter((r) => r.tx.type === "transfer").map((r) => r.tx.id),
    );
    const candidates: MatchCandidateVM[] = ranked.map((r) => ({
      transaction: transactionRowVM(
        ds,
        entryById.get(r.tx.id)!,
        fees.get(r.tx.id) ?? null,
        plan.accountId,
      ),
      plannedItem: null,
      dayDiff: r.dayDiff,
      amountMatches: r.amountMatches,
      reasons: reasonsOf(r),
      alreadyMatchedElsewhere: r.elsewhere,
    }));
    return {
      source: { plannedItem: plannedRef(ds, plan, today), transaction: null },
      candidates,
      autoSelectedId: plan.status === "planned" ? autoSelect(ranked, (r) => r.tx.id) : null,
      searchRange: range,
    };
  }

  const [[txEntry], txFees] = await Promise.all([
    loadTransactionsByIds(ex, query.transactionId ? [query.transactionId] : []),
    loadFeesOf(ex, query.transactionId ? [query.transactionId] : []),
  ]);
  if (!txEntry || txEntry.row.deletedAt !== null)
    throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  const tx = txEntry.row;
  const date = tx.date as LocalDate;
  const range = {
    start: addDays(date, -query.searchDays),
    endExclusive: addDays(date, query.searchDays + 1),
  };
  const ranked: Ranked[] = ds.plannedRows
    .filter((plan) => plan.status === "planned" || plan.matchedTransactionId === tx.id)
    .filter((plan) => plan.date >= range.start && plan.date < range.endExclusive)
    .filter((plan) => compatible(plan, tx, cardOfPlan.get(plan.id) ?? null))
    .filter((plan) => !q || plan.label.toLowerCase().includes(q))
    .map((plan) => ({
      plan,
      tx,
      dayDiff: diffDays(plan.date as LocalDate, date),
      amountMatches: Math.abs(effectOn(tx, plan.accountId)) === plan.amount,
      elsewhere: (matchedTx.get(tx.id) ?? plan.id) !== plan.id,
    }))
    .sort(compareRanked);
  return {
    source: {
      plannedItem: null,
      transaction: transactionRowVM(ds, txEntry, txFees.get(tx.id) ?? null),
    },
    candidates: ranked.map((r) => ({
      transaction: null,
      plannedItem: plannedRef(ds, r.plan, today),
      dayDiff: r.dayDiff,
      amountMatches: r.amountMatches,
      reasons: reasonsOf(r),
      alreadyMatchedElsewhere: r.elsewhere,
    })),
    autoSelectedId: matchedTx.has(tx.id) ? null : autoSelect(ranked, (r) => r.plan.id),
    searchRange: range,
  };
}

/** Khoản kế hoạch là nghĩa vụ của kỳ sao kê nào (để UI mở đúng kỳ). */
export async function statementOfPlan(ex: Executor, plannedItemId: string) {
  return ex
    .select()
    .from(p.cardStatements)
    .where(eq(p.cardStatements.plannedItemId, plannedItemId))
    .get();
}

// ---------------------------------------------------------------------------
// D20: khớp có kiểm tra và phần còn lại
// ---------------------------------------------------------------------------

/** Khóa idempotency của khoản còn lại sinh từ kế hoạch gốc (liên kết ngược tới gốc). */
export const remainderKeyOf = (plannedItemId: string) => `remainder:${plannedItemId}`;

export interface MatchOptions {
  remainder?: "keep" | "close" | undefined;
  remainderDate?: LocalDate | undefined;
}

/**
 * Kiểm cùng hướng/tài khoản (trả thẻ: đúng thẻ nhận), số tiền thực tế so với dự kiến (D20) rồi khớp.
 * Thiếu tiền: bắt buộc `remainder`; `keep` tạo khoản còn lại trong cùng transaction, idempotent theo
 * `remainder:<id gốc>`. Gửi lại khi đã khớp cùng giao dịch → trả nguyên trạng.
 */
export async function matchWithRemainder(
  ex: Executor,
  plannedItemId: string,
  transactionId: string,
  opts: MatchOptions,
  match: (ex: Executor, id: string, txId: string) => Promise<s.PlannedItemRow>,
): Promise<{ remainderId: string | null }> {
  const plan = await ex.select().from(s.plannedItems).where(eq(s.plannedItems.id, plannedItemId)).get();
  if (!plan) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản kế hoạch");
  const existingRemainder = async () =>
    (
      await ex
        .select({ id: s.plannedItems.id })
        .from(s.plannedItems)
        .where(eq(s.plannedItems.idempotencyKey, remainderKeyOf(plan.id)))
        .get()
    )?.id ?? null;
  if (plan.status === "matched" && plan.matchedTransactionId === transactionId)
    return { remainderId: await existingRemainder() };
  const tx = await ex
    .select()
    .from(s.transactions)
    .where(and(eq(s.transactions.id, transactionId), isNull(s.transactions.deletedAt)))
    .get();
  if (!tx) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  const statement = await statementOfPlan(ex, plan.id);
  if (!compatible(plan, tx, statement?.cardAccountId ?? null)) {
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      transactionId: [
        statement
          ? "Chọn giao dịch chuyển từ tài khoản trả sang đúng thẻ của kỳ sao kê."
          : "Giao dịch không cùng hướng hoặc tài khoản với khoản kế hoạch.",
      ],
    });
  }
  const actual = Math.abs(effectOn(tx, plan.accountId));
  const shortfall = plan.amount - actual;
  if (shortfall > 0 && !opts.remainder) {
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      remainder: [
        `Giao dịch ít hơn kế hoạch ${formatYen(shortfall)}. Chọn giữ phần còn lại hoặc đóng kế hoạch.`,
      ],
    });
  }
  await match(ex, plan.id, tx.id);
  if (shortfall <= 0 || opts.remainder !== "keep") return { remainderId: null };
  const [created] = await ex
    .insert(s.plannedItems)
    .values({
      date: opts.remainderDate ?? plan.date,
      direction: plan.direction,
      amount: shortfall,
      accountId: plan.accountId,
      categoryId: plan.categoryId,
      label: `${plan.label} · còn lại`,
      note: `Phần còn lại của kế hoạch ${plan.label}`,
      confirmed: plan.confirmed,
      idempotencyKey: remainderKeyOf(plan.id),
    })
    .onConflictDoNothing({ target: s.plannedItems.idempotencyKey })
    .returning();
  return { remainderId: created?.id ?? (await existingRemainder()) };
}

/** Bỏ khớp kế hoạch gốc: hủy khoản còn lại chưa khớp (tránh tính hai lần khi gốc trở lại dự báo). */
export async function cancelRemainderOf(ex: Executor, plannedItemId: string): Promise<void> {
  await ex
    .update(s.plannedItems)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(s.plannedItems.idempotencyKey, remainderKeyOf(plannedItemId)),
        eq(s.plannedItems.status, "planned"),
      ),
    );
}
