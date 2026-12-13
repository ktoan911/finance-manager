/**
 * View-model Đợt 3 dựng từ fixture HƯ CẤU (`buildFixture`) cho các query/action STUB của frontend.
 *
 * ⚠️ Không phải engine báo cáo/đối soát thật. Phép tính đủ để giao diện có số liệu khớp dữ liệu seed
 * (drill-down mở đúng giao dịch) và để e2e chạy được trước khi backend Đợt 3 xong. Backend thay bằng
 * repo DB thật, giữ nguyên kiểu trả về trong `src/contracts/wave3/**`.
 */
import {
  resolveTimeFilter,
  shiftTimeFilter,
  toDateRangeVM,
  type AccountRef,
  type CategoryRef,
  type TimeFilter,
} from "@/contracts";
import type {
  AlertThresholdVM,
  AlertVM,
  CategoryRuleVM,
  ComparisonReportVM,
  CostShareVM,
  ImportProfileVM,
  PeopleBalancesVM,
  ReconcileDayVM,
  ReconciliationRecordVM,
  ReconciliationVM,
  RefundStatusVM,
  ReportQueryData,
  ReportRowVM,
  RuleTestResultVM,
} from "@/contracts/wave3";
import {
  addDays,
  diffDays,
  eachDayOfRange,
  rangeContains,
  type DateRange,
  type LocalDate,
  type PeriodKind,
} from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import {
  averageOfCompletedPeriods,
  buildSpendEntries,
  listPreviousPeriods,
  normalizeMerchant,
  sameDayComparison,
  summarizeSpending,
  type SpendEntry,
  type SpendingGroupKey,
} from "@/domain/reports";
import type { z } from "zod";
import { reconciliationQuerySchema } from "@/contracts/wave3";
import { buildFixture, FX, type Fixture } from "./build-fixture";

type ReconciliationQueryData = z.output<typeof reconciliationQuerySchema>;

export interface Wave3FixtureContext {
  today: LocalDate;
  payDay: number;
  budgetMode: "pay_period" | "calendar_month";
}

const refYear = (today: LocalDate) => Number(today.slice(0, 4));

function accountRef(fx: Fixture, id: string): AccountRef {
  const a = fx.accounts.find((x) => x.id === id);
  if (!a) return { id, name: "Tài khoản", type: "bank", archived: false };
  return { id: a.id, name: a.name, type: a.type, archived: a.archivedAt !== null };
}

function categoryRef(fx: Fixture, id: string): CategoryRef {
  const c = fx.categories.find((x) => x.id === id);
  if (!c) return { id, name: "Danh mục", kind: "expense", spendingGroup: null, archived: false };
  return {
    id: c.id,
    name: c.name,
    kind: c.kind,
    spendingGroup: c.spendingGroup,
    archived: c.archivedAt !== null,
  };
}

/** Băm FNV-1a → 64 ký tự hex (chỉ để có chuỗi đúng định dạng, không phải sha256). */
export function fakeHex64(seed: string): string {
  let out = "";
  let h = 0x811c9dc5;
  for (let round = 0; out.length < 64; round++) {
    for (const ch of `${seed}:${round}`) {
      h ^= ch.charCodeAt(0);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    out += h.toString(16).padStart(8, "0");
  }
  return out.slice(0, 64);
}

// ---------------------------------------------------------------------------
// Báo cáo so sánh
// ---------------------------------------------------------------------------

const GROUP_LABELS: Record<SpendingGroupKey | "card_payment", string> = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  one_off: "Một lần",
  unassigned: "Chưa phân nhóm",
  card_payment: "Trả thẻ",
};

const toContractGroup = (g: string) => (g === "unassigned" ? "ungrouped" : g);
const toDomainGroup = (g: string) => (g === "ungrouped" ? "unassigned" : g);

function liquidIds(fx: Fixture): Set<string> {
  return new Set(fx.accounts.filter((a) => a.includeInCashflow).map((a) => a.id));
}

/** "Phần tôi thực sự chịu": chi − hoàn theo dòng tách (fixture chưa có chia tiền ở DB). */
function myCostEntries(fx: Fixture): SpendEntry[] {
  return buildSpendEntries(
    fx.transactions.map((t) => ({
      id: t.id,
      type: t.type,
      date: t.date,
      accountId: t.accountId,
      merchant: t.merchant,
      deleted: t.deletedAt !== null,
      splits: fx.transactionSplits
        .filter((s) => s.transactionId === t.id)
        .map((s) => ({ categoryId: s.categoryId, amount: s.amount })),
    })),
    fx.categories.map((c) => ({ id: c.id, name: c.name, group: c.spendingGroup })),
  );
}

/**
 * "Biến động trong ví": dòng tiền thật trên tài khoản thanh khoản (D7). Trả hai danh sách:
 * `net` (vào +, ra −) để tính tổng/so sánh; `out` (ra, dương) để phân tích theo hàng/nhóm.
 */
function walletEntries(fx: Fixture, accountFilter?: readonly string[]) {
  const liquid = liquidIds(fx);
  const scope = accountFilter?.length ? new Set(accountFilter) : liquid;
  const catGroup = new Map(fx.categories.map((c) => [c.id, c.spendingGroup]));
  const net: SpendEntry[] = [];
  const out: SpendEntry[] = [];
  const inflow: SpendEntry[] = [];
  for (const t of fx.transactions) {
    if (t.deletedAt !== null) continue;
    const base = {
      transactionId: t.id,
      splitIndex: 0,
      date: t.date,
      accountId: t.accountId,
      merchant: normalizeMerchant(t.merchant),
      originalTransactionId: null,
    };
    if (t.type === "transfer") {
      const fromIn = scope.has(t.accountId);
      const toIn = t.toAccountId !== null && scope.has(t.toAccountId);
      if (fromIn === toIn) continue; // nội bộ phạm vi: ròng 0
      const isCardPayment = t.toAccountId === FX.accounts.card;
      const e: SpendEntry = {
        ...base,
        type: "expense",
        categoryId: isCardPayment ? "card_payment" : "transfer",
        group: "unassigned",
        merchant: isCardPayment ? "Trả thẻ" : null,
        amount: yen(t.amount),
      };
      if (fromIn) {
        net.push({ ...e, amount: yen(-t.amount) });
        if (isCardPayment) out.push(e);
      } else {
        net.push({ ...e, amount: yen(t.amount) });
        inflow.push(e);
      }
      continue;
    }
    if (!scope.has(t.accountId)) continue;
    const splits = fx.transactionSplits.filter((s) => s.transactionId === t.id);
    splits.forEach((s, i) => {
      const e: SpendEntry = {
        ...base,
        splitIndex: i,
        type: t.type === "refund" ? "refund" : "expense",
        categoryId: s.categoryId,
        group: catGroup.get(s.categoryId) ?? "unassigned",
        amount: yen(s.amount),
      };
      if (t.type === "expense") {
        net.push({ ...e, amount: yen(-s.amount) });
        out.push(e);
      } else if (t.type === "income" || t.type === "refund") {
        net.push(e);
        inflow.push(e);
      }
    });
  }
  return { net, out, inflow };
}

function sumIn(entries: readonly SpendEntry[], range: DateRange): Yen {
  return summarizeSpending(entries, range).total;
}

/** Ngày có dữ liệu sớm nhất của fixture (ngày mở số dư). */
const dataStartOf = (fx: Fixture): LocalDate => fx.periods.previous.start;

export function buildComparisonReportVM(
  query: ReportQueryData,
  ctx: Wave3FixtureContext,
): ComparisonReportVM {
  const fx = buildFixture(ctx.today);
  const today = ctx.today;
  const ref = refYear(today);
  const periodCtx = { payDay: ctx.payDay };
  const time: TimeFilter =
    query.time ??
    ({ kind: ctx.budgetMode === "calendar_month" ? "month" : "payPeriod", anchor: today } as const);
  const range = resolveTimeFilter(time, periodCtx);
  const prevRange = resolveTimeFilter(shiftTimeFilter(time, -1, periodCtx), periodCtx);
  const days = sameDayComparison(range, prevRange, today);

  const filterEntries = (entries: SpendEntry[]) =>
    entries.filter(
      (e) =>
        (!query.accountIds?.length || query.accountIds.includes(e.accountId)) &&
        (!query.categoryIds?.length || query.categoryIds.includes(e.categoryId)) &&
        (!query.merchant ||
          (e.merchant ?? "").toLowerCase().includes(query.merchant.toLowerCase())) &&
        (!query.groups?.length || query.groups.map(toDomainGroup).includes(e.group)),
    );

  const wallet = query.measure === "wallet" ? walletEntries(fx, query.accountIds) : null;
  const totalEntries = filterEntries(wallet ? wallet.net : myCostEntries(fx));
  const rowEntries = filterEntries(wallet ? wallet.out : myCostEntries(fx));

  // Trung bình các kỳ đã hoàn tất (chỉ với đơn vị kỳ, không áp cho khoảng tùy chọn).
  const kind: PeriodKind | null = time.kind === "custom" ? null : time.kind;
  const dataStart = dataStartOf(fx);
  const averageFor = (entries: SpendEntry[]) =>
    kind
      ? averageOfCompletedPeriods({
          entries,
          candidates: listPreviousPeriods(kind, range, periodCtx, 24),
          asOf: addDays(today, 1),
          count: query.averageCount,
          dataStart,
        })
      : null;
  const avg = averageFor(totalEntries);
  const currentTotal = days.notStarted ? yen(0) : sumIn(totalEntries, days.currentRange);

  // Hàng (danh mục / cửa hàng / nhóm).
  const keyOf = (e: SpendEntry) =>
    query.breakdown === "merchant"
      ? (e.merchant ?? "")
      : query.breakdown === "group"
        ? e.categoryId === "card_payment"
          ? "card_payment"
          : toContractGroup(e.group)
        : e.categoryId;
  const labelOf = (key: string) => {
    if (query.breakdown === "merchant") return key === "" ? "Chưa ghi cửa hàng" : key;
    if (query.breakdown === "group")
      return GROUP_LABELS[toDomainGroup(key) as SpendingGroupKey] ?? key;
    if (key === "card_payment") return "Trả thẻ";
    return categoryRef(fx, key).name;
  };
  const inCurrent = days.notStarted
    ? []
    : rowEntries.filter((e) => rangeContains(days.currentRange, e.date));
  const keys = [...new Set(inCurrent.map(keyOf))];
  const rows: ReportRowVM[] = keys.map((key) => {
    const mine = inCurrent.filter((e) => keyOf(e) === key);
    const count = new Set(mine.filter((e) => e.type === "expense").map((e) => e.transactionId))
      .size;
    const total = yen(mine.reduce((s, e) => s + e.amount, 0));
    const all = rowEntries.filter((e) => keyOf(e) === key);
    const rowAvg = averageFor(all);
    return {
      key,
      label: labelOf(key),
      count,
      total,
      averagePerPurchase: count === 0 ? null : yen(Math.round(total / count)),
      comparison: {
        previousSamePoint: sumIn(all, days.comparisonRange),
        average: rowAvg?.average ?? null,
      },
    };
  });
  const dir = query.sort.dir === "asc" ? 1 : -1;
  rows.sort((a, b) => {
    const by = query.sort.by;
    if (by === "name") return a.label.localeCompare(b.label, "vi") * dir;
    const va = by === "count" ? a.count : by === "average" ? (a.averagePerPurchase ?? -1) : a.total;
    const vb = by === "count" ? b.count : by === "average" ? (b.averagePerPurchase ?? -1) : b.total;
    return (va - vb) * dir || a.label.localeCompare(b.label, "vi");
  });

  // Nhóm khoản chi (luôn đủ nhóm, có "Chưa phân nhóm" để tổng không hụt).
  const groupTotals = new Map<string, number>();
  for (const g of ["fixed", "essential", "flexible", "one_off", "ungrouped"]) groupTotals.set(g, 0);
  if (wallet) groupTotals.set("card_payment", 0);
  for (const e of inCurrent) {
    const g = e.categoryId === "card_payment" ? "card_payment" : toContractGroup(e.group);
    groupTotals.set(g, (groupTotals.get(g) ?? 0) + e.amount);
  }

  // Chuỗi kỳ cho biểu đồ: 5 kỳ trước + kỳ này (khoảng tùy chọn: dịch theo độ dài).
  const series: ComparisonReportVM["series"] = [];
  let f: TimeFilter = time;
  for (let i = 0; i < 6; i++) {
    const r = resolveTimeFilter(f, periodCtx);
    const partial = i === 0 && r.endExclusive > addDays(today, 1);
    const used = partial ? { start: r.start, endExclusive: addDays(today, 1) } : r;
    series.unshift({
      range: toDateRangeVM(r, ref),
      total: r.start > today ? yen(0) : sumIn(totalEntries, used),
      isPartial: partial,
    });
    f = shiftTimeFilter(f, -1, periodCtx);
  }

  const walletBlock = wallet
    ? (() => {
        const cur = days.currentRange;
        const inflowSum = filterEntries(wallet.inflow)
          .filter((e) => rangeContains(cur, e.date))
          .reduce((s, e) => s + e.amount, 0);
        const outSum = filterEntries(wallet.out)
          .filter((e) => rangeContains(cur, e.date))
          .reduce((s, e) => s + e.amount, 0);
        return { inflow: yen(inflowSum), outflow: yen(outSum), net: yen(inflowSum - outSum) };
      })()
    : null;

  const reasonText = (reason: string) =>
    reason === "not_completed"
      ? "Kỳ chưa kết thúc"
      : reason === "partial_data"
        ? "Chưa đủ dữ liệu cả kỳ"
        : "Chưa có dữ liệu";

  return {
    query: { ...query, time },
    range: toDateRangeVM(range, ref),
    measure: query.measure,
    totals: {
      current: currentTotal,
      previousSamePoint: sumIn(totalEntries, days.comparisonRange),
      previousRange: toDateRangeVM(days.comparisonRange, ref),
      average: avg?.average ?? null,
      averagePeriods: (avg?.used ?? []).map((p) => toDateRangeVM(p.range, ref)),
      excludedPeriods: (avg?.excluded ?? [])
        .filter((x) => x.reason !== "not_completed")
        .map((x) => ({ range: toDateRangeVM(x.range, ref), reason: reasonText(x.reason) })),
      partialPeriod: days.currentIsPartial
        ? { daysElapsed: days.elapsedDays, daysTotal: diffDays(range.start, range.endExclusive) }
        : null,
    },
    wallet: walletBlock,
    byGroup: [...groupTotals.entries()].map(([group, total]) => ({
      group: group as ComparisonReportVM["byGroup"][number]["group"],
      total: yen(total),
    })),
    rows,
    purchaseCount: new Set(
      inCurrent.filter((e) => e.type === "expense").map((e) => e.transactionId),
    ).size,
    series,
    generatedFor: today,
  };
}

// ---------------------------------------------------------------------------
// Nhập CSV
// ---------------------------------------------------------------------------

export function buildImportProfiles(accountId: string, today: LocalDate): ImportProfileVM[] {
  if (accountId !== FX.accounts.bank) return [];
  return [
    {
      id: "prof_bank_default",
      accountId,
      name: "Sao kê Ngân hàng chính",
      mapping: {
        version: 1,
        hasHeader: true,
        dateOrder: "auto",
        dateColumn: 0,
        amount: { kind: "split", outColumn: 2, inColumn: 3 },
        descriptionColumn: 1,
        balanceColumn: 4,
      },
      updatedAt: Date.parse(`${addDays(today, -20)}T03:00:00Z`),
    },
  ];
}

// ---------------------------------------------------------------------------
// Đối soát
// ---------------------------------------------------------------------------

/** Tác động có dấu của giao dịch lên một tài khoản (quy ước sổ: thẻ âm = dư nợ). */
function signedOn(t: Fixture["transactions"][number], accountId: string): number {
  if (t.deletedAt !== null) return 0;
  if (t.type === "transfer") {
    if (t.accountId === accountId) return -t.amount;
    if (t.toAccountId === accountId) return t.amount;
    return 0;
  }
  if (t.accountId !== accountId) return 0;
  if (t.type === "expense") return -t.amount;
  if (t.type === "adjustment") return t.amount;
  return t.amount;
}

export function buildReconciliationVM(
  query: ReconciliationQueryData,
  ctx: Wave3FixtureContext,
): ReconciliationVM {
  const fx = buildFixture(ctx.today);
  const ref = refYear(ctx.today);
  const account = fx.accounts.find((a) => a.id === query.accountId);
  const opening = account?.openingBalance ?? 0;
  const openingDate = account?.openingDate ?? query.start;
  const balanceBefore = (date: LocalDate) =>
    (date > openingDate ? opening : 0) +
    fx.transactions
      .filter((t) => t.date >= openingDate && t.date < date)
      .reduce((s, t) => s + signedOn(t, query.accountId), 0);
  const range: DateRange = { start: query.start, endExclusive: query.endExclusive };
  const isDebt = query.statementBalanceIsDebt ?? false;
  const statement =
    query.statementBalance === undefined
      ? null
      : isDebt
        ? -Math.abs(query.statementBalance)
        : query.statementBalance;
  const lastDay = addDays(range.endExclusive, -1);

  let running = balanceBefore(range.start);
  const days: ReconcileDayVM[] = [];
  for (const date of eachDayOfRange(range)) {
    const todays = fx.transactions.filter((t) => t.date === date);
    const flows = todays.map((t) => signedOn(t, query.accountId)).filter((v) => v !== 0);
    const isLast = date === lastDay;
    if (flows.length === 0 && !isLast) continue;
    const inflow = flows.filter((v) => v > 0).reduce((s, v) => s + v, 0);
    const outflow = -flows.filter((v) => v < 0).reduce((s, v) => s + v, 0);
    const openingDay = running;
    running = openingDay + inflow - outflow;
    const statementClosing = isLast ? statement : null;
    const difference = statementClosing === null ? null : running - statementClosing;
    days.push({
      date,
      opening: yen(openingDay),
      inflow: yen(inflow),
      outflow: yen(outflow),
      closing: yen(running),
      statementClosing: statementClosing === null ? null : yen(statementClosing),
      statementCarriedForward: false,
      difference: difference === null ? null : yen(difference),
      status:
        difference === null ? "no_statement_balance" : difference === 0 ? "match" : "difference",
      lines:
        difference !== null && difference !== 0
          ? [
              {
                kind: difference > 0 ? "missing_in_book" : "only_in_book",
                date,
                statementLine: difference > 0 ? 12 : null,
                transactionId: null,
                bookAmount: null,
                statementAmount: yen(-difference),
                description: difference > 0 ? "Khoản trên sao kê chưa có trong sổ" : null,
              },
            ]
          : [],
    });
  }
  const bookBalance = yen(running);
  const difference = statement === null ? null : yen(bookBalance - statement);
  const prev = fx.periods.previous;
  const history: ReconciliationRecordVM[] =
    query.accountId === FX.accounts.bank
      ? [
          {
            id: "rec_bank_prev",
            range: toDateRangeVM(prev, ref),
            statementBalance: yen(balanceBefore(prev.endExclusive)),
            bookBalance: yen(balanceBefore(prev.endExclusive)),
            difference: yen(0),
            status: "reconciled",
            source: "manual",
            note: null,
            createdAt: Date.parse(`${prev.endExclusive}T03:00:00Z`),
            changedSince: false,
          },
        ]
      : [];
  return {
    account: accountRef(fx, query.accountId),
    range: toDateRangeVM(range, ref),
    statementSource: statement === null ? "none" : query.batchId ? "import" : "manual",
    statementBalance: statement === null ? null : yen(statement),
    bookBalance,
    difference,
    openingDifference:
      query.statementOpening === undefined
        ? null
        : yen(balanceBefore(range.start) - query.statementOpening),
    days,
    differenceDays: days.filter((d) => d.status === "difference").length,
    reconciled: difference === 0,
    bookFingerprint: fakeHex64(`${query.accountId}:${query.start}:${query.endExclusive}`),
    history,
  };
}

// ---------------------------------------------------------------------------
// Quy tắc gợi ý và cảnh báo
// ---------------------------------------------------------------------------

const ARCHIVED_COFFEE: CategoryRef = {
  id: "cat_coffee_archived",
  name: "Cà phê",
  kind: "expense",
  spendingGroup: "flexible",
  archived: true,
};

export function buildCategoryRules(today: LocalDate): CategoryRuleVM[] {
  const fx = buildFixture(today);
  return [
    {
      id: "rule_quan_com",
      name: "Quán cơm A",
      matchType: "contains",
      pattern: "Quán cơm A",
      category: categoryRef(fx, FX.categories.dining),
      accountId: null,
      priority: 1,
      enabled: true,
      invalidReason: null,
    },
    {
      id: "rule_quan",
      name: "Quán ăn",
      matchType: "contains",
      pattern: "Quán",
      category: categoryRef(fx, FX.categories.dining),
      accountId: null,
      priority: 2,
      enabled: true,
      invalidReason: null,
    },
    {
      id: "rule_sieu_thi",
      name: "Siêu thị",
      matchType: "contains",
      pattern: "Siêu thị",
      category: categoryRef(fx, FX.categories.groceries),
      accountId: null,
      priority: 3,
      enabled: true,
      invalidReason: null,
    },
    {
      id: "rule_pasmo",
      name: "Nạp PASMO",
      matchType: "exact",
      pattern: "PASMO チャージ",
      category: categoryRef(fx, FX.categories.train),
      accountId: null,
      priority: 4,
      enabled: false,
      invalidReason: null,
    },
    {
      id: "rule_cafe",
      name: "Cà phê sáng",
      matchType: "contains",
      pattern: "Cà phê",
      category: ARCHIVED_COFFEE,
      accountId: null,
      priority: 5,
      enabled: true,
      invalidReason: "category_archived",
    },
  ];
}

const normalizeName = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

/** Dòng thử quy tắc (bản stub: so khớp đơn giản, không chạy regex). */
export function testRules(name: string, rules: readonly CategoryRuleVM[]): RuleTestResultVM {
  const n = normalizeName(name);
  const matched: CategoryRuleVM[] = [];
  const ignored: RuleTestResultVM["ignored"] = [];
  for (const r of [...rules].sort((a, b) => a.priority - b.priority)) {
    const p = normalizeName(r.pattern);
    const hit =
      n.length > 0 &&
      (r.matchType === "exact"
        ? n === p
        : r.matchType === "startsWith"
          ? n.startsWith(p)
          : r.matchType === "contains"
            ? n.includes(p)
            : false);
    if (!hit) continue;
    if (!r.enabled) ignored.push({ rule: r, reason: "Quy tắc đang tắt" });
    else if (r.invalidReason === "category_archived")
      ignored.push({ rule: r, reason: "Danh mục của quy tắc đã lưu trữ" });
    else matched.push(r);
  }
  return { name, winner: matched[0] ?? null, matched, ignored };
}

export function buildAlerts(ctx: Wave3FixtureContext): {
  alerts: AlertVM[];
  thresholds: AlertThresholdVM[];
} {
  const fx = buildFixture(ctx.today);
  const cur = fx.periods.current;
  const period = {
    ...toDateRangeVM(cur, refYear(ctx.today)),
    periodId: `per_${cur.start}`,
    mode: ctx.budgetMode,
    isTransition: false,
    status: "open" as const,
  };
  const thresholds: AlertThresholdVM[] = [
    {
      id: "alert_dining_80",
      scope: "category",
      category: categoryRef(fx, FX.categories.dining),
      thresholdType: "percent",
      value: 80,
      enabled: true,
    },
    {
      id: "alert_shopping_10000",
      scope: "category",
      category: categoryRef(fx, FX.categories.shopping),
      thresholdType: "amount",
      value: 10_000,
      enabled: true,
    },
    {
      id: "alert_total_90",
      scope: "total",
      category: null,
      thresholdType: "percent",
      value: 90,
      enabled: true,
    },
    {
      id: "alert_fees_50",
      scope: "category",
      category: categoryRef(fx, FX.categories.fees),
      thresholdType: "percent",
      value: 50,
      enabled: false,
    },
  ];
  const at = Date.parse(`${addDays(ctx.today, -2)}T03:00:00Z`);
  const [dining, shopping, total, fees] = thresholds as [
    AlertThresholdVM,
    AlertThresholdVM,
    AlertThresholdVM,
    AlertThresholdVM,
  ];
  const alerts: AlertVM[] = [
    {
      threshold: dining,
      period,
      level: "exceeded",
      spent: yen(36_000),
      adjustedLimit: yen(36_000),
      usedPct: 100,
      firstReachedAt: at,
      unsupportedReason: null,
    },
    {
      threshold: shopping,
      period,
      level: "reached",
      spent: yen(10_400),
      adjustedLimit: yen(13_000),
      usedPct: 80,
      firstReachedAt: at,
      unsupportedReason: null,
    },
    {
      threshold: total,
      period,
      level: "below",
      spent: yen(142_300),
      adjustedLimit: yen(211_000),
      usedPct: 67,
      firstReachedAt: null,
      unsupportedReason: null,
    },
    {
      threshold: fees,
      period,
      level: "below",
      spent: yen(220),
      adjustedLimit: yen(0),
      usedPct: null,
      firstReachedAt: null,
      unsupportedReason: "limit_not_positive",
    },
  ];
  return { alerts, thresholds };
}

// ---------------------------------------------------------------------------
// Chi hộ, chia tiền, hoàn tiền
// ---------------------------------------------------------------------------

/** Giao dịch mẫu có chia tiền: khoản "Quán cơm A" đầu tiên của kỳ hiện tại. */
export function sharedTransactionId(today: LocalDate): string | null {
  const fx = buildFixture(today);
  const t = fx.transactions.find(
    (x) =>
      x.type === "expense" &&
      x.merchant === "Quán cơm A" &&
      rangeContains(fx.periods.current, x.date),
  );
  return t?.id ?? null;
}

export function buildCostShare(transactionId: string, today: LocalDate): CostShareVM | null {
  const fx = buildFixture(today);
  if (transactionId !== sharedTransactionId(today)) return null;
  const t = fx.transactions.find((x) => x.id === transactionId);
  const split = fx.transactionSplits.find((s) => s.transactionId === transactionId);
  if (!t || !split) return null;
  const total = t.amount;
  const myShare = Math.floor(total / 2);
  const others = total - myShare;
  const a = Math.round((others * 2) / 3);
  const b = others - a;
  const aReceived = Math.floor(a / 2);
  return {
    id: `share_${split.id}`,
    kind: "split",
    transactionId,
    splitId: split.id,
    date: t.date,
    category: categoryRef(fx, split.categoryId),
    total: yen(total),
    myShare: yen(myShare),
    myRefunded: yen(0),
    myNetCost: yen(myShare),
    participants: [
      {
        id: "part_a",
        person: { id: "person_a", name: "Bạn A", archived: false },
        amount: yen(a),
        received: yen(aReceived),
        outstanding: yen(a - aReceived),
      },
      {
        id: "part_b",
        person: { id: "person_b", name: "Bạn B", archived: false },
        amount: yen(b),
        received: yen(b),
        outstanding: yen(0),
      },
    ],
    note: "Ăn trưa cùng nhóm",
    updatedAt: Date.parse(`${t.date}T05:00:00Z`),
  };
}

export function buildPeopleBalances(today: LocalDate): PeopleBalancesVM {
  const share = buildCostShare(sharedTransactionId(today) ?? "", today);
  const people: PeopleBalancesVM["people"] = (share?.participants ?? []).map((p) => ({
    ...p.person,
    owed: p.amount,
    received: p.received,
    outstanding: p.outstanding,
  }));
  people.push({
    id: "person_c",
    name: "Chị C",
    archived: true,
    owed: yen(0),
    received: yen(0),
    outstanding: yen(0),
  });
  return {
    people,
    totalOutstanding: yen(people.reduce((s, p) => s + p.outstanding, 0)),
  };
}

export function buildRefundStatus(transactionId: string, today: LocalDate): RefundStatusVM {
  const fx = buildFixture(today);
  const t = fx.transactions.find((x) => x.id === transactionId);
  const splits = fx.transactionSplits.filter((s) => s.transactionId === transactionId);
  if (t?.type === "refund") {
    return { originalTransactionId: transactionId, lines: [], refunds: [], unlinked: true };
  }
  return {
    originalTransactionId: transactionId,
    lines: splits.map((s) => ({
      splitId: s.id,
      category: categoryRef(fx, s.categoryId),
      original: yen(s.amount),
      refunded: yen(0),
      refundable: yen(s.amount),
    })),
    refunds: [],
    unlinked: false,
  };
}

/** Số bản ghi hiện tại theo bảng (để xem trước khôi phục). */
export function currentBackupCounts(today: LocalDate): Record<string, number> {
  const fx = buildFixture(today);
  return {
    settings: 1,
    pay_schedule_history: fx.payScheduleHistory.length,
    accounts: fx.accounts.length,
    goals: fx.goals.length,
    categories: fx.categories.length,
    transactions: fx.transactions.length,
    transaction_splits: fx.transactionSplits.length,
    planned_items: fx.plannedItems.length,
    budget_periods: fx.budgetPeriods.length,
    budget_allocations: fx.budgetAllocations.length,
    budget_movements: fx.budgetMovements.length,
    period_snapshots: fx.periodSnapshots.length,
    period_review_flags: fx.periodReviewFlags.length,
  };
}
