/**
 * Báo cáo so sánh (Đợt 3 §1): dựng `ComparisonReportVM` từ dữ liệu đã nạp, bằng hàm thuần của `src/domain/reports`
 * và `src/domain/sharing`. Hai thước đo:
 * - `my_cost`: chi phí thuộc chủ sở hữu, theo **ngày mua gốc**; hoàn tiền đã liên kết trừ vào giao dịch gốc,
 *   phần chia/chi hộ thay bằng "phần tôi thực sự chịu" (D13.4). Hoàn chưa liên kết giữ ở ngày hoàn.
 * - `wallet`: tiền thật ra/vào tài khoản thanh khoản (D7) theo ngày giao dịch; chi bằng thẻ phản ánh khi trả thẻ;
 *   khoản nhận lại giảm tiền ra. Bất biến: `wallet − my_cost = Σ còn chờ nhận` trên mọi bộ chia nằm trọn trong khoảng.
 */
import type {
  ReportQueryData,
  ReportRowVM,
  ComparisonReportVM,
  ReportComparisonVM,
} from "@/contracts/wave3/reports";
import { REPORT_CARD_PAYMENT_KEY, REPORT_ROW_ID_LIMIT } from "@/contracts/wave3/reports";
import { SPENDING_GROUPS, type SpendingGroup } from "@/contracts/enums";
import { SPENDING_GROUP_LABELS } from "@/contracts/defaults";
import { normalizeTimeFilter, resolveTimeFilter, type TimeFilter } from "@/contracts/time-filter";
import { toDateRangeVM } from "@/contracts/time-filter";
import { isLiquid } from "@/domain/cashflow";
import {
  addDays,
  rangeContains,
  rangeLengthDays,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import { allocateByWeights, yen, type Yen } from "@/domain/money";
import {
  averageOfCompletedPeriods,
  breakdownBy,
  buildSpendEntries,
  comparePeriods,
  filterEntries,
  listPreviousPeriods,
  normalizeMerchant,
  roundDiv,
  summarizeSpending,
  type BreakdownRow,
  type ReportTransaction,
  type SpendEntry,
  type SpendingGroupKey,
} from "@/domain/reports";
import { balanceEffects } from "@/domain/transactions";
import { toCashflowAccount } from "./mappers";
import { computeAllShares, type SharingState } from "./sharing";
import { and, eq, gte, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import * as s from "@/db/schema";
import type { Executor } from "./executor";
import { groupJoined, loadTransactionsByIds } from "./transactions";
import { loadCore, resolvePeriod, resolvePreviousPeriod, type CoreData } from "./views/dataset";
import { defaultFilterFor } from "./views/filter";

/**
 * Dữ liệu cho báo cáo (BE-3): bảng nhỏ + CHỈ giao dịch trong khoảng báo cáo cần (kỳ đang xem và
 * `averageCount + 2` kỳ trước, đủ cho so sánh cùng mốc và trung bình), cộng các giao dịch được
 * liên kết hoàn tiền nằm ngoài khoảng. Ngày bắt đầu có dữ liệu tính bằng SQL.
 */
export interface ReportDataSet extends CoreData {
  transactionRows: s.TransactionRow[];
  splitsByTx: Map<string, s.TransactionSplitRow[]>;
  /** Ngày giao dịch sớm nhất trong phạm vi tài khoản của bộ lọc (null nếu chưa có). */
  scopeDataStart: LocalDate | null;
}
type DataSet = ReportDataSet;

/** Bộ lọc đã chuẩn hóa: "Kỳ lương" theo kỳ đã lưu/lịch hiệu lực (D4c), đơn vị mặc định theo kỳ hiện tại. */
function reportTime(core: CoreData, query: ReportQueryData, today: LocalDate): TimeFilter {
  const raw = query.time ?? defaultFilterFor(core, today);
  if (raw.kind === "payPeriod")
    return { kind: "payPeriod", anchor: resolvePeriod(core, raw.anchor).shape.start };
  return normalizeTimeFilter(raw, { payDay: core.settings.payDay });
}

export async function loadReportData(
  ex: Executor,
  today: LocalDate,
  query: ReportQueryData,
  sharing: SharingState,
): Promise<ReportDataSet> {
  const core = await loadCore(ex, today);
  const time = reportTime(core, query, today);
  const range = resolveRange(core, time);
  const previous = previousRanges(core, time, range, Math.min(60, query.averageCount + 2));
  const start = previous.reduce((m, r) => (r.start < m ? r.start : m), range.start);
  const t = s.transactions;
  const scope: SQL | undefined = query.accountIds?.length
    ? or(inArray(t.accountId, [...query.accountIds]), inArray(t.toAccountId, [...query.accountIds]))
    : undefined;
  const linkedIds = [
    ...new Set(
      sharing.refundLinks.flatMap((l) => [l.originalTransactionId, l.refundTransactionId]),
    ),
  ];
  const [joined, firstRow] = await Promise.all([
    ex
      .select({ t, sp: s.transactionSplits })
      .from(t)
      .leftJoin(s.transactionSplits, eq(s.transactionSplits.transactionId, t.id))
      .where(and(isNull(t.deletedAt), gte(t.date, start), lt(t.date, range.endExclusive))),
    ex
      .select({ date: sql<string | null>`min(${t.date})` })
      .from(t)
      .where(and(isNull(t.deletedAt), scope)),
  ]);
  const entries = groupJoined(joined);
  const have = new Set(entries.map((e) => e.row.id));
  const extra = await loadTransactionsByIds(
    ex,
    linkedIds.filter((id) => !have.has(id)),
  );
  const all = [...entries, ...extra];
  return {
    ...core,
    transactionRows: all.map((e) => e.row),
    splitsByTx: new Map(all.map((e) => [e.row.id, e.splits])),
    scopeDataStart: (firstRow[0]?.date ?? null) as LocalDate | null,
  };
}

const UNASSIGNED_KEY = "__none__";
const CARD_PAYMENT_KEY = REPORT_CARD_PAYMENT_KEY;
const CARD_PAYMENT_LABEL = "Trả thẻ tín dụng";

// ---------------------------------------------------------------------------
// Khoảng thời gian (D4c: kỳ lương dùng mốc đã lưu)
// ---------------------------------------------------------------------------

function resolveRange(ds: CoreData, time: TimeFilter): DateRange {
  const ctx = { payDay: ds.settings.payDay };
  if (time.kind === "custom") return { start: time.start, endExclusive: time.endExclusive };
  if (time.kind === "payPeriod") {
    const shape = resolvePeriod(ds, time.anchor).shape;
    return { start: shape.start, endExclusive: shape.endExclusive };
  }
  return resolveTimeFilter(normalizeTimeFilter(time, ctx), ctx);
}

/** Các kỳ trước `range`, mới nhất trước. Kỳ lương theo bản ghi đã lưu/lịch; tùy chọn dịch đúng độ dài. */
function previousRanges(
  ds: CoreData,
  time: TimeFilter,
  range: DateRange,
  max: number,
): DateRange[] {
  const ctx = { payDay: ds.settings.payDay };
  const out: DateRange[] = [];
  if (time.kind === "custom") {
    const length = rangeLengthDays(range);
    let current = range;
    for (let i = 0; i < max; i++) {
      current = { start: addDays(current.start, -length), endExclusive: current.start };
      out.push(current);
    }
    return out;
  }
  if (time.kind === "payPeriod") {
    let period = resolvePeriod(ds, range.start);
    for (let i = 0; i < max; i++) {
      period = resolvePreviousPeriod(ds, period);
      out.push({ start: period.shape.start, endExclusive: period.shape.endExclusive });
    }
    return out;
  }
  return listPreviousPeriods(time.kind, range, ctx, max);
}

// ---------------------------------------------------------------------------
// Dòng chi theo thước đo
// ---------------------------------------------------------------------------

interface LiveTx {
  row: DataSet["transactionRows"][number];
  splits: NonNullable<ReturnType<DataSet["splitsByTx"]["get"]>>;
}

function liveTransactions(ds: DataSet): LiveTx[] {
  return ds.transactionRows
    .filter((t) => t.deletedAt === null)
    .map((row) => ({ row, splits: ds.splitsByTx.get(row.id) ?? [] }));
}

function reportTransactions(live: readonly LiveTx[]): ReportTransaction[] {
  return live.map(({ row, splits }) => ({
    id: row.id,
    type: row.type,
    date: row.date as LocalDate,
    accountId: row.accountId,
    merchant: row.merchant,
    splits: splits.map((sp) => ({
      categoryId: sp.categoryId,
      amount: sp.amount,
      group: sp.spendingGroup,
    })),
  }));
}

export interface ReportEntries {
  entries: SpendEntry[];
  /** Trả thẻ tín dụng (chuyển từ tài khoản thanh khoản sang thẻ), chỉ với `wallet`. */
  cardPayments: { id: string; date: LocalDate; accountId: string; amount: number }[];
}

/** Σ chi − Σ hoàn theo ngày giao dịch, mọi tài khoản (cùng định nghĩa "Đã chi" ở Tổng quan, #31). */
export function grossSpendEntries(ds: DataSet): SpendEntry[] {
  const categories = ds.categories.map((c) => ({ id: c.id, name: c.name, group: c.spendingGroup }));
  return buildSpendEntries(reportTransactions(liveTransactions(ds)), categories);
}

/** "Phần tôi thực sự chịu" theo ngày mua gốc. */
export function buildMyCostEntries(ds: DataSet, sharing: SharingState): SpendEntry[] {
  const live = liveTransactions(ds);
  const liveById = new Map(live.map((l) => [l.row.id, l]));
  const categories = ds.categories.map((c) => ({ id: c.id, name: c.name, group: c.spendingGroup }));
  const base = buildSpendEntries(reportTransactions(live), categories);
  const shares = computeAllShares(sharing);
  const shareBySplit = new Map(shares.map((c) => [c.share.splitId, c]));

  // Hoàn đã liên kết với giao dịch gốc còn hiệu lực.
  const linksByOriginal = new Map<string, typeof sharing.refundLinks>();
  const linkedByRefund = new Map<string, number>();
  for (const link of sharing.refundLinks) {
    if (!liveById.has(link.refundTransactionId) || !liveById.has(link.originalTransactionId))
      continue;
    const list = linksByOriginal.get(link.originalTransactionId) ?? [];
    list.push(link);
    linksByOriginal.set(link.originalTransactionId, list);
    linkedByRefund.set(
      link.refundTransactionId,
      (linkedByRefund.get(link.refundTransactionId) ?? 0) + link.amount,
    );
  }

  const out: SpendEntry[] = [];
  for (const e of base) {
    const tx = liveById.get(e.transactionId)!;
    const split = tx.splits[e.splitIndex]!;
    if (e.type === "expense") {
      const shared = shareBySplit.get(split.id);
      if (shared) {
        out.push({ ...e, amount: shared.result.myShareNet });
        continue;
      }
      // Giảm bởi hoàn đã liên kết: trực tiếp vào dòng, hoặc chia theo tỷ lệ các dòng khi liên kết cả giao dịch.
      let reduction = 0;
      for (const link of linksByOriginal.get(tx.row.id) ?? []) {
        if (link.originalSplitId === split.id) reduction += link.amount;
        else if (link.originalSplitId === null) {
          const alloc = allocateByWeights(
            yen(link.amount),
            tx.splits.map((l) => l.amount),
          );
          reduction += alloc[e.splitIndex] ?? 0;
        }
      }
      out.push({ ...e, amount: yen(Math.max(0, e.amount - reduction)) });
      continue;
    }
    // Hoàn tiền: phần đã liên kết đã trừ vào giao dịch gốc; chỉ còn phần chưa liên kết, ở ngày hoàn.
    const unlinked = tx.row.amount - (linkedByRefund.get(tx.row.id) ?? 0);
    if (unlinked <= 0) continue;
    const alloc = allocateByWeights(
      yen(unlinked),
      tx.splits.map((l) => l.amount),
    );
    out.push({ ...e, amount: yen(-(alloc[e.splitIndex] ?? 0)), originalTransactionId: null });
  }
  return out.filter((e) => e.amount !== 0);
}

/** "Biến động trong ví": chi/hoàn trên tài khoản thanh khoản, khoản nhận lại, trả thẻ. */
export function buildWalletEntries(ds: DataSet, sharing: SharingState): ReportEntries {
  const live = liveTransactions(ds);
  const liquidIds = new Set(
    ds.accounts
      .map((a) => toCashflowAccount(a))
      .filter(isLiquid)
      .map((a) => a.id),
  );
  const categories = ds.categories.map((c) => ({ id: c.id, name: c.name, group: c.spendingGroup }));
  const entries = buildSpendEntries(reportTransactions(live), categories).filter((e) =>
    liquidIds.has(e.accountId),
  );

  // Khoản nhận lại: giảm tiền ra, ở ngày nhận, thuộc danh mục của dòng được chia.
  const liveById = new Map(live.map((l) => [l.row.id, l]));
  const shares = computeAllShares(sharing);
  const participantShare = new Map<string, (typeof shares)[number]>();
  for (const comp of shares) for (const p of comp.participants) participantShare.set(p.id, comp);
  const catGroup = new Map(ds.categories.map((c) => [c.id, c.spendingGroup]));
  for (const link of sharing.receipts) {
    const income = liveById.get(link.incomeTransactionId);
    const comp = participantShare.get(link.participantId);
    if (!income || !comp || !liquidIds.has(income.row.accountId)) continue;
    const original = liveById.get(comp.share.transactionId);
    entries.push({
      transactionId: income.row.id,
      splitIndex: 0,
      type: "refund",
      date: income.row.date as LocalDate,
      accountId: income.row.accountId,
      categoryId: comp.split.categoryId,
      group: (comp.split.spendingGroup ??
        catGroup.get(comp.split.categoryId) ??
        "unassigned") as SpendingGroupKey,
      merchant: normalizeMerchant(original?.row.merchant),
      amount: yen(-link.amount),
      originalTransactionId: comp.share.transactionId,
    });
  }

  const cardIds = new Set(ds.accounts.filter((a) => a.type === "credit_card").map((a) => a.id));
  const cardPayments = live
    .filter(
      (l) =>
        l.row.type === "transfer" &&
        l.row.toAccountId !== null &&
        cardIds.has(l.row.toAccountId) &&
        liquidIds.has(l.row.accountId),
    )
    .map((l) => ({
      id: l.row.id,
      date: l.row.date as LocalDate,
      accountId: l.row.accountId,
      amount: l.row.amount,
    }));
  return { entries, cardPayments };
}

/** Dòng tiền thực (vào/ra) của tài khoản thanh khoản trong khoảng, bỏ chuyển nội bộ giữa hai tài khoản thanh khoản. */
export function walletFlow(ds: DataSet, range: DateRange, accountIds?: readonly string[]) {
  const liquid = new Set(
    ds.accounts
      .map((a) => toCashflowAccount(a))
      .filter(isLiquid)
      .map((a) => a.id),
  );
  const scope = (id: string) => liquid.has(id) && (!accountIds || accountIds.includes(id));
  let inflow = 0;
  let outflow = 0;
  for (const t of ds.transactionRows) {
    if (t.deletedAt !== null || !rangeContains(range, t.date as LocalDate)) continue;
    const effects = balanceEffects({
      type: t.type,
      amount: yen(t.amount),
      accountId: t.accountId,
      toAccountId: t.toAccountId,
    }).filter((e) => scope(e.accountId));
    if (t.type === "transfer" && effects.length === 2) continue; // chuyển nội bộ
    for (const e of effects) {
      if (e.amount > 0) inflow += e.amount;
      else outflow += -e.amount;
    }
  }
  return { inflow: yen(inflow), outflow: yen(outflow), net: yen(inflow - outflow) };
}

// ---------------------------------------------------------------------------
// Dựng báo cáo
// ---------------------------------------------------------------------------

const REASON_TEXT = {
  not_completed: "Kỳ chưa kết thúc",
  no_data: "Chưa có dữ liệu trong kỳ này",
  partial_data: "Dữ liệu chỉ bắt đầu giữa kỳ",
} as const;

function groupLabel(key: string): string {
  if (key === "unassigned") return "Chưa phân nhóm";
  return SPENDING_GROUP_LABELS[key as SpendingGroup] ?? key;
}

export function buildComparisonReport(
  ds: DataSet,
  sharing: SharingState,
  query: ReportQueryData,
  today: LocalDate,
): ComparisonReportVM {
  const time = reportTime(ds, query, today);
  const range = resolveRange(ds, time);
  const rangeVM = (r: DateRange) => toDateRangeVM(r, Number(today.slice(0, 4)));

  const { entries: rawEntries, cardPayments: rawCard } =
    query.measure === "wallet"
      ? buildWalletEntries(ds, sharing)
      : { entries: buildMyCostEntries(ds, sharing), cardPayments: [] };

  const merchantFilter = query.merchant ? [normalizeMerchant(query.merchant)] : undefined;
  const spendFilter = {
    ...(query.accountIds ? { accountIds: query.accountIds } : {}),
    ...(query.categoryIds ? { categoryIds: query.categoryIds } : {}),
    ...(merchantFilter ? { merchants: merchantFilter } : {}),
    ...(query.groups
      ? {
          groups: query.groups.map((g): SpendingGroupKey => (g === "ungrouped" ? "unassigned" : g)),
        }
      : {}),
  };
  const entries = filterEntries(rawEntries, spendFilter);
  // Trả thẻ chỉ thuộc thước đo ví và chỉ khi không lọc theo danh mục/cửa hàng/nhóm.
  const includeCard =
    query.measure === "wallet" && !query.categoryIds && !query.merchant && !query.groups;
  const cardPayments = includeCard
    ? rawCard.filter((c) => !query.accountIds || query.accountIds.includes(c.accountId))
    : [];
  const cardInRange = (r: DateRange) =>
    cardPayments.filter((c) => rangeContains(r, c.date)).reduce((a, c) => a + c.amount, 0);

  const previousList = previousRanges(ds, time, range, 60);
  const previous = previousList[0]!;
  const cmp = comparePeriods(entries, range, previous, today);
  const cur = cmp.days.currentRange;
  const prevUsed = cmp.days.comparisonRange;

  // Ngày dữ liệu sớm nhất (theo phạm vi tài khoản, tính ở SQL), để loại kỳ thiếu dữ liệu khỏi trung bình.
  const dataStart = ds.scopeDataStart;
  const average = averageOfCompletedPeriods({
    entries,
    candidates: previousList,
    asOf: today,
    count: query.averageCount,
    dataStart,
  });
  // Trả thẻ cũng góp vào trung bình/so sánh của ví.
  const cardCur = cardInRange(cur);
  const cardPrev = cardInRange(prevUsed);
  const cardAvgSum = average.used.reduce((a, p) => a + cardInRange(p.range), 0);
  const n = average.sampleCount;
  const averageTotal: Yen | null = n === 0 ? null : yen(roundDiv(average.sum + cardAvgSum, n));

  const totalCurrent = yen(cmp.current + cardCur);
  const totals: ReportComparisonVM = {
    current: totalCurrent,
    previousSamePoint: yen(cmp.comparison + cardPrev),
    previousRange: rangeVM(prevUsed),
    average: averageTotal,
    averagePeriods: average.used.map((p) => rangeVM(p.range)),
    excludedPeriods: average.excluded
      .filter((x) => x.reason !== "not_completed")
      .map((x) => ({ range: rangeVM(x.range), reason: REASON_TEXT[x.reason] })),
    partialPeriod: cmp.days.currentIsPartial
      ? { daysElapsed: cmp.days.elapsedDays, daysTotal: rangeLengthDays(range) }
      : null,
    spendingGap: null,
  };
  // #31: "Phần tôi thực sự chịu" khác "Đã chi" (chi − hoàn theo ngày giao dịch) ở Tổng quan/Giao dịch.
  if (query.measure === "my_cost" && !cmp.days.notStarted) {
    const gross = summarizeSpending(filterEntries(grossSpendEntries(ds), spendFilter), cur).total;
    if (gross !== totalCurrent)
      totals.spendingGap = { spending: gross, difference: yen(gross - totalCurrent) };
  }

  // Nhóm chi tiêu
  const summary = summarizeSpending(entries, cur);
  const byGroup: ComparisonReportVM["byGroup"] = [
    ...SPENDING_GROUPS.map((g) => ({ group: g, total: summary.byGroup[g] })),
    { group: "ungrouped" as const, total: summary.byGroup.unassigned },
    ...(query.measure === "wallet"
      ? [{ group: "card_payment" as const, total: yen(cardCur) }]
      : []),
  ];

  // Hàng theo chiều phân tích
  const dim = query.breakdown;
  const current = breakdownBy(entries, dim, cur);
  const prevBreak = new Map(breakdownBy(entries, dim, prevUsed).rows.map((r) => [r.key, r.total]));
  const usedBreaks = average.used.map(
    (p) => new Map(breakdownBy(entries, dim, p.range).rows.map((r) => [r.key, r.total])),
  );
  const catName = new Map(ds.categories.map((c) => [c.id, c.name]));
  const labelOf = (row: BreakdownRow): string =>
    dim === "category"
      ? (catName.get(row.key ?? "") ?? "Danh mục đã xóa")
      : dim === "group"
        ? groupLabel(row.key ?? "unassigned")
        : (row.key ?? "Chưa ghi cửa hàng");
  const cap = (ids: string[]) => ids.slice(0, REPORT_ROW_ID_LIMIT);
  let rows: ReportRowVM[] = current.rows.map((row) => {
    const sum = usedBreaks.reduce((a, m) => a + (m.get(row.key) ?? 0), 0);
    return {
      key: row.key ?? UNASSIGNED_KEY,
      label: labelOf(row),
      count: row.purchaseCount,
      total: row.total,
      averagePerPurchase: row.average,
      comparison: {
        previousSamePoint: yen(prevBreak.get(row.key) ?? 0),
        average: n === 0 ? null : yen(roundDiv(sum, n)),
      },
      transactionIds: cap(row.transactionIds),
      refundTransactionIds: cap(row.refundTransactionIds),
      linkedOriginalIds: cap(row.linkedOriginalIds),
      idsTruncated:
        row.transactionIds.length > REPORT_ROW_ID_LIMIT ||
        row.refundTransactionIds.length > REPORT_ROW_ID_LIMIT ||
        row.linkedOriginalIds.length > REPORT_ROW_ID_LIMIT,
    };
  });
  if (cardCur !== 0 || cardPrev !== 0) {
    const used = average.used.reduce((a, p) => a + cardInRange(p.range), 0);
    rows.push({
      key: CARD_PAYMENT_KEY,
      label: CARD_PAYMENT_LABEL,
      count: cardPayments.filter((c) => rangeContains(cur, c.date)).length,
      total: yen(cardCur),
      averagePerPurchase: null,
      comparison: {
        previousSamePoint: yen(cardPrev),
        average: n === 0 ? null : yen(roundDiv(used, n)),
      },
      transactionIds: cap(cardPayments.filter((c) => rangeContains(cur, c.date)).map((c) => c.id)),
      refundTransactionIds: [],
      linkedOriginalIds: [],
      idsTruncated: false,
    });
  }
  const { by, dir } = query.sort;
  const sign = dir === "asc" ? 1 : -1;
  const value = (r: ReportRowVM): number | string | null =>
    by === "name"
      ? r.label
      : by === "count"
        ? r.count
        : by === "average"
          ? r.averagePerPurchase
          : r.total;
  rows = [...rows].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
    const c = typeof va === "string" ? va.localeCompare(vb as string, "vi") : va - (vb as number);
    return c !== 0 ? c * sign : a.key.localeCompare(b.key, "vi");
  });

  // Chuỗi kỳ (cũ → mới): tối đa 6 kỳ trước + kỳ này.
  const seriesPrev = previousList
    .slice(0, 6)
    .filter((r) => dataStart !== null && r.endExclusive > dataStart)
    .reverse()
    .map((r) => ({
      range: rangeVM(r),
      total: yen(summarizeSpending(entries, r).total + cardInRange(r)),
      isPartial: false,
    }));
  const series = [
    ...seriesPrev,
    { range: rangeVM(range), total: totalCurrent, isPartial: cmp.days.currentIsPartial },
  ];

  return {
    query: { ...query, time },
    range: rangeVM(range),
    measure: query.measure,
    totals,
    wallet: query.measure === "wallet" ? walletFlow(ds, cur, query.accountIds) : null,
    byGroup,
    rows,
    purchaseCount: summary.purchaseCount,
    series,
    generatedFor: today,
    dataStart,
  };
}
