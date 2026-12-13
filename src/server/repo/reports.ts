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
import { REPORT_ROW_ID_LIMIT } from "@/contracts/wave3/reports";
import { SPENDING_GROUPS, type SpendingGroup } from "@/contracts/enums";
import { SPENDING_GROUP_LABELS } from "@/contracts/defaults";
import {
  defaultTimeFilter,
  normalizeTimeFilter,
  resolveTimeFilter,
  type TimeFilter,
} from "@/contracts/time-filter";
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
import { resolvePeriod, resolvePreviousPeriod, type DataSet } from "./views/dataset";

const UNASSIGNED_KEY = "__none__";
const CARD_PAYMENT_KEY = "__card_payment__";
const CARD_PAYMENT_LABEL = "Trả thẻ tín dụng";

// ---------------------------------------------------------------------------
// Khoảng thời gian (D4c: kỳ lương dùng mốc đã lưu)
// ---------------------------------------------------------------------------

function resolveRange(ds: DataSet, time: TimeFilter): DateRange {
  const ctx = { payDay: ds.settings.payDay };
  if (time.kind === "custom") return { start: time.start, endExclusive: time.endExclusive };
  if (time.kind === "payPeriod") {
    const shape = resolvePeriod(ds, time.anchor).shape;
    return { start: shape.start, endExclusive: shape.endExclusive };
  }
  return resolveTimeFilter(normalizeTimeFilter(time, ctx), ctx);
}

/** Các kỳ trước `range`, mới nhất trước. Kỳ lương theo bản ghi đã lưu/lịch; tùy chọn dịch đúng độ dài. */
function previousRanges(ds: DataSet, time: TimeFilter, range: DateRange, max: number): DateRange[] {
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
  const time = normalizeTimeFilter(query.time ?? defaultTimeFilter(today, ds.settings.budgetMode), {
    payDay: ds.settings.payDay,
  });
  const range = resolveRange(ds, time);
  const rangeVM = (r: DateRange) => toDateRangeVM(r, Number(today.slice(0, 4)));

  const { entries: rawEntries, cardPayments: rawCard } =
    query.measure === "wallet"
      ? buildWalletEntries(ds, sharing)
      : { entries: buildMyCostEntries(ds, sharing), cardPayments: [] };

  const merchantFilter = query.merchant ? [normalizeMerchant(query.merchant)] : undefined;
  const entries = filterEntries(rawEntries, {
    ...(query.accountIds ? { accountIds: query.accountIds } : {}),
    ...(query.categoryIds ? { categoryIds: query.categoryIds } : {}),
    ...(merchantFilter ? { merchants: merchantFilter } : {}),
    ...(query.groups
      ? {
          groups: query.groups.map((g): SpendingGroupKey => (g === "ungrouped" ? "unassigned" : g)),
        }
      : {}),
  });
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

  // Ngày dữ liệu sớm nhất (theo phạm vi tài khoản), để loại kỳ thiếu dữ liệu khỏi trung bình.
  const scopeAccounts = query.accountIds ? new Set(query.accountIds) : null;
  let dataStart: LocalDate | null = null;
  for (const t of ds.transactionRows) {
    if (t.deletedAt !== null) continue;
    if (
      scopeAccounts &&
      !scopeAccounts.has(t.accountId) &&
      !(t.toAccountId && scopeAccounts.has(t.toAccountId))
    )
      continue;
    if (dataStart === null || t.date < dataStart) dataStart = t.date as LocalDate;
  }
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
  };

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
  };
}
