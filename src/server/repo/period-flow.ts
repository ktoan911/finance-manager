/**
 * D66: số liệu màn Dòng tiền của kỳ đang dùng: tiền vào từ mọi nguồn, đã chi, còn lại và các khoản
 * định kỳ sắp tới. Phép tính vào/ra nằm ở `money-flow.ts` (dùng chung với trợ lý) để hai nơi ra
 * cùng một số; ở đây chỉ nạp dữ liệu và gom theo nguồn.
 */
import { eq } from "drizzle-orm";
import type {
  PeriodFlowSourceVM,
  PeriodFlowVM,
  TransactionRowVM,
  UpcomingRecurringVM,
} from "@/contracts";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import type { Executor } from "./executor";
import {
  MONEY_FLOW_KINDS,
  moneyFlow,
  moneyFlowOf,
  type MoneyFlowEntry,
  type MoneyFlowKind,
} from "./money-flow";
import { buildTransactionListVM, loadDataSet, rangeOf, resolvePeriod } from "./views";
import { rangeVM } from "./views/refs";

/** Đủ cho một kỳ; danh sách nạp một lượt để tổng không bao giờ thiếu trang. */
const ALL = 100_000;

/** Thu nhập gom theo danh mục ("Lương"); các loại khác theo tên loại. */
function sourceOf(t: TransactionRowVM, kind: MoneyFlowKind): string {
  if (kind !== MONEY_FLOW_KINDS.income) return kind;
  return t.primaryCategory?.name ?? "Thu nhiều danh mục";
}

type FlowRow = MoneyFlowEntry & { t: TransactionRowVM };

function groupBySource(rows: FlowRow[]): PeriodFlowSourceVM[] {
  const groups = new Map<string, PeriodFlowSourceVM>();
  for (const { t, side, kind, amount } of rows) {
    const source = sourceOf(t, kind);
    const g = groups.get(source) ?? { source, total: yen(0), items: [] };
    g.total = yen(g.total + amount);
    g.items.push({
      transactionId: t.id,
      date: t.date,
      amount: yen(amount),
      label: t.note ?? t.merchant ?? source,
      accountName: (t.type === "transfer" && side === "in" ? t.toAccount : t.account)?.name ?? "",
    });
    groups.set(source, g);
  }
  for (const g of groups.values())
    g.items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

export async function buildPeriodFlowVM(ex: Executor, today: LocalDate): Promise<PeriodFlowVM> {
  const [list, ds, generated] = await Promise.all([
    buildTransactionListVM(ex, today, { page: 1, pageSize: ALL }),
    loadDataSet(ex, today),
    ex
      .select({ key: p.recurringOccurrences.occurrenceKey, planned: s.plannedItems })
      .from(p.recurringOccurrences)
      .innerJoin(s.plannedItems, eq(p.recurringOccurrences.plannedItemId, s.plannedItems.id))
      .where(eq(s.plannedItems.status, "planned")),
  ]);
  // Chỉ tiền đã vào/ra thật: giao dịch ghi trước cho ngày sau hôm nay chưa tính.
  const items = list.items.filter((t) => t.date <= today);
  const flow = moneyFlow(items);
  const spent = flow.moneyOut.byKind.find((k) => k.kind === MONEY_FLOW_KINDS.spending)?.total ?? 0;
  const rows = items.flatMap((t) => {
    const f = moneyFlowOf(t);
    return f ? [{ t, ...f }] : [];
  });

  // Tính cả ngày đầu kỳ sau: đó là ngày lương, khoản thu người dùng chờ nhất.
  const period = rangeOf(resolvePeriod(ds, today));
  const until = period.endExclusive;
  const accountName = (id: string) => ds.accountById.get(id)?.name ?? "";
  const upcoming: UpcomingRecurringVM[] = [
    ...generated
      .filter(({ planned }) => planned.date <= until)
      .map(({ key, planned }) => ({
        occurrenceKey: key,
        date: planned.date as LocalDate,
        label: planned.label,
        direction: planned.direction,
        amount: yen(planned.amount),
        accountName: accountName(planned.accountId),
        overdue: planned.date < today,
      })),
    ...ds.virtualOccurrences
      .filter((v) => v.date <= until)
      .map((v) => ({
        occurrenceKey: v.occurrenceKey,
        date: v.date,
        label: v.ruleName,
        direction: v.direction,
        amount: v.amount as Yen,
        accountName: accountName(v.accountId),
        overdue: false,
      })),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.label.localeCompare(b.label)));
  const recurringIds = new Set([
    ...generated.map((g) => g.planned.id),
    ...ds.virtualOccurrences.map((v) => v.occurrenceKey),
  ]);

  return {
    today,
    period: rangeVM(ds, period, today),
    moneyIn: yen(flow.moneyIn.total),
    spent: yen(spent),
    otherOut: yen(flow.moneyOut.total - spent),
    remaining: yen(flow.moneyIn.total - flow.moneyOut.total),
    inSources: groupBySource(rows.filter((r) => r.side === "in")),
    otherOutSources: groupBySource(
      rows.filter((r) => r.side === "out" && r.kind !== MONEY_FLOW_KINDS.spending),
    ),
    upcoming,
    upcomingUntil: until,
    otherUpcomingCount: ds.plannedFlows.filter(
      (f) => f.status === "planned" && f.date <= until && !recurringIds.has(f.id),
    ).length,
  };
}
