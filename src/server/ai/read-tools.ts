import "server-only";
import {
  getChallenges,
  getPayslips,
  getRemitAdvice,
  getRemittance,
  getReturnPlan,
  getSubscriptions,
  getVnPot,
} from "@/server/queries/tools";
import {
  timeFilterSchema,
  TRANSACTION_TYPES,
  type LocalDate,
  type TimeFilter,
  type TransactionListQueryInput,
  type TransactionRowVM,
} from "@/contracts";
import { ADVISOR_VARIANTS } from "@/contracts/advisor";
import { REPORT_BREAKDOWNS } from "@/contracts/wave3/reports";
import { addDays } from "@/domain/dates/local-date";
import { plannedRecipientFor } from "@/domain/remittance/dependents";
import { getAccounts } from "@/server/queries/accounts";
import { getAdvisorSettings, getPeriodPlan, listAdvisorActions } from "@/server/queries/advisor";
import { getAutomation } from "@/server/queries/automation";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getJarList } from "@/server/queries/jars";
import { getLoans } from "@/server/queries/loans";
import { getCashflow } from "@/server/queries/cashflow";
import { getGoalDetail, getGoalsList } from "@/server/queries/goals";
import { getOverview } from "@/server/queries/overview";
import { getPaydayStatus } from "@/server/queries/payday";
import { getRecurringList } from "@/server/queries/recurring";
import { getComparisonReport, getNetWorth } from "@/server/queries/reports";
import { getAlerts, getCategorySuggestion } from "@/server/queries/rules";
import { getSavingsPool } from "@/server/queries/savings-pool";
import { getSettings } from "@/server/queries/settings";
import { getPeopleBalances } from "@/server/queries/sharing";
import { getTransaction, listTransactions } from "@/server/queries/transactions";
import { moneyFlow } from "@/server/repo/money-flow";
import { ADVICE_MODES, runAdvice } from "./advice";
import { allowanceOfOverview } from "@/lib/ui/daily-allowance";
import { clean, rangeText, slim } from "./compact";
import { GUIDE_TOPIC_NAMES, readGuide } from "./guide";
import { findAccount, findCategory, findGoal, refAlias } from "./refs";
import { ToolArgumentError, type AssistantContext, type ReadTool } from "./tool-types";

/* ------------------------------------------------------------------ đối số */

const PERIOD_KIND: Record<string, Exclude<TimeFilter["kind"], "custom">> = {
  month: "month",
  week: "week",
  quarter: "quarter",
  year: "year",
  payperiod: "payPeriod",
};

/**
 * Bộ lọc thời gian AI đưa (quy ước trong lời dặn hệ thống): "month" | "week" | "quarter" | "year" |
 * "payPeriod" (kỳ chứa hôm nay), thêm "@YYYY-MM-DD" để chọn kỳ khác, "YYYY-MM" (một tháng), hoặc
 * "YYYY-MM-DD..YYYY-MM-DD" (gồm cả ngày cuối). Vẫn nhận dạng object `TimeFilter`. Sai thì bỏ
 * (query dùng kỳ mặc định).
 */
/** Lùi `months` tháng, giữ ngày (kẹp về ngày cuối tháng nếu tháng đích ngắn hơn). */
function monthsBefore(date: LocalDate, months: number): LocalDate {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) - months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(Math.min(d, last))}` as LocalDate;
}

/**
 * Bí danh tương đối model hay tự đặt (đo thật trên Workers AI: `period: "this_month"`):
 * this|current|last|previous + month|week|quarter|year|pay_period.
 */
function relativePeriod(v: string, today: LocalDate): TimeFilter | undefined {
  const m =
    /^(this|current|last|previous|prev)[\s_-]?(month|week|quarter|year|pay[\s_-]?period)$/i.exec(v);
  if (!m) return undefined;
  const unit = m[2]!.toLowerCase().replace(/[\s_-]/g, "");
  const kind = PERIOD_KIND[unit]!;
  const past = /^(last|previous|prev)$/i.test(m[1]!);
  if (!past) return { kind, anchor: today };
  const anchor =
    kind === "week"
      ? addDays(today, -7)
      : kind === "quarter"
        ? monthsBefore(today, 3)
        : kind === "year"
          ? monthsBefore(today, 12)
          : monthsBefore(today, 1);
  return { kind, anchor };
}

export function parsePeriod(value: unknown, today: LocalDate): TimeFilter | undefined {
  let candidate: unknown = value;
  if (typeof value === "string") {
    const v = value.trim();
    const relative = relativePeriod(v, today);
    if (relative) return relative;
    const custom = /^(\d{4}-\d{2}-\d{2})\s*\.\.\s*(\d{4}-\d{2}-\d{2})$/.exec(v);
    const named = /^([a-z]+)(?:@(\d{4}-\d{2}-\d{2}))?$/i.exec(v);
    const month = /^(\d{4}-\d{2})$/.exec(v);
    if (custom) {
      const [, start, last] = custom as unknown as [string, string, string];
      const parsedLast = timeFilterSchema.safeParse({ kind: "month", anchor: last });
      if (!parsedLast.success) return undefined;
      candidate = { kind: "custom", start, endExclusive: addDays(last as LocalDate, 1) };
    } else if (named && PERIOD_KIND[named[1]!.toLowerCase()]) {
      candidate = { kind: PERIOD_KIND[named[1]!.toLowerCase()], anchor: named[2] ?? today };
    } else if (month) {
      candidate = { kind: "month", anchor: `${month[1]}-01` };
    } else {
      return undefined;
    }
  }
  const parsed = timeFilterSchema.safeParse(candidate);
  return parsed.success ? (parsed.data as TimeFilter) : undefined;
}

/**
 * D63: kỳ không hiểu được thì báo lại cho model sửa. Trước đây bộ lọc bị bỏ âm thầm và công cụ trả
 * số của kỳ mặc định, model tưởng là kỳ mình hỏi.
 */
function periodArg(value: unknown, today: LocalDate): TimeFilter | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const time = parsePeriod(value, today);
  if (!time)
    throw new ToolArgumentError(
      "period không hợp lệ: dùng month, payPeriod, month@YYYY-MM-DD hoặc YYYY-MM-DD..YYYY-MM-DD",
    );
  return time;
}

function optionalString(value: unknown, max = 100): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim().slice(0, max) : undefined;
}

function int(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? Math.floor(n) : undefined;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/* --------------------------------------------------------------- giao dịch */

/** Giao dịch rút gọn cho AI: tên thay id tham chiếu; id giao dịch giữ để đề xuất sửa/xóa. */
export function compactTransaction(t: TransactionRowVM) {
  const category =
    t.splits.length === 1
      ? t.splits[0]!.category.name
      : t.splits.map((s) => `${s.category.name} ${s.amount}`).join("; ");
  return clean({
    id: t.id,
    date: t.date,
    type: t.type,
    amount: t.amount,
    account: t.toAccount ? `${t.account.name} → ${t.toAccount.name}` : t.account.name,
    category,
    merchant: t.merchant,
    note: t.note,
    fee: t.fee?.amount,
    closedPeriod: t.inClosedPeriod,
  });
}

/** Giao dịch có trong kết quả lọc nhiều trang (chế độ tổng hợp hoặc lọc số tiền). */
const SCAN_PAGE_SIZE = 200;
const SCAN_MAX_PAGES = 5;

async function scanTransactions(query: TransactionListQueryInput) {
  const first = await listTransactions({ ...query, page: 1, pageSize: SCAN_PAGE_SIZE });
  const items = [...first.items];
  const pages = Math.min(first.pagination.totalPages, SCAN_MAX_PAGES);
  for (let page = 2; page <= pages; page++) {
    items.push(...(await listTransactions({ ...query, page, pageSize: SCAN_PAGE_SIZE })).items);
  }
  return {
    range: rangeText(first.range),
    items,
    incomplete: first.pagination.totalPages > SCAN_MAX_PAGES,
  };
}

function addTo(map: Map<string, { total: number; count: number }>, key: string, amount: number) {
  const row = map.get(key) ?? { total: 0, count: 0 };
  row.total += amount;
  row.count += 1;
  map.set(key, row);
}

function sortedRows(map: Map<string, { total: number; count: number }>, label: string) {
  return [...map.entries()]
    .filter(([, v]) => v.total !== 0)
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 12)
    .map(([name, v]) => ({ [label]: name, total: v.total, count: v.count }));
}

/**
 * D64: tiền vào/ra tính đến hết hôm nay, như màn Dòng tiền; phần ghi trước cho ngày sau hôm nay
 * (không nằm trong tổng) nêu riêng.
 */
function flowToDate(items: TransactionRowVM[], today?: LocalDate) {
  const past = today ? items.filter((t) => t.date <= today) : items;
  const later = moneyFlow(today ? items.filter((t) => t.date > today) : []);
  return {
    ...moneyFlow(past),
    ...(later.moneyIn.total !== 0 || later.moneyOut.total !== 0
      ? { recordedAfterToday: { moneyIn: later.moneyIn.total, moneyOut: later.moneyOut.total } }
      : {}),
  };
}

/** Tổng hợp: chi = chi − hoàn tiền (D5), theo danh mục và tài khoản, kèm vài khoản chi lớn nhất. */
export function summarizeTransactions(items: TransactionRowVM[], today?: LocalDate) {
  const byCategory = new Map<string, { total: number; count: number }>();
  const byAccount = new Map<string, { total: number; count: number }>();
  const incomeByCategory = new Map<string, { total: number; count: number }>();
  let income = 0;
  let spending = 0;
  let transfers = 0;
  for (const t of items) {
    if (t.type === "income") {
      income += t.amount;
      for (const s of t.splits) addTo(incomeByCategory, s.category.name, s.amount);
    } else if (t.type === "transfer") transfers += 1;
    else if (t.type === "expense" || t.type === "refund") {
      const sign = t.type === "expense" ? 1 : -1;
      spending += sign * t.amount;
      addTo(byAccount, t.account.name, sign * t.amount);
      for (const s of t.splits) addTo(byCategory, s.category.name, sign * s.amount);
    }
  }
  const incomeItems = items
    .filter((t) => t.type === "income")
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 8)
    .map(compactTransaction);
  const top = items
    .filter((t) => t.type === "expense")
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5)
    .map(compactTransaction);
  const { others, ...flow } = flowToDate(items, today);
  return {
    count: items.length,
    // D64: đứng đầu để không bao giờ bị cắt khi kết quả dài.
    ...flow,
    otherMoves: others.slice(0, 8),
    otherMovesHidden: Math.max(0, others.length - 8) || undefined,
    income,
    // D63: nguồn của tổng thu, để model không tự đoán "thu nhập khác".
    incomeByCategory: sortedRows(incomeByCategory, "category"),
    incomeItems,
    spending,
    transfers,
    byCategory: sortedRows(byCategory, "category"),
    byAccount: sortedRows(byAccount, "account"),
    top,
  };
}

/** Mã tài khoản/danh mục lạ → báo model sửa, thay vì lọc ra 0 giao dịch. */
function refArg(found: { id: string } | undefined, value: unknown, field: string) {
  if (found) return found.id;
  if (optionalString(value) === undefined) return undefined;
  throw new ToolArgumentError(`Không có ${field}: ${String(value).slice(0, 40)}`);
}

const DEFAULT_LIST_LIMIT = 15;
const MAX_LIST_LIMIT = 20;

async function runListTransactions(args: Record<string, unknown>, ctx: AssistantContext) {
  const id = optionalString(args.id, 64);
  if (id) {
    const row = await getTransaction(id);
    return row ? compactTransaction(row) : { notFound: true };
  }
  const type = TRANSACTION_TYPES.find((t) => t === args.type);
  const query: TransactionListQueryInput = {
    time: periodArg(args.period, ctx.today),
    accountId: refArg(findAccount(ctx, args.accountId), args.accountId, "accountId (mã a…)"),
    categoryId: refArg(findCategory(ctx, args.categoryId), args.categoryId, "categoryId (mã c…)"),
    ...(type ? { type } : {}),
    q: optionalString(args.q),
  };
  const minAmount = int(args.minAmount);
  const limit = clamp(int(args.limit) ?? DEFAULT_LIST_LIMIT, 1, MAX_LIST_LIMIT);
  const page = Math.max(1, int(args.page) ?? 1);

  if (args.mode !== "summary" && minAmount === undefined) {
    // D64: tổng vào/ra trên toàn bộ kết quả lọc, vì model hay cộng từ trang đang thấy.
    const [vm, all] = await Promise.all([
      listTransactions({ ...query, page, pageSize: Math.max(10, limit) }),
      scanTransactions(query),
    ]);
    const { others: _others, ...flow } = flowToDate(all.items, ctx.today);
    return clean({
      range: rangeText(vm.range),
      totalCount: vm.pagination.totalItems,
      ...flow,
      income: vm.totals.income,
      spending: vm.totals.spending,
      items: vm.items.slice(0, limit).map(compactTransaction),
      page: vm.pagination.totalPages > 1 ? `${page}/${vm.pagination.totalPages}` : undefined,
      incomplete: all.incomplete,
    });
  }

  const scan = await scanTransactions(query);
  const items =
    minAmount === undefined ? scan.items : scan.items.filter((t) => t.amount >= minAmount);
  if (args.mode === "summary") {
    return clean({
      range: scan.range,
      ...summarizeTransactions(items, ctx.today),
      incomplete: scan.incomplete,
    });
  }
  const pages = Math.max(1, Math.ceil(items.length / limit));
  return clean({
    range: scan.range,
    totalCount: items.length,
    items: items.slice((page - 1) * limit, page * limit).map(compactTransaction),
    page: pages > 1 ? `${page}/${pages}` : undefined,
  });
}

/* ------------------------------------------------------------------ các VM */

async function runOverview(args: Record<string, unknown>, ctx: AssistantContext) {
  const time = periodArg(args.period, ctx.today);
  const [o, scan] = await Promise.all([getOverview({ time }), scanTransactions({ time })]);
  const { moneyIn } = moneyFlow(scan.items.filter((t) => t.date <= o.today));
  const inPeriod = o.budget.period.start <= o.today && o.today < o.budget.period.endExclusive;
  const daily = inPeriod ? allowanceOfOverview(o, ctx.currency) : null;
  return slim({
    today: o.today,
    period: rangeText(o.period),
    nextPayday: o.nextPayday,
    daysUntilPayday: o.daysUntilPayday,
    ...o.headline,
    shortfall: o.shortfall,
    spending: {
      range: rangeText(o.spending.range),
      total: o.spending.thisPeriod.current,
      previousSamePoint: o.spending.thisPeriod.previous,
      deltaPct: o.spending.thisPeriod.deltaPct,
      byCategory: o.spending.byCategory.slice(0, 8).map((c) => ({
        category: c.category.name,
        current: c.current,
        previous: c.previous,
      })),
    },
    income: o.incomeInRange,
    moneyIn,
    budget: {
      period: rangeText(o.budget.period),
      preview: o.budget.isPreview,
      limit: o.budget.totals.adjustedLimit,
      spent: o.budget.totals.spent,
      remaining: o.budget.totals.remaining,
      overspentCount: o.budget.overspentCount,
    },
    // D68: đã chia theo ngày đi làm/nghỉ; AI chép số, không tự chia đều.
    daily: daily && {
      todayIs: daily.dayKind === "off" ? "ngày nghỉ" : "ngày đi làm",
      todayBudget: daily.todayBudget,
      todayLeft: daily.leftToday,
      fromTomorrowWorkday: daily.fromTomorrow?.work,
      fromTomorrowDayOff: daily.fromTomorrow?.off,
    },
    advance: o.advanceSummary && {
      owedToNextPeriod: o.advanceSummary.owedToNextPeriod,
      nextPeriodRemaining: o.advanceSummary.nextPeriodRemaining,
    },
    upcoming: o.upcoming.slice(0, 8).map((p) => ({
      date: p.date,
      label: p.label,
      amount: p.direction === "in" ? p.amount : -p.amount,
      overdue: p.overdue,
    })),
  });
}

async function runBudget(args: Record<string, unknown>) {
  const b = await getBudgetPeriod({ anchor: optionalString(args.anchor, 10) });
  return slim({
    period: rangeText(b.period),
    periodStart: b.period.start,
    status: b.period.status,
    preview: b.isPreview,
    setup: b.setup && {
      previewTotal: b.setup.previewTotal,
      withoutDefault: b.setup.categoriesWithoutDefault.map((c) => c.name),
    },
    lines: b.lines.map((l) => ({
      category: l.category.name,
      limit: l.adjustedLimit,
      spent: l.spent,
      remaining: l.remaining,
      ...(l.status === "ok" ? {} : { status: l.status }),
    })),
    unassigned: b.unassigned.remaining,
    totals: {
      limit: b.totals.adjustedLimit,
      spent: b.totals.spent,
      remaining: b.totals.remaining,
    },
    advance: b.advanceSummary && {
      owedToNextPeriod: b.advanceSummary.owedToNextPeriod,
      nextPeriodRemaining: b.advanceSummary.nextPeriodRemaining,
    },
    warnings: b.warnings.slice(0, 5).map((w) => w.message),
    reviewFlags: b.reviewFlags.filter((f) => f.resolvedAt === null).length,
    // Parity: id để propose_budget action="reverse" đảo khoản (chỉ khoản còn đảo được).
    movements: b.movements
      .filter((m) => m.canReverse)
      .slice(0, 6)
      .map((m) => ({
        id: m.id,
        kind: m.kind,
        amount: m.amount,
        from: m.from?.category?.name ?? m.from?.goal?.name ?? (m.from ? "Chưa phân bổ" : null),
        to: m.to?.category?.name ?? m.to?.goal?.name ?? (m.to ? "Chưa phân bổ" : null),
      })),
  });
}

async function runCashflow() {
  const c = await getCashflow({});
  return slim({
    today: c.today,
    nextPayday: c.nextPayday,
    daysUntilPayday: c.daysUntilPayday,
    currentBalance: c.currentBalance,
    availableUntilPayday: c.availableUntilPayday,
    lowestPoint: c.lowestPoint,
    projectedBalanceBeforePayday: c.projectedBalanceBeforePayday,
    shortfall: c.shortfall,
    accounts: c.liquidAccounts.map((a) => ({ account: a.name, balance: a.balance })),
    components: c.components.map((x) => ({ label: x.label, date: x.date, amount: x.amount })),
    upcoming: c.plannedItems.slice(0, 10).map((p) => ({
      id: p.id,
      date: p.date,
      label: p.label,
      amount: p.direction === "in" ? p.amount : -p.amount,
      account: p.account.name,
      overdue: p.overdue,
    })),
    overdueCount: c.overdueCount,
    goalReserve: c.goalReserve?.total,
    cardPayments: (c.cardPayments as unknown[]).slice(0, 5),
  });
}

async function runReport(args: Record<string, unknown>, ctx: AssistantContext) {
  const breakdown = REPORT_BREAKDOWNS.find((b) => b === args.by) ?? "category";
  const r = await getComparisonReport({ time: periodArg(args.period, ctx.today), breakdown });
  return slim({
    range: rangeText(r.range),
    measure: r.measure,
    current: r.totals.current,
    previousSamePoint: r.totals.previousSamePoint,
    average: r.totals.average,
    partial: r.totals.partialPeriod,
    purchaseCount: r.purchaseCount,
    byGroup: r.byGroup,
    rows: r.rows.slice(0, 12).map((x) => ({
      name: x.label,
      count: x.count,
      total: x.total,
      previousSamePoint: x.comparison.previousSamePoint,
      average: x.comparison.average,
    })),
  });
}

export const LOOKUP_KINDS = [
  "accounts",
  "goals",
  "goal",
  "recurring",
  "people",
  "settings",
  "alerts",
  "savings",
  "month_plan",
  "ai_log",
  "jars",
  "loans",
  "remit",
  "vn_pot",
  "payslip",
  "return_plan",
  "subscriptions",
  "challenges",
  "net_worth",
  "reminders",
] as const;

/** Kết quả rút gọn rỗng → nói rõ là không có gì (thay vì "{}"). */
function orNone(value: unknown): unknown {
  return value && typeof value === "object" && Object.keys(value).length > 0
    ? value
    : { none: true };
}

async function runLookup(args: Record<string, unknown>, ctx: AssistantContext) {
  switch (LOOKUP_KINDS.find((k) => k === args.what)) {
    case "accounts": {
      const vm = await getAccounts();
      return slim({
        accounts: vm.accounts
          .filter((a) => !a.archived)
          .map((a) => ({
            ref: refAlias(ctx, "account", a.id),
            name: a.name,
            type: a.type,
            balance: a.balance,
          })),
        totals: vm.totals,
      });
    }
    case "goals": {
      const vm = await getGoalsList({ filter: args.id === "archived" ? "archived" : "active" });
      if (vm.goals.length === 0) return { goals: [] };
      return slim({
        goals: vm.goals.map((g) => ({
          ref: refAlias(ctx, "goal", g.id),
          name: g.name,
          held: g.held,
          target: g.targetAmount,
          targetDate: g.targetDate,
          progressPct: g.progressPct,
          remaining: g.remainingToTarget,
          achieved: g.achieved,
        })),
        totalHeld: vm.totalHeld,
      });
    }
    case "goal": {
      const goal = findGoal(ctx, args.id);
      if (!goal) return { error: "Cần id quỹ (g1…)" };
      const vm = await getGoalDetail({ goalId: goal.id });
      return slim({ ...vm, history: vm.history.slice(0, 10) });
    }
    case "recurring": {
      const vm = await getRecurringList();
      if (vm.rules.length === 0) return { rules: [] };
      return slim({
        rules: vm.rules.map((r) => ({
          id: r.id,
          name: r.name,
          kind: r.kind,
          status: r.status,
          amount: r.direction === "in" ? r.amount : -r.amount,
          account: r.account.name,
          category: r.category?.name,
          frequency: r.frequencyLabel,
          startDate: r.startDate,
          endDate: r.endDate,
          autoRecord: r.autoRecordSince !== null,
          // Ngày gốc của từng lần (khóa cho skip/modify_once).
          next: r.upcoming.slice(0, 2).map((u) => u.originalDate),
        })),
      });
    }
    case "people":
      return orNone(slim(await getPeopleBalances()));
    case "settings": {
      const [vm, ai] = await Promise.all([getSettings(), getAdvisorSettings()]);
      return {
        // `slim` bỏ giá trị false, nên cờ bật/tắt tự động đặt ngoài để AI thấy cả khi tắt.
        aiAuto: ai.autoEnabled,
        ...(slim({
          ...vm.settings,
          keepCarry: ai.keepCarryCategoryIds.map((id) => refAlias(ctx, "category", id)),
          categories: vm.categories
            .filter((c) => !c.archived)
            .map((c) => ({
              ref: refAlias(ctx, "category", c.id),
              name: c.name,
              kind: c.kind,
              group: c.spendingGroup,
              defaultLimit: c.defaultLimit,
            })),
        }) as object),
      };
    }
    case "month_plan": {
      // D25b: "Tháng này có khoản nào cần dùng tiền không?" (khoản đặc biệt của kỳ).
      const p = await getPeriodPlan(
        optionalString(args.id, 10) ? { periodStart: optionalString(args.id, 10) } : {},
      );
      return slim({
        period: rangeText(p.period),
        status: p.status,
        question: p.shouldAsk ? p.question : undefined,
        items: p.items.map((x) => ({
          name: x.name,
          max: x.maxAmount,
          category: x.category?.name,
        })),
        total: p.total,
        autoApplyOn: p.status === "unanswered" ? p.autoApplyOn : undefined,
      });
    }
    case "ai_log": {
      // D25b: nhật ký "AI đã làm" (tự phân bổ, nạp quỹ, tự bù); id để propose_budget undo_ai.
      const actions = await listAdvisorActions({ limit: 10 });
      if (actions.length === 0) return { actions: [] };
      return slim({
        actions: actions.map((a) => ({
          id: a.id,
          title: a.title,
          amount: a.amount,
          undoable: a.undoable,
          undone: a.undoneAt !== null,
        })),
      });
    }
    case "jars": {
      // D29: số còn chuyển được của từng hũ trong kỳ; ref dùng cho propose_jar_transfer.
      const list = await getJarList(
        optionalString(args.id, 10) ? { periodStart: optionalString(args.id, 10) } : {},
      );
      return slim({
        periodStart: list.periodStart,
        status: list.periodStatus,
        jars: list.jars.map((j) => ({
          ref:
            j.ref.kind === "unassigned"
              ? "unassigned"
              : j.ref.kind === "category"
                ? refAlias(ctx, "category", j.ref.categoryId)
                : refAlias(ctx, "goal", j.ref.goalId),
          name: j.label,
          available: j.available,
        })),
      });
    }
    case "loans": {
      // D27: tổng "Người khác nợ tôi"/"Tôi đang nợ", theo người, khoản còn hiện và sắp đến hạn.
      const vm = await getLoans();
      return slim({
        today: vm.today,
        totals: vm.totals,
        byPerson: vm.byCounterparty.map((g) => ({
          name: g.counterparty.name,
          owedToMe: g.owedToMe,
          iOwe: g.iOwe,
        })),
        loans: vm.loans
          .filter((l) => !l.archived)
          .slice(0, 15)
          .map((l) => ({
            id: l.id,
            direction: l.direction,
            person: l.counterparty.name,
            label: l.label,
            principal: l.principal,
            outstanding: l.outstanding,
            settled: l.status === "settled" || undefined,
            due: l.nextDue?.date ?? l.dueDate ?? undefined,
            overdue: l.overdueAmount || undefined,
          })),
        upcoming: vm.upcoming.slice(0, 8).map((d) => ({
          date: d.date,
          person: d.counterpartyName,
          direction: d.direction,
          amount: d.amount,
          overdue: d.overdue || undefined,
        })),
      });
    }
    case "alerts":
      return orNone(slim(await getAlerts()));
    case "remit": {
      // D57–D59: gửi về nhà theo chiến thuật (lịch tháng, một lệnh), người nhận 扶養控除, biên lai.
      const [vm, a] = await Promise.all([getRemittance(), getRemitAdvice()]);
      const nameOf = (id: string | null | undefined) =>
        vm.plan.recipients.find((r) => r.id === id)?.name;
      const dep = vm.dependents.current;
      const plan = vm.dependents.plans.find((p) => p.year === dep.year);
      return slim({
        strategy:
          "Bấm Nhận lương xong thì trong khung ngày gửi cả số mỗi tháng trong MỘT lệnh; không chia nhỏ, không gom tháng, không chờ tỷ giá. Dịch vụ báo ≥ minServiceRate thì gửi luôn, thấp hơn chờ 1–2 ngày, tới ngày cuối khung vẫn gửi. Tiền thưởng gửi ngay.",
        schedule: vm.schedule && {
          status: vm.schedule.status,
          headline: vm.schedule.headline,
          target: vm.schedule.target,
          sentJpy: vm.schedule.sentJpy,
          windowStart: vm.schedule.windowStart,
          windowEnd: vm.schedule.windowEnd,
          payReceivedOn: vm.schedule.payReceivedOn,
          sendTo: nameOf(plannedRecipientFor(vm.dependents.plans, vm.today.slice(0, 7))),
        },
        service: vm.plan.service,
        feeTiers: vm.plan.feeTiers,
        midRateToday: vm.fx?.latest.rate,
        minServiceRate: vm.threshold,
        safeToSendNowJpy: a?.maxSendJpy,
        avgSurplusPerMonth: a?.capacity.avgSurplus,
        sentThisYearJpy: vm.thisYear,
        taxDependents: {
          year: dep.year,
          people: dep.people.map((p) => ({
            name: p.name,
            age: p.age,
            sentJpy: p.totalJpy,
            targetJpy: p.targetJpy,
            shortJpy: p.shortJpy,
            // Đặt chữ thay cờ: `slim` bỏ giá trị false.
            status: p.qualified ? "đủ điều kiện" : "chưa đủ",
            benefitMan: p.benefitMan,
            receipts: `${p.receiptCount}/${p.count}`,
            missingDocs: [
              !p.docs.birthCert && "giấy quan hệ",
              !p.docs.residence && "xác nhận cư trú",
              !p.docs.translated && "bản dịch",
            ].filter(Boolean),
          })),
          benefitManNow: dep.benefitMan,
          benefitManMax: dep.potentialMan,
          sendsWithoutRecipient: dep.unassigned.count,
          upcoming: plan?.months
            .filter((m) => m.status === "planned" && nameOf(m.recipientId))
            .map((m) => `${m.month}: ${nameOf(m.recipientId)}`),
          extraNeeded: plan?.extraNeeded.map((x) => ({ name: x.name, shortJpy: x.shortJpy })),
        },
        recentSends: vm.recent.slice(0, 4).map((r) => ({
          id: r.id,
          date: r.date,
          amount: r.amount,
          to: nameOf(r.recipientId),
          service: r.service,
          receivedVnd: r.receivedVnd,
          receipt: r.receiptOk,
        })),
        services: vm.services.slice(0, 3).map((s) => ({
          service: s.service,
          lossPct: Math.round(s.avgLossPct * 100) / 100,
          count: s.count,
        })),
      });
    }
    case "vn_pot": {
      // D57: tiền ở quê (mọi lần gửi cộng dồn + lãi).
      const pot = await getVnPot();
      return slim({
        balanceVnd: pot.ledger.balance,
        principalVnd: pot.ledger.principal,
        interestVnd: pot.ledger.interestTotal,
        interestThisMonthVnd: pot.ledger.interestThisMonth,
        balanceJpy: pot.rate ? Math.round(pot.ledger.balance / pot.rate) : null,
        ratePct: pot.settings.ratePct,
        termMonths: pot.settings.termMonths,
        usageDate: pot.settings.usageDate,
        estimatedDeposits: pot.ledger.estimatedCount,
        nextMaturities: pot.ledger.tranches.slice(0, 5).map((t) => ({
          startDate: t.startDate,
          nextMaturity: t.nextMaturity,
          valueVnd: t.valueAtMaturity,
          advice: t.advice.text,
        })),
      });
    }
    case "payslip": {
      // D59: phiếu lương đã lưu so với mức chuẩn (chỉ tham khảo). id = YYYY-MM.
      const vm = await getPayslips();
      const wanted = optionalString(args.id, 7);
      const slip = wanted ? vm.slips.find((x) => x.month === wanted) : vm.slips[0];
      const months = vm.slips.slice(0, 12).map((x) => x.month);
      if (!slip) return { none: true, months };
      return slim({
        month: slip.month,
        data: slip.data,
        checks: slip.comparison.checks.map((c) => ({
          label: c.label,
          actual: c.actual,
          expected: c.expected,
          diff: c.diff,
          status: c.status,
        })),
        arithmetic: slip.comparison.arithmetic && {
          result: slip.comparison.arithmetic.ok ? "khớp" : "lệch",
          diff: slip.comparison.arithmetic.diff,
        },
        changesFromPrevious: slip.comparison.changes.map((c) => ({
          label: c.label,
          previous: c.previous,
          actual: c.actual,
        })),
        months,
      });
    }
    case "return_plan": {
      // D56: kế hoạch về nước, tiền hưu trí hoàn lại (ước tính).
      const vm = await getReturnPlan();
      return slim({
        returnDate: vm.settings.returnDate ?? "chưa đặt",
        daysLeft: vm.daysLeft,
        netWorthNow: vm.netWorth.net,
        keepPerMonth: vm.monthly.keep,
        projectedAtReturn: vm.projectedAtReturn,
        pensionRefundEstimate: vm.pension && {
          kind: vm.pension.kind,
          months: vm.pension.months,
          gross: vm.pension.gross,
          tax: vm.pension.tax,
          net: vm.pension.net,
        },
        booksAtReturn: vm.books.slice(0, 5).map((b) => ({
          name: b.name,
          maturityDate: b.maturityDate,
          lost: b.lostAtReturn,
        })),
        owedToYou: vm.owedToYou.slice(0, 5),
        todo: vm.checklist
          .filter((c) => !c.done)
          .map((c) => ({ title: c.title, due: c.dueDate, overdue: c.overdue })),
        doneCount: vm.checklist.filter((c) => c.done).length,
      });
    }
    case "subscriptions": {
      // D38, D54: サブスク tự phát hiện; inRecurring = đã có lịch Định kỳ.
      const vm = await getSubscriptions();
      if (vm.items.length === 0) return { subscriptions: [] };
      return slim({
        monthlyTotal: vm.monthlyTotal,
        yearlyTotal: vm.yearlyTotal,
        subscriptions: vm.items.slice(0, 15).map((x) => ({
          name: x.name,
          amount: x.amount,
          previousAmount: x.previousAmount,
          cadence: x.cadence,
          nextDate: x.nextDate,
          status: x.active ? "đang trả" : "có vẻ đã dừng",
          recurringId: x.rule?.id,
          scheduledAmount: x.rule && x.rule.amount !== x.amount ? x.rule.amount : null,
          autoRecord: x.rule?.autoRecord,
        })),
      });
    }
    case "challenges": {
      const vm = await getChallenges();
      if (vm.items.length === 0) return { challenges: [] };
      return slim({
        challenges: vm.items.slice(0, 8).map((c) => ({
          name: c.name,
          categories: c.categoryNames,
          state: c.progress.state,
          start: c.start,
          lastDay: c.progress.lastDay,
          keptDays: c.progress.keptDays,
          brokenDays: c.progress.brokenDays,
          streak: c.progress.currentStreak,
          savedEstimate: c.progress.savedEstimate,
        })),
      });
    }
    case "net_worth": {
      // D55: tài sản ròng cuối mỗi tháng (quỹ mục tiêu nằm trong cash, không cộng thêm).
      const vm = await getNetWorth();
      return slim({
        latest: vm.latest,
        changeSinceLastMonth: vm.changeSinceLastMonth,
        changeOverRange: vm.changeOverRange,
        months: vm.points.map((p) => `${p.date}: ${p.net}`),
      });
    }
    case "reminders": {
      // D51: thẻ nhắc ở Trang chủ (thiếu tiền trước ngày trừ, phí, chi hộ, sổ đáo hạn) + Nhận lương.
      const [a, pay] = await Promise.all([getAutomation(), getPaydayStatus()]);
      return slim({
        payday: {
          period: rangeText(pay.target) ?? pay.target.start,
          status: pay.done ? "đã Nhận lương" : pay.due ? "nên bấm Nhận lương" : "chưa tới",
        },
        debitWarnings: a.debitWarnings.map((w) => ({
          account: w.accountName,
          date: w.date,
          shortBy: w.shortBy,
          cause: w.dueLabel,
        })),
        dueSoon: a.dueSoon,
        remittance: a.remittance?.good ? a.remittance.headline : null,
        remittanceFunds: a.remittance?.funds?.short ? a.remittance.funds : null,
        dependentNotes: a.remittance?.dependentNotes,
        maturingBooks: a.maturing,
        feesThisMonth: a.fees && { total: a.fees.total, count: a.fees.count },
        unpaidShares: a.debts.map((d) => ({ person: d.personName, total: d.total })),
      });
    }
    case "savings": {
      // D44: Tiết kiệm tự do = tổng số dư tài khoản − ngân sách kỳ này còn lại − quỹ mục tiêu.
      const pool = await getSavingsPool();
      return slim({
        available: pool.available,
        // D53: đụng tới quỹ khẩn cấp thì app hỏi lý do.
        emergency: {
          pct: pool.emergency.pct,
          reserve: pool.emergency.reserve,
          freeToUse: pool.emergency.spendable,
        },
        formula: "Tiết kiệm tự do = accountsTotal − currentPeriod.remaining − goalsHeld",
        totalWithBooks: pool.totalWithBooks,
        accountsTotal: pool.breakdown.accountsTotal,
        currentPeriod: pool.breakdown.currentPeriod,
        goalsHeld: pool.breakdown.goalsHeld,
        lentOut: pool.breakdown.lentOut,
        // D64: chỉ các lần gần đây; tổng theo kỳ lấy ở list_transactions summary.
        recentTopUps: pool.adjustments.slice(0, 10).map((a) => ({
          date: a.date,
          amount: a.amount,
          note: a.note,
          notInAnyAccount: !a.linked,
        })),
        books: pool.books.map((b) => ({
          name: b.name,
          principal: b.principal,
          ratePpm: b.ratePpm,
          openDate: b.openDate,
          valueToday: b.valueToday,
          maturityDate: b.maturityDate,
          lostIfWithdrawnToday: b.withdrawToday?.lostVsMaturity,
          in12Months: b.projections.find((p) => p.months === 12)?.value,
        })),
      });
    }
    default:
      return { error: `what phải là: ${LOOKUP_KINDS.join(", ")}` };
  }
}

/* ---------------------------------------------------------------- công cụ */

const S = { type: "string" } as const;
const I = { type: "integer" } as const;
const OBJ = (properties: Record<string, unknown>, required?: string[]) => ({
  type: "object",
  properties,
  ...(required ? { required } : {}),
});

export const READ_TOOLS: ReadTool[] = [
  {
    kind: "read",
    name: "get_app_guide",
    description: "Hướng dẫn dùng app, từng mục.",
    parameters: OBJ({
      topic: { type: "string", enum: GUIDE_TOPIC_NAMES },
      q: { type: "string", description: "từ khóa" },
    }),
    run: async (args) => readGuide(args.topic, optionalString(args.q)),
  },
  {
    kind: "read",
    name: "get_overview",
    description:
      "Tổng quan: còn tiêu được đến kỳ lương, số dư, chi so kỳ trước, ngân sách, sắp đến hạn.",
    parameters: OBJ({ period: S }),
    run: runOverview,
  },
  {
    kind: "read",
    name: "list_transactions",
    description:
      'Giao dịch. mode="summary": moneyIn/moneyOut = mọi tiền vào/ra theo loại (thu nhập, bổ sung ' +
      "Tiết kiệm tự do, vay/nợ…), thu/chi theo danh mục, từng khoản. " +
      "id: một giao dịch.",
    parameters: OBJ({
      period: S,
      accountId: S,
      categoryId: S,
      type: { type: "string", enum: [...TRANSACTION_TYPES] },
      q: { type: "string", description: "tìm cửa hàng/ghi chú" },
      minAmount: I,
      mode: { type: "string", enum: ["list", "summary"] },
      limit: I,
      page: I,
      id: S,
    }),
    run: runListTransactions,
  },
  {
    kind: "read",
    name: "get_budget",
    description: "Ngân sách kỳ chứa ngày anchor (mặc định hôm nay): hạn mức, đã chi, còn lại.",
    parameters: OBJ({ anchor: S }),
    run: runBudget,
  },
  {
    kind: "read",
    name: "get_cashflow",
    description: "Dòng tiền đến kỳ lương: số dư từng tài khoản, khoản sắp thu/chi, điểm thấp nhất.",
    parameters: OBJ({}),
    run: runCashflow,
  },
  {
    kind: "read",
    name: "get_spending_report",
    description: "So sánh chi với cùng mốc kỳ trước và trung bình, theo danh mục/cửa hàng/nhóm.",
    parameters: OBJ({ period: S, by: { type: "string", enum: [...REPORT_BREAKDOWNS] } }),
    run: runReport,
  },
  {
    kind: "read",
    name: "lookup",
    description:
      'Tra cứu: accounts, goals (id="archived"), goal (id), recurring, people, settings, ' +
      "alerts, savings, month_plan, ai_log (AI đã làm), jars, loans, remit (gửi về nhà, " +
      "扶養控除), vn_pot (tiền ở quê), payslip (id=YYYY-MM), return_plan (về nước), net_worth, reminders.",
    parameters: OBJ({ what: { type: "string", enum: [...LOOKUP_KINDS] }, id: S }, ["what"]),
    run: runLookup,
  },
  {
    kind: "read",
    name: "get_advice",
    description:
      "Bộ tính tư vấn. review: kỳ đã qua; plan: phân bổ thu nhập (savings/kỳ, goalIds ưu tiên); " +
      "goal: mỗi kỳ cần bao nhiêu cho quỹ; saving: gửi sổ đạt target sau periods tháng (rate " +
      "%/năm, monthly): cần gửi/tháng, số sổ, lãi tối thiểu.",
    parameters: OBJ({
      mode: { type: "string", enum: [...ADVICE_MODES] },
      variant: { type: "string", enum: [...ADVISOR_VARIANTS] },
      savings: I,
      goalIds: { type: "array", items: S },
      anchor: S,
      target: I,
      periods: I,
      goalId: S,
      rate: S,
      monthly: I,
      start: I,
    }),
    run: runAdvice,
  },
  {
    kind: "read",
    name: "suggest_category",
    description: "Gợi ý danh mục cho tên cửa hàng/món theo quy tắc người dùng đặt.",
    parameters: OBJ({ name: S, kind: { type: "string", enum: ["expense", "income"] } }, ["name"]),
    run: async (args, ctx) => {
      const s = await getCategorySuggestion({
        name: optionalString(args.name, 256) ?? "",
        kind: args.kind === "income" ? "income" : "expense",
      });
      return s
        ? {
            category: s.category.name,
            ref: refAlias(ctx, "category", s.category.id),
            rule: s.ruleName,
          }
        : { category: null };
    },
  },
];
