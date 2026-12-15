/**
 * D36: số liệu tất định cho nhận xét định kỳ và lưu/đọc bản nhận xét. Không I/O ngoài DB.
 */
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type {
  InsightAnalysis,
  InsightKindKey,
  InsightReportVM,
  InsightStats,
} from "@/contracts/insights";
import { insightReports, type InsightReportRow } from "@/db/insights-schema";
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import {
  insightPeriod,
  insightTitle,
  previousInsightPeriod,
  type InsightPeriod,
} from "@/domain/insights/periods";
import { yen } from "@/domain/money";
import type { Executor } from "./executor";
import { buildSavingsPoolVM } from "./savings-pool";
import { readSettings } from "./settings";
import { computeBudget, loadDataSet, resolvePeriod } from "./views";

interface Totals {
  income: number;
  spent: number;
  count: number;
  spendDays: number;
}

async function totals(ex: Executor, p: InsightPeriod): Promise<Totals> {
  const [row] = await ex.all<{
    income: number | null;
    spent: number | null;
    n: number | null;
    days: number | null;
  }>(sql`
    SELECT
      SUM(CASE WHEN t.type = 'income' THEN t.amount ELSE 0 END) AS income,
      SUM(CASE WHEN t.type = 'expense' THEN t.amount
               WHEN t.type = 'refund' THEN -t.amount ELSE 0 END) AS spent,
      SUM(CASE WHEN t.type IN ('income', 'expense', 'refund') THEN 1 ELSE 0 END) AS n,
      COUNT(DISTINCT CASE WHEN t.type = 'expense' THEN t.date END) AS days
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    WHERE t.deleted_at IS NULL AND t.date >= ${p.start} AND t.date < ${p.endExclusive}
      AND a.type <> 'loan_payable'
  `);
  return {
    income: Number(row?.income ?? 0),
    spent: Number(row?.spent ?? 0),
    count: Number(row?.n ?? 0),
    spendDays: Number(row?.days ?? 0),
  };
}

async function byCategory(ex: Executor, p: InsightPeriod): Promise<Map<string, number>> {
  const rows = await ex.all<{ name: string; amount: number }>(sql`
    SELECT c.name AS name,
      SUM(CASE WHEN t.type = 'expense' THEN s.amount ELSE -s.amount END) AS amount
    FROM transaction_splits s
    JOIN transactions t ON t.id = s.transaction_id
    JOIN categories c ON c.id = s.category_id
    WHERE t.deleted_at IS NULL AND t.type IN ('expense', 'refund')
      AND t.date >= ${p.start} AND t.date < ${p.endExclusive}
    GROUP BY c.name
  `);
  return new Map(rows.map((r) => [r.name, Number(r.amount)]));
}

async function topExpenses(ex: Executor, p: InsightPeriod) {
  const rows = await ex.all<{
    date: string;
    merchant: string | null;
    note: string | null;
    category: string | null;
    amount: number;
  }>(sql`
    SELECT t.date AS date, t.merchant AS merchant, t.note AS note, t.amount AS amount,
      (SELECT c.name FROM transaction_splits s JOIN categories c ON c.id = s.category_id
        WHERE s.transaction_id = t.id ORDER BY s.amount DESC LIMIT 1) AS category
    FROM transactions t
    WHERE t.deleted_at IS NULL AND t.type = 'expense'
      AND t.date >= ${p.start} AND t.date < ${p.endExclusive}
    ORDER BY t.amount DESC LIMIT 5
  `);
  return rows.map((r) => ({
    date: r.date as LocalDate,
    label: (r.merchant || r.note || r.category || "Chi tiêu").slice(0, 60),
    category: r.category ?? "",
    amount: yen(Number(r.amount)),
  }));
}

async function upcoming(ex: Executor, today: LocalDate) {
  const rows = await ex.all<{ date: string; label: string; amount: number; direction: string }>(sql`
    SELECT date, label, amount, direction FROM planned_items
    WHERE status = 'planned' AND date > ${today} AND date < ${addDays(today, 8)}
    ORDER BY date LIMIT 8
  `);
  return rows.map((r) => ({
    date: r.date as LocalDate,
    label: r.label,
    amount: yen(Number(r.amount)),
    direction: r.direction === "in" ? ("in" as const) : ("out" as const),
  }));
}

/** Số liệu của kỳ `p` (tính tới hiện tại), so với kỳ trước, kèm ngân sách và tiết kiệm hôm nay. */
export async function buildInsightStats(
  ex: Executor,
  p: InsightPeriod,
  today: LocalDate,
): Promise<InsightStats> {
  const prev = previousInsightPeriod(p);
  const [cur, before, cats, prevCats, top, next, settings, pool] = await Promise.all([
    totals(ex, p),
    totals(ex, prev),
    byCategory(ex, p),
    byCategory(ex, prev),
    topExpenses(ex, p),
    upcoming(ex, today),
    readSettings(ex),
    buildSavingsPoolVM(ex, today),
  ]);

  const ds = await loadDataSet(ex, today, (c) => {
    const r = resolvePeriod(c, today);
    return { start: r.shape.start, endExclusive: r.shape.endExclusive };
  });
  const period = resolvePeriod(ds, today);
  let budget: InsightStats["budget"] = null;
  if (period.row) {
    const comp = computeBudget(ds, period);
    const lines = comp.lines.filter((l) => l.categoryId !== null);
    const name = (id: string | null) => (id ? (ds.categoryById.get(id)?.name ?? "") : "");
    budget = {
      periodStart: period.shape.start,
      periodEndExclusive: period.shape.endExclusive,
      limit: yen(lines.reduce((t, l) => t + l.adjustedLimit, 0)),
      spent: yen(lines.reduce((t, l) => t + l.spent, 0)),
      remaining: yen(lines.reduce((t, l) => t + l.remaining, 0)),
      daysLeft: Math.max(0, diffDays(today, period.shape.endExclusive)),
      overspent: lines
        .filter((l) => l.remaining < 0)
        .map((l) => ({ name: name(l.categoryId), over: yen(-l.remaining) })),
    };
  }

  const elapsedEnd = p.endExclusive <= addDays(today, 1) ? p.endExclusive : addDays(today, 1);
  const days = Math.max(1, diffDays(p.start, elapsedEnd));
  const totalSpent = Math.max(1, cur.spent);
  const categories = [...cats.entries()]
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([name, amount]) => ({
      name,
      amount: yen(amount),
      sharePct: Math.round((amount / totalSpent) * 1000) / 10,
      previous: yen(prevCats.get(name) ?? 0),
    }));

  return {
    kind: p.kind,
    title: insightTitle(p),
    start: p.start,
    endExclusive: p.endExclusive,
    asOf: today,
    currency: settings?.currency ?? "JPY",
    income: yen(cur.income),
    spent: yen(cur.spent),
    net: yen(cur.income - cur.spent),
    transactionCount: cur.count,
    spendDays: cur.spendDays,
    perDay: yen(Math.round(cur.spent / days)),
    previous: { title: insightTitle(prev), income: yen(before.income), spent: yen(before.spent) },
    categories,
    topExpenses: top,
    budget,
    savings: {
      freeSavings: pool.available,
      inBooks: pool.breakdown.openBooksValue,
      lentOut: pool.breakdown.lentOut,
    },
    upcoming: next,
  };
}

// ---------------------------------------------------------------------------
// Lưu / đọc
// ---------------------------------------------------------------------------

export async function findReport(
  ex: Executor,
  kind: InsightKindKey,
  start: LocalDate,
): Promise<InsightReportRow | undefined> {
  return ex
    .select()
    .from(insightReports)
    .where(and(eq(insightReports.kind, kind), eq(insightReports.periodStart, start)))
    .get();
}

export async function saveReport(
  ex: Executor,
  p: InsightPeriod,
  stats: InsightStats,
  analysis: InsightAnalysis,
  source: "ai" | "rules",
): Promise<InsightReportRow> {
  const [row] = await ex
    .insert(insightReports)
    .values({
      kind: p.kind,
      periodStart: p.start,
      periodEndExclusive: p.endExclusive,
      stats: JSON.stringify(stats),
      analysis: JSON.stringify(analysis),
      source,
    })
    .onConflictDoNothing()
    .returning();
  return row ?? (await findReport(ex, p.kind, p.start))!;
}

function parse<T>(json: string, fallback: T): T {
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export function reportVM(row: InsightReportRow): InsightReportVM {
  const p = insightPeriod(row.kind, row.periodStart);
  return {
    id: row.id,
    kind: row.kind,
    title: insightTitle(p),
    start: row.periodStart,
    endExclusive: row.periodEndExclusive,
    analysis: parse<InsightAnalysis>(row.analysis, {
      headline: "",
      observations: [],
      suggestions: [],
    }),
    stats: parse<InsightStats>(row.stats, {} as InsightStats),
    source: row.source,
    read: row.readAt !== null,
    createdAt: row.createdAt,
  };
}

export async function listReports(
  ex: Executor,
  kind?: InsightKindKey,
  limit = 30,
): Promise<InsightReportRow[]> {
  return ex
    .select()
    .from(insightReports)
    .where(kind ? eq(insightReports.kind, kind) : undefined)
    .orderBy(desc(insightReports.periodEndExclusive), desc(insightReports.createdAt))
    .limit(limit);
}

export async function unreadCount(ex: Executor): Promise<number> {
  const [row] = await ex.all<{ n: number }>(
    sql`SELECT count(*) AS n FROM insight_reports WHERE read_at IS NULL`,
  );
  return Number(row?.n ?? 0);
}

export async function markRead(ex: Executor, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  await ex
    .update(insightReports)
    .set({ readAt: Date.now() })
    .where(and(inArray(insightReports.id, [...ids]), isNull(insightReports.readAt)));
}

export async function deleteReport(ex: Executor, id: string): Promise<void> {
  await ex.delete(insightReports).where(eq(insightReports.id, id));
}

/**
 * Trong các kỳ cho trước, kỳ nào chưa có bản và có ít nhất một giao dịch (không tạo bù bản rỗng
 * cho các kỳ trước khi bắt đầu dùng app).
 */
export async function missingPeriods(
  ex: Executor,
  periods: readonly InsightPeriod[],
): Promise<InsightPeriod[]> {
  const checks = await Promise.all(
    periods.map(async (p) => {
      if (await findReport(ex, p.kind, p.start)) return false;
      return (await totals(ex, p)).count > 0;
    }),
  );
  return periods.filter((_, i) => checks[i]);
}
