/**
 * View-model Đợt 2 dựng từ fixture HƯ CẤU, dùng cho các query/action STUB của frontend Đợt 2
 * (`src/server/queries/{recurring,matching,cards,goals,budget-methods,kakeibo}.ts`,
 * `src/server/actions/{simulation,budget-methods}.ts`). Khi tích hợp, backend thay bằng repo thật
 * và giữ nguyên kiểu trả về.
 *
 * Số liệu bám fixture Đợt 1 (`buildFixture`): lương ngày 25, tiền nhà, cước điện thoại, thẻ chốt
 * ngày 24 trích ngày 10 tháng sau (trùng `plan_card_A`/`plan_card_B`). Phép tính dùng domain thuần
 * `src/domain/planning` để trạng thái (ngày dịch, kỳ sao kê, chia quỹ theo kỳ…) đúng quy tắc.
 */
import type {
  AccountRef,
  BudgetPeriodRefVM,
  CategoryRef,
  DateRangeVM,
  PlannedItemRef,
  TransactionRowVM,
} from "@/contracts";
import type {
  BudgetMethodConfigVM,
  CardOverviewVM,
  CardScheduleVM,
  CardStatementVM,
  GoalDetailVM,
  GoalLedgerEntryVM,
  GoalMovementResult,
  GoalsListVM,
  GoalSummaryVM,
  IncomeBasisVM,
  KakeiboReflectionVM,
  MatchCandidatesQuery,
  MatchCandidatesVM,
  PreviewBudgetTemplateData,
  PurchaseSimulationVM,
  RecurrenceFrequencyData,
  RecurringKind,
  RecurringListVM,
  RecurringOccurrenceVM,
  RecurringRuleVM,
  SeriesChangePreviewVM,
  SimulatePurchaseData,
  TemplatePreviewRowVM,
  TemplatePreviewVM,
} from "@/contracts/wave2";
import { toDateRangeVM, yearOf } from "@/contracts";
import {
  addDays,
  diffDays,
  isoWeekday,
  maxDate,
  payPeriodContaining,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import {
  budgetPeriodsUntil,
  combineBudgetPreviews,
  computeStatementObligations,
  expandRecurrence,
  listStatementPeriods,
  nextStatementPeriods,
  previewEnvelope,
  previewFiftyThirtyTwenty,
  previewOccurrences,
  previewPayYourselfFirst,
  previewSinkingFunds,
  previewZeroBased,
  simulatePurchase,
  type CardCharge,
  type CardPayment,
  type CardScheduleVersion,
  type MethodPreview,
  type PlanningBudgetState,
  type RecurrenceFrequency,
  type RecurrenceRule,
} from "@/domain/planning";
import { FX, type Fixture } from "./build-fixture";
import {
  fixtureAccountRef,
  fixtureBudgetPeriodVM,
  fixtureCashflowVM,
  fixtureCategoryRef,
  fixturePlannedRef,
  fixtureTransactionRowVM,
} from "./stub-view-models";

const Y = (n: number): Yen => yen(n);
const ref = (fx: Fixture) => yearOf(fx.today);
const rangeVM = (fx: Fixture, r: DateRange): DateRangeVM => toDateRangeVM(r, ref(fx));
const stamp = (fx: Fixture, days = 0) => Date.parse(`${addDays(fx.today, days)}T03:00:00Z`);

/** Tài khoản đã lưu trữ (chỉ có trong fixture Đợt 2) để thể hiện cảnh báo lịch cần đổi tài khoản. */
export const W2_ARCHIVED_ACCOUNT: AccountRef = {
  id: "acc_old_wallet",
  name: "Ví cũ",
  type: "ewallet",
  archived: true,
};

/** Id cố định của fixture Đợt 2. */
export const FX2 = {
  rules: {
    rent: "rule_rent",
    salary: "rule_salary",
    phone: "rule_phone",
    gym: "rule_gym",
    lesson: "rule_lesson",
    sidejob: "rule_sidejob",
  },
  goals: {
    travel: FX.goals.travel,
    emergency: "goal_emergency",
    laptop: "goal_laptop",
    tet: "goal_tet",
    driving: "goal_driving",
  },
} as const;

// ---------------------------------------------------------------------------
// Lịch định kỳ
// ---------------------------------------------------------------------------

interface RuleSpec {
  id: string;
  kind: RecurringKind;
  name: string;
  amount: number;
  account: AccountRef;
  category: CategoryRef | null;
  frequency: RecurrenceFrequencyData;
  startDate: LocalDate;
  endDate: LocalDate | null;
  autoConfirm: boolean;
  pauses: { start: LocalDate; endExclusive: LocalDate | null }[];
  exceptions: RecurrenceRule<{ amount: number }>["exceptions"];
  /** Ngày gốc → id khoản kế hoạch đã sinh trong DB fixture. */
  planned: Record<string, string>;
  /** Ngày gốc → id giao dịch đã khớp. */
  matched: Record<string, string>;
}

const WEEKDAY_VI = ["", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"];

export function frequencyLabel(f: RecurrenceFrequencyData): string {
  switch (f.kind) {
    case "monthly":
      return f.intervalMonths && f.intervalMonths > 1
        ? `Mỗi ${f.intervalMonths} tháng, ngày ${f.dayOfMonth}`
        : `Hằng tháng ngày ${f.dayOfMonth}`;
    case "weekly":
      return `Hằng tuần ${WEEKDAY_VI[f.weekday] ?? ""}`.trim();
    case "yearly":
      return `Hằng năm ngày ${f.dayOfMonth}/${f.month}`;
    case "payday":
      return "Theo ngày nhận lương";
  }
}

function toDomainFrequency(f: RecurrenceFrequencyData, payDay: number): RecurrenceFrequency {
  return f.kind === "payday" ? { kind: "monthly", dayOfMonth: payDay } : f;
}

function ruleSpecs(fx: Fixture): RuleSpec[] {
  const acc = (id: string) => fixtureAccountRef(fx, id);
  const cat = (id: string) => fixtureCategoryRef(fx, id);
  const { previous, current, next } = fx.periods;
  const salaryTx = fx.transactions.find(
    (t) => t.type === "income" && t.date === current.start && t.deletedAt === null,
  );
  const rentTx = fx.transactions.find(
    (t) =>
      t.type === "expense" &&
      t.accountId === FX.accounts.bank &&
      t.date === addDays(current.start, 2) &&
      t.deletedAt === null,
  );
  return [
    {
      id: FX2.rules.rent,
      kind: "bill",
      name: "Tiền nhà",
      amount: 85_000,
      account: acc(FX.accounts.bank),
      category: cat(FX.categories.rent),
      frequency: { kind: "monthly", dayOfMonth: Number(addDays(next.start, 2).slice(8, 10)) },
      startDate: addDays(previous.start, 2),
      endDate: null,
      autoConfirm: false,
      pauses: [],
      exceptions: [],
      planned: { [addDays(next.start, 2)]: "plan_rent_B" },
      matched: rentTx ? { [rentTx.date]: rentTx.id } : {},
    },
    {
      id: FX2.rules.salary,
      kind: "salary",
      name: "Lương chính",
      amount: 280_000,
      account: acc(FX.accounts.bank),
      category: cat(FX.categories.income),
      frequency: { kind: "payday" },
      startDate: previous.start,
      endDate: null,
      autoConfirm: true,
      pauses: [],
      exceptions: [],
      planned: { [next.start]: "plan_salary_B" },
      matched: salaryTx ? { [salaryTx.date]: salaryTx.id } : {},
    },
    {
      id: FX2.rules.phone,
      kind: "bill",
      name: "Cước điện thoại",
      amount: 3_300,
      account: acc(FX.accounts.bank),
      category: cat(FX.categories.utilities),
      frequency: {
        kind: "monthly",
        dayOfMonth: Number(addDays(current.endExclusive, -3).slice(8, 10)),
      },
      startDate: addDays(previous.start, -60),
      endDate: null,
      autoConfirm: false,
      pauses: [],
      exceptions: [
        {
          originalDate: addDays(addDays(current.endExclusive, -3), 31),
          kind: "modify",
          patch: { amount: 3_800 },
        },
      ],
      planned: { [addDays(current.endExclusive, -3)]: "plan_phone_A" },
      matched: {},
    },
    {
      id: FX2.rules.gym,
      kind: "other_expense",
      name: "Phòng gym",
      amount: 7_700,
      account: acc(FX.accounts.bank),
      category: cat(FX.categories.shopping),
      frequency: { kind: "monthly", dayOfMonth: 31 },
      startDate: addDays(previous.start, -90),
      endDate: null,
      autoConfirm: false,
      pauses: [{ start: addDays(current.endExclusive, 8), endExclusive: null }],
      exceptions: [{ originalDate: addDays(current.start, 5), kind: "skip" }],
      planned: {},
      matched: {},
    },
    {
      id: FX2.rules.lesson,
      kind: "other_expense",
      name: "Lớp tiếng Nhật",
      amount: 2_000,
      account: W2_ARCHIVED_ACCOUNT,
      category: null,
      frequency: { kind: "weekly", weekday: isoWeekday(addDays(fx.today, -1)) },
      startDate: addDays(fx.today, -29),
      endDate: null,
      autoConfirm: false,
      pauses: [],
      exceptions: [],
      planned: {},
      matched: {},
    },
    {
      id: FX2.rules.sidejob,
      kind: "other_income",
      name: "Dịch thuật",
      amount: 40_000,
      account: acc(FX.accounts.bank),
      category: cat(FX.categories.income),
      frequency: { kind: "monthly", dayOfMonth: 5 },
      startDate: addDays(previous.start, -120),
      endDate: addDays(current.start, 5),
      autoConfirm: false,
      pauses: [],
      exceptions: [],
      planned: {},
      matched: {},
    },
  ];
}

function domainRule(spec: RuleSpec, payDay: number): RecurrenceRule<{ amount: number }> {
  return {
    id: spec.id,
    frequency: toDomainFrequency(spec.frequency, payDay),
    startDate: spec.startDate,
    endDate: spec.endDate,
    payload: { amount: spec.amount },
    exceptions: spec.exceptions,
    pauses: spec.pauses,
  };
}

function occurrenceVM(
  fx: Fixture,
  spec: RuleSpec,
  occ: ReturnType<typeof expandRecurrence<{ amount: number }>>[number],
): RecurringOccurrenceVM {
  const matchedTx = spec.matched[occ.originalDate] ?? null;
  const plannedItemId = spec.planned[occ.originalDate] ?? null;
  const isIncome = spec.kind === "salary" || spec.kind === "other_income";
  const status: RecurringOccurrenceVM["status"] = matchedTx ? "matched" : occ.status;
  return {
    key: occ.key,
    ruleId: spec.id,
    originalDate: occ.originalDate,
    date: occ.date,
    amount: Y(occ.payload.amount),
    account: spec.account,
    status,
    clamped: occ.clamped,
    confirmed: isIncome ? spec.autoConfirm : true,
    overdue: occ.active && !matchedTx && occ.date < fx.today,
    plannedItemId,
    matchedTransactionId: matchedTx,
  };
}

function ruleStatus(fx: Fixture, spec: RuleSpec): RecurringRuleVM["status"] {
  if (spec.endDate && spec.endDate < fx.today) return "ended";
  if (spec.pauses.some((p) => p.endExclusive === null)) return "paused";
  return "active";
}

function ruleVM(fx: Fixture, spec: RuleSpec, range: DateRange): RecurringRuleVM {
  const rule = domainRule(spec, fx.payDay);
  const inRange = expandRecurrence(rule, range).map((o) => occurrenceVM(fx, spec, o));
  const next = previewOccurrences(rule, maxDate(fx.today, range.start), 3).map((o) =>
    occurrenceVM(fx, spec, o),
  );
  const byKey = new Map<string, RecurringOccurrenceVM>();
  for (const o of [...inRange, ...next]) byKey.set(o.key, o);
  return {
    id: spec.id,
    kind: spec.kind,
    direction: spec.kind === "salary" || spec.kind === "other_income" ? "in" : "out",
    name: spec.name,
    amount: Y(spec.amount),
    account: spec.account,
    category: spec.category,
    frequency: spec.frequency,
    frequencyLabel: frequencyLabel(spec.frequency),
    startDate: spec.startDate,
    endDate: spec.endDate,
    autoConfirm: spec.autoConfirm,
    note: null,
    status: ruleStatus(fx, spec),
    pauses: spec.pauses,
    supersedesRuleId: null,
    upcoming: [...byKey.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
    updatedAt: stamp(fx, -3),
  };
}

/**
 * `getRecurringList({ time })`: `upcoming` của mỗi lịch gồm mọi lần trong khoảng đang xem (kể cả
 * đã bỏ qua/đã khớp/tạm dừng) cộng ba lần còn hiệu lực kế tiếp.
 */
export function fixtureRecurringListVM(fx: Fixture, range?: DateRange): RecurringListVM {
  const r = range ?? fx.periods.current;
  return {
    rules: ruleSpecs(fx).map((s) => ruleVM(fx, s, r)),
    generatedUntil: addDays(fx.periods.next.start, 14),
  };
}

export interface SeriesPreviewParams {
  ruleId: string;
  fromOriginalDate: LocalDate;
  mode?: "from_this" | "from_next";
  action?: "update" | "pause" | "resume" | "end";
  changes?: { amount?: number; date?: LocalDate };
}

/** `previewSeriesChange`: các lần tương lai bị đổi từ mốc đã chọn. */
export function fixtureSeriesChangePreview(
  fx: Fixture,
  params: SeriesPreviewParams,
): SeriesChangePreviewVM | null {
  const spec = ruleSpecs(fx).find((s) => s.id === params.ruleId);
  if (!spec) return null;
  const rule = domainRule(spec, fx.payDay);
  const horizon = { start: params.fromOriginalDate, endExclusive: addDays(fx.today, 120) };
  let all = expandRecurrence(rule, horizon).map((o) => occurrenceVM(fx, spec, o));
  if (params.mode === "from_next") all = all.filter((o) => o.originalDate > params.fromOriginalDate);
  const keptMatched = all.filter((o) => o.status === "matched");
  const keptModified = all.filter((o) => o.status === "modified");
  const affected = all.filter(
    (o) => o.status === "scheduled" || (params.action === "resume" && o.status === "paused"),
  );
  const amount = params.changes?.amount;
  const after: RecurringOccurrenceVM[] =
    params.action === "pause" || params.action === "end"
      ? []
      : affected.map((o) => ({
          ...o,
          status: "scheduled" as const,
          amount: amount ? Y(amount) : o.amount,
        }));
  return {
    ruleId: spec.id,
    affectedCount: affected.length,
    firstDate: affected[0]?.date ?? null,
    lastDate: affected[affected.length - 1]?.date ?? null,
    keptModified,
    keptMatched,
    before: affected,
    after,
    previewToken: `fx:${spec.id}:${params.fromOriginalDate}:${params.action ?? "update"}`,
  };
}

// ---------------------------------------------------------------------------
// Khớp kế hoạch
// ---------------------------------------------------------------------------

/** `getMatchCandidates`: quy tắc thấy được (cùng hướng, tài khoản, số tiền, ngày gần). */
export function fixtureMatchCandidatesVM(
  fx: Fixture,
  query: MatchCandidatesQuery,
): MatchCandidatesVM | null {
  const searchDays = Number(query.searchDays ?? 7);
  const q = query.q?.trim().toLowerCase() ?? "";
  if (query.plannedItemId) {
    const row = fx.plannedItems.find((p) => p.id === query.plannedItemId);
    if (!row) return null;
    const planned = fixturePlannedRef(fx, row);
    const range = {
      start: addDays(planned.date, -searchDays),
      endExclusive: addDays(planned.date, searchDays + 1),
    };
    const matchedIds = new Set(
      fx.plannedItems.map((p) => p.matchedTransactionId).filter((x): x is string => Boolean(x)),
    );
    const candidates = fx.transactions
      .filter((t) => t.deletedAt === null && t.date >= range.start && t.date < range.endExclusive)
      .filter((t) =>
        planned.direction === "in"
          ? t.type === "income"
          : t.type === "expense" || t.type === "transfer",
      )
      .map((t) => fixtureTransactionRowVM(fx, t.id))
      .filter((t): t is TransactionRowVM => t !== null)
      .filter((t) => !q || `${t.merchant ?? ""} ${t.note ?? ""}`.toLowerCase().includes(q))
      .map((t) => {
        const dayDiff = diffDays(planned.date, t.date);
        const sameAccount = t.account.id === planned.account.id;
        const amountMatches = t.amount === planned.amount;
        const reasons: string[] = [];
        if (sameAccount && amountMatches && dayDiff === 0)
          reasons.push("Trùng tài khoản, số tiền và ngày.");
        else if (sameAccount && amountMatches)
          reasons.push(`Cùng tài khoản và số tiền, lệch ${Math.abs(dayDiff)} ngày.`);
        else {
          if (!sameAccount) reasons.push("Khác tài khoản.");
          if (!amountMatches)
            reasons.push("Hai khoản khác số tiền. Kiểm tra hoặc sửa khoản cần khớp.");
          if (dayDiff !== 0) reasons.push(`Lệch ${Math.abs(dayDiff)} ngày.`);
        }
        const elsewhere = matchedIds.has(t.id) && t.matchedPlannedItemId !== planned.id;
        if (elsewhere) reasons.push("Giao dịch này đã được khớp ở nơi khác.");
        return {
          transaction: t,
          plannedItem: null,
          dayDiff,
          amountMatches,
          reasons,
          alreadyMatchedElsewhere: elsewhere,
          score: (sameAccount ? 0 : 100) + (amountMatches ? 0 : 50) + Math.abs(dayDiff),
        };
      })
      .sort((a, b) => a.score - b.score)
      .map(({ score: _s, ...c }) => c);
    const best = candidates.filter(
      (c) =>
        !c.alreadyMatchedElsewhere &&
        c.amountMatches &&
        c.transaction?.account.id === planned.account.id,
    );
    const top = best[0];
    const tie = top && best.filter((c) => c.dayDiff === top.dayDiff).length > 1;
    return {
      source: { plannedItem: planned, transaction: null },
      candidates,
      autoSelectedId: top && !tie ? (top.transaction?.id ?? null) : null,
      searchRange: range,
    };
  }
  const tx = query.transactionId ? fixtureTransactionRowVM(fx, query.transactionId) : null;
  if (!tx) return null;
  const range = { start: addDays(tx.date, -searchDays), endExclusive: addDays(tx.date, searchDays + 1) };
  const candidates = fx.plannedItems
    .filter((p) => p.status === "planned" && p.date >= range.start && p.date < range.endExclusive)
    .map((p) => fixturePlannedRef(fx, p))
    .map((p) => ({
      transaction: null,
      plannedItem: p,
      dayDiff: diffDays(p.date, tx.date),
      amountMatches: p.amount === tx.amount,
      reasons: [
        p.amount === tx.amount ? "Cùng số tiền." : "Hai khoản khác số tiền.",
        `Lệch ${Math.abs(diffDays(p.date, tx.date))} ngày.`,
      ],
      alreadyMatchedElsewhere: false,
    }));
  return {
    source: { plannedItem: null, transaction: tx },
    candidates,
    autoSelectedId: null,
    searchRange: range,
  };
}

// ---------------------------------------------------------------------------
// Thẻ tín dụng
// ---------------------------------------------------------------------------

/** Lịch thẻ mẫu: chốt ngày 24, trích ngày 10 tháng sau (khớp `plan_card_A`/`plan_card_B`). */
function cardScheduleVersions(fx: Fixture): CardScheduleVersion[] {
  return [
    {
      closingDay: 24,
      paymentDay: 10,
      paymentMonth: "next_month",
      effectiveFrom: addDays(fx.periods.previous.start, -60),
    },
  ];
}

export function fixtureCardSchedule(fx: Fixture, accountId: string): CardScheduleVM | null {
  if (accountId !== FX.accounts.card) return null;
  const v = cardScheduleVersions(fx)[0]!;
  return {
    id: "csched_1",
    closingDay: v.closingDay,
    paymentDay: v.paymentDay,
    paymentMonth: v.paymentMonth,
    paymentAccount: fixtureAccountRef(fx, FX.accounts.bank),
    effectiveFrom: v.effectiveFrom,
    preview: nextStatementPeriods(cardScheduleVersions(fx), fx.today, 2).map((p) => ({
      range: rangeVM(fx, p.range),
      closeDate: p.closeDate,
      paymentDate: p.paymentDate,
    })),
  };
}

/** `getCardOverview({ accountId })`. Thẻ khác `acc_card` → chưa cài lịch, chỉ có dư nợ. */
export function fixtureCardOverviewVM(fx: Fixture, accountId: string): CardOverviewVM | null {
  const account = fx.accounts.find((a) => a.id === accountId);
  if (!account || account.type !== "credit_card") return null;
  const live = fx.transactions.filter((t) => t.deletedAt === null);
  const charges: CardCharge[] = live
    .filter((t) => t.accountId === accountId && (t.type === "expense" || t.type === "refund"))
    .map((t) => ({
      id: t.id,
      date: t.date,
      amount: Y(t.amount),
      kind: t.type === "refund" ? "refund" : "expense",
    }));
  const payments: CardPayment[] = live
    .filter((t) => t.type === "transfer" && t.toAccountId === accountId)
    .map((t) => ({ id: t.id, date: t.date, amount: Y(t.amount) }));
  const openingDebt = Y(Math.max(0, -account.openingBalance));
  const schedule = fixtureCardSchedule(fx, accountId);
  if (!schedule) {
    const debt = openingDebt + charges.reduce((s, c) => s + (c.kind === "expense" ? c.amount : -c.amount), 0) - payments.reduce((s, p) => s + p.amount, 0);
    return {
      card: fixtureAccountRef(fx, accountId),
      totalDebt: Y(debt),
      schedule: null,
      scheduleHistory: [],
      statements: [],
      unassignedCharges: { count: charges.length, amount: Y(charges.reduce((s, c) => s + c.amount, 0)) },
      unallocatedCredit: Y(0),
    };
  }
  const statements = listStatementPeriods(cardScheduleVersions(fx), {
    start: account.openingDate,
    endExclusive: addDays(fx.today, 40),
  }).filter((p) => p.range.start >= account.openingDate);
  const result = computeStatementObligations({
    statements,
    charges,
    payments,
    openingDebt,
    today: fx.today,
  });
  const plannedByDate = new Map(
    fx.plannedItems
      .filter((p) => p.label === "Thanh toán thẻ tín dụng")
      .map((p) => [p.date, p] as const),
  );
  const paymentDate = new Map(payments.map((p) => [p.id, p.date]));
  const vms: CardStatementVM[] = result.obligations.map((o) => {
    const st = o.statement;
    const planned = st ? plannedByDate.get(st.paymentDate) : undefined;
    return {
      id: st ? `cst_${st.closeDate}` : null,
      key: o.key,
      closeDate: st?.closeDate ?? null,
      range: st ? rangeVM(fx, st.range) : null,
      paymentDate: st?.paymentDate ?? null,
      dueDateOverridden: false,
      transitional: st?.transitional ?? false,
      purchases: o.purchases,
      refunds: o.refunds,
      net: o.net,
      due: o.due,
      paid: o.paid,
      outstanding: o.outstanding,
      closed: o.closed,
      settlement: o.settlement,
      overdue: o.overdue,
      allocations: o.allocations.map((a) => ({
        paymentId: a.paymentId,
        date: paymentDate.get(a.paymentId) ?? st?.closeDate ?? null,
        amount: a.amount,
        manual: a.manual,
      })),
      plannedItem: planned ? fixturePlannedRef(fx, planned) : null,
      closedObligation: o.closed && st ? o.due : null,
      changedSinceClose: o.closed && st ? Y(0) : null,
    };
  });
  return {
    card: fixtureAccountRef(fx, accountId),
    totalDebt: result.totalDebt,
    schedule,
    scheduleHistory: [schedule],
    statements: vms,
    unassignedCharges: {
      count: result.unassignedCharges.length,
      amount: Y(result.unassignedCharges.reduce((s, c) => s + c.amount, 0)),
    },
    unallocatedCredit: result.unallocatedCredit,
  };
}

/** `getCardStatement({ accountId, closeDate })`. */
export function fixtureCardStatementVM(
  fx: Fixture,
  accountId: string,
  closeDate: string,
): CardStatementVM | null {
  const overview = fixtureCardOverviewVM(fx, accountId);
  return overview?.statements.find((s) => s.key === closeDate) ?? null;
}

/** Giao dịch mua/hoàn thuộc một kỳ sao kê (để bảng trong kỳ). */
export function fixtureCardStatementCharges(
  fx: Fixture,
  accountId: string,
  range: { start: LocalDate; endExclusive: LocalDate },
): TransactionRowVM[] {
  return fx.transactions
    .filter(
      (t) =>
        t.deletedAt === null &&
        t.accountId === accountId &&
        (t.type === "expense" || t.type === "refund") &&
        t.date >= range.start &&
        t.date < range.endExclusive,
    )
    .map((t) => fixtureTransactionRowVM(fx, t.id))
    .filter((t): t is TransactionRowVM => t !== null);
}

// ---------------------------------------------------------------------------
// Quỹ mục tiêu
// ---------------------------------------------------------------------------

interface GoalSpec {
  id: string;
  name: string;
  target: number | null;
  date: LocalDate | null;
  held: number;
  archived: boolean;
  note: string | null;
}

function goalSpecs(fx: Fixture): GoalSpec[] {
  return [
    {
      id: FX2.goals.travel,
      name: "Quỹ du lịch",
      target: 200_000,
      date: null,
      held: 20_000,
      archived: false,
      note: null,
    },
    {
      id: FX2.goals.emergency,
      name: "Dự phòng",
      target: 300_000,
      date: addDays(fx.periods.next.start, 180),
      held: 120_000,
      archived: false,
      note: "Ba tháng chi phí sinh hoạt",
    },
    {
      id: FX2.goals.laptop,
      name: "Mua laptop",
      target: 150_000,
      date: addDays(fx.today, 60),
      held: 150_000,
      archived: false,
      note: null,
    },
    {
      id: FX2.goals.tet,
      name: "Quà Tết",
      target: 40_000,
      date: addDays(fx.today, -3),
      held: 25_000,
      archived: false,
      note: null,
    },
    {
      id: FX2.goals.driving,
      name: "Học lái xe",
      target: 90_000,
      date: null,
      held: 0,
      archived: true,
      note: null,
    },
  ];
}

function contributionPlan(fx: Fixture, s: GoalSpec): GoalSummaryVM["contributionPlan"] {
  if (!s.date || s.target === null || s.held >= s.target || s.date < fx.today) return [];
  const periods = budgetPeriodsUntil(fx.periods.current, s.date, "payPeriod", {
    payDay: fx.payDay,
  });
  const need = s.target - s.held;
  const each = Math.floor(need / periods.length);
  return periods.map((p, i) => ({
    period: rangeVM(fx, p),
    amount: Y(i === periods.length - 1 ? need - each * (periods.length - 1) : each),
  }));
}

function goalSummary(fx: Fixture, s: GoalSpec): GoalSummaryVM {
  const target = s.target;
  const remaining = target === null ? 0 : Math.max(0, target - s.held);
  return {
    id: s.id,
    name: s.name,
    targetAmount: target === null ? null : Y(target),
    targetDate: s.date,
    note: s.note,
    held: Y(s.held),
    progressPct: target ? Math.floor((s.held / target) * 100) : null,
    remainingToTarget: Y(remaining),
    achieved: target !== null && s.held >= target,
    overdueShortfall: s.date && s.date < fx.today && remaining > 0 ? Y(remaining) : null,
    archived: s.archived,
    contributionPlan: contributionPlan(fx, s),
  };
}

/** `getGoalsList()`; `filter` theo URL (`?loc=da-luu-tru`). */
export function fixtureGoalsListVM(fx: Fixture, filter: "active" | "archived" = "active"): GoalsListVM {
  const all = goalSpecs(fx).map((s) => goalSummary(fx, s));
  const goals = all.filter((g) => g.archived === (filter === "archived"));
  return {
    filter,
    goals,
    totalHeld: Y(all.filter((g) => !g.archived).reduce((s, g) => s + g.held, 0)),
  };
}

/** "Còn tiêu được đến kỳ lương" dùng cho xem trước nạp/rút. */
function availableUntilPayday(fx: Fixture): Yen {
  return fixtureCashflowVM(fx).availableUntilPayday;
}

export function fixtureGoalDetailVM(fx: Fixture, goalId: string): GoalDetailVM | null {
  const spec = goalSpecs(fx).find((g) => g.id === goalId);
  if (!spec) return null;
  const goal = goalSummary(fx, spec);
  const p = (r: DateRange) => rangeVM(fx, r);
  const history: GoalLedgerEntryVM[] = [];
  if (spec.held > 0) {
    const first = Math.round(spec.held * 0.6);
    const parts: Omit<GoalLedgerEntryVM, "heldAfter">[] = [
      {
        id: `${goalId}_h1`,
        kind: "hold",
        amount: Y(first),
        period: p(fx.periods.previous),
        category: null,
        reason: "Nạp từ Chưa phân bổ",
        movementId: `mv_${goalId}_1`,
        transactionId: null,
        createdAt: stamp(fx, -30),
      },
      {
        id: `${goalId}_r1`,
        kind: "rollover",
        amount: Y(spec.held - first + 5_000),
        period: p(fx.periods.previous),
        category: fixtureCategoryRef(fx, FX.categories.shopping),
        reason: "Chuyển dư cuối kỳ",
        movementId: `mv_${goalId}_2`,
        transactionId: null,
        createdAt: stamp(fx, -19),
      },
      {
        id: `${goalId}_s1`,
        kind: "spending",
        amount: Y(-5_000),
        period: p(fx.periods.current),
        category: null,
        reason: "Chi bằng tiền quỹ",
        movementId: null,
        transactionId: null,
        createdAt: stamp(fx, -1),
      },
    ];
    let acc = 0;
    for (const e of parts) {
      acc += e.amount;
      history.push({ ...e, heldAfter: Y(acc) });
    }
    history.reverse();
  }
  return {
    goal,
    history,
    rolloverSourceCategories:
      goalId === FX2.goals.travel ? [fixtureCategoryRef(fx, FX.categories.shopping)] : [],
    availableUntilPayday: availableUntilPayday(fx),
  };
}

/** Kết quả xem trước nạp/rút (`dryRun`). */
export function fixtureGoalMovement(
  fx: Fixture,
  goalId: string,
  delta: number,
): GoalMovementResult | null {
  const detail = fixtureGoalDetailVM(fx, goalId);
  if (!detail) return null;
  const before = detail.availableUntilPayday;
  return {
    goal: { ...detail.goal, held: Y(detail.goal.held + delta) },
    heldBefore: detail.goal.held,
    heldAfter: Y(detail.goal.held + delta),
    availableBefore: before,
    availableAfter: Y(before - delta),
    movementId: null,
  };
}

// ---------------------------------------------------------------------------
// Phương pháp ngân sách
// ---------------------------------------------------------------------------

function budgetPeriodRef(fx: Fixture, periodStart?: LocalDate): BudgetPeriodRefVM {
  return fixtureBudgetPeriodVM(fx, periodStart ?? fx.today).period;
}

export function fixtureIncomeBasis(fx: Fixture, periodStart?: LocalDate): IncomeBasisVM {
  const period = payPeriodContaining(periodStart ?? fx.today, fx.payDay);
  const actual = fx.transactions.filter(
    (t) =>
      t.deletedAt === null &&
      t.type === "income" &&
      t.date >= period.start &&
      t.date < period.endExclusive &&
      (t.note ?? "").includes("Lương"),
  );
  if (actual.length > 0) {
    return {
      amount: Y(actual.reduce((s, t) => s + t.amount, 0)),
      source: "actual",
      label: "Theo lương đã nhận",
    };
  }
  return { amount: Y(280_000), source: "planned", label: "Dự kiến từ lương chưa nhận" };
}

/** Cấu hình mặc định: Trích quỹ trước + Phong bì đang bật. */
export function fixtureBudgetMethodConfigs(fx: Fixture): BudgetMethodConfigVM[] {
  const ts = stamp(fx, -10);
  return [
    {
      method: "pay_yourself_first",
      enabled: true,
      updatedAt: ts,
      config: {
        method: "pay_yourself_first",
        params: {
          version: 1,
          basis: "income",
          funds: [
            { goalId: FX2.goals.emergency, amount: Y(30_000) },
            { goalId: FX2.goals.travel, amount: Y(20_000) },
          ],
        },
      },
    },
    {
      method: "envelope",
      enabled: true,
      updatedAt: ts,
      config: {
        method: "envelope",
        params: {
          version: 1,
          envelopes: [
            { categoryId: FX.categories.dining, limit: Y(28_000) },
            { categoryId: FX.categories.groceries, limit: null },
          ],
        },
      },
    },
    {
      method: "zero_based",
      enabled: false,
      updatedAt: null,
      config: { method: "zero_based", params: { version: 1 } },
    },
    {
      method: "sinking_fund",
      enabled: false,
      updatedAt: null,
      config: {
        method: "sinking_fund",
        params: { version: 1, goalIds: [FX2.goals.emergency] },
      },
    },
    {
      method: "fifty_thirty_twenty",
      enabled: false,
      updatedAt: null,
      config: {
        method: "fifty_thirty_twenty",
        params: {
          version: 1,
          ratios: { needs: 50, wants: 30, savings: 20 },
          assignments: [
            { target: { kind: "category", categoryId: FX.categories.rent }, group: "needs" },
            { target: { kind: "category", categoryId: FX.categories.groceries }, group: "needs" },
            { target: { kind: "category", categoryId: FX.categories.dining }, group: "wants" },
            { target: { kind: "goal", goalId: FX2.goals.emergency }, group: "savings" },
          ],
          distribute: "none",
        },
      },
    },
    {
      method: "kakeibo",
      enabled: false,
      updatedAt: null,
      config: { method: "kakeibo", params: { version: 1, remindOnClose: true } },
    },
  ];
}

function planningState(fx: Fixture, periodStart?: LocalDate): PlanningBudgetState {
  const vm = fixtureBudgetPeriodVM(fx, periodStart ?? fx.today);
  const income = fixtureIncomeBasis(fx, periodStart);
  const goals = goalSpecs(fx).filter((g) => !g.archived);
  return {
    period: { start: vm.period.start, endExclusive: vm.period.endExclusive },
    periodStatus: vm.period.status === "not_created" ? "not_created" : vm.period.status === "closed" ? "closed" : "open",
    income: { amount: income.amount, source: income.source },
    otherUnassigned: Y(0),
    categories: vm.lines.map((l) => ({
      categoryId: l.category.id,
      base: l.base,
      spent: l.spent,
      remaining: l.remaining,
    })),
    goals: goals.map((g) => ({
      goalId: g.id,
      heldThisPeriod: Y(g.id === FX2.goals.emergency ? 10_000 : 0),
      totalHeld: Y(g.held),
      target: g.target === null ? null : Y(g.target),
      dueDate: g.date,
    })),
  };
}

/** `previewBudgetTemplate`: gộp các phương pháp bằng domain thuần (không ghi). */
export function fixtureTemplatePreview(
  fx: Fixture,
  input: PreviewBudgetTemplateData,
): TemplatePreviewVM {
  const state = planningState(fx, input.periodStart);
  const saved = fixtureBudgetMethodConfigs(fx).map((c) => c.config);
  const configFor = <M extends (typeof saved)[number]["method"]>(m: M) =>
    (input.configs?.find((c) => c.method === m) ?? saved.find((c) => c.method === m)) as Extract<
      (typeof saved)[number],
      { method: M }
    >;
  const previews: MethodPreview[] = [];
  for (const m of input.methods) {
    switch (m) {
      case "envelope":
        previews.push(previewEnvelope(state, configFor("envelope").params));
        break;
      case "zero_based":
        previews.push(previewZeroBased(state, configFor("zero_based").params));
        break;
      case "pay_yourself_first":
        previews.push(previewPayYourselfFirst(state, configFor("pay_yourself_first").params));
        break;
      case "sinking_fund": {
        const ids = configFor("sinking_fund").params.goalIds;
        previews.push(
          previewSinkingFunds(state, {
            funds: ids
              .map((id) => state.goals.find((g) => g.goalId === id))
              .filter((g) => g !== undefined)
              .map((g) => ({
                goalId: g.goalId,
                periods: g.dueDate
                  ? budgetPeriodsUntil(state.period, g.dueDate, "payPeriod", { payDay: fx.payDay })
                  : [],
              })),
          }),
        );
        break;
      }
      case "fifty_thirty_twenty":
        previews.push(previewFiftyThirtyTwenty(state, configFor("fifty_thirty_twenty").params));
        break;
      case "kakeibo":
        previews.push({ method: "kakeibo", proposals: [], issues: [], details: {} });
        break;
    }
  }
  const plan = combineBudgetPreviews(state, previews, input.resolutions);
  const catById = new Map(fx.categories.map((c) => [c.id, c]));
  const goalById = new Map(goalSpecs(fx).map((g) => [g.id, g]));
  const rows: TemplatePreviewRowVM[] = plan.rows.map((r) => ({
    key: r.key,
    kind: r.kind,
    category:
      r.target.kind === "category" && catById.has(r.target.categoryId)
        ? fixtureCategoryRef(fx, r.target.categoryId)
        : null,
    goal:
      r.target.kind === "goal"
        ? { id: r.target.goalId, name: goalById.get(r.target.goalId)?.name ?? r.target.goalId }
        : null,
    before: r.before,
    after: r.after,
    delta: r.delta,
    status: r.status,
    contributors: r.contributors,
  }));
  const income = fixtureIncomeBasis(fx, input.periodStart);
  const hashSource = JSON.stringify([input.periodStart, input.methods, input.resolutions, rows.map((r) => [r.key, r.after])]);
  let h = 0;
  for (let i = 0; i < hashSource.length; i++) h = (h * 31 + hashSource.charCodeAt(i)) | 0;
  return {
    period: budgetPeriodRef(fx, input.periodStart),
    requiresPeriodCreation: plan.requiresPeriodCreation,
    income,
    unassignedBefore: plan.unassignedBefore,
    unassignedAfter: plan.unassignedAfter,
    rows,
    changedCount: plan.changedCount,
    conflictCount: rows.filter((r) => r.status === "conflict").length,
    canApply: plan.canApply,
    issues: plan.issues.map((i) => ({
      code: i.code,
      message: i.message,
      method: (previews.find((p) => p.method === i.path)?.method ?? null) as TemplatePreviewVM["issues"][number]["method"],
    })),
    methodDetails: previews.map((p) => ({ method: p.method, details: p.details })),
    previewHash: `fxpreview-${(h >>> 0).toString(16).padStart(8, "0")}-${input.methods.length}`,
  };
}

// ---------------------------------------------------------------------------
// Kakeibo
// ---------------------------------------------------------------------------

export function fixtureKakeiboVM(fx: Fixture, periodStart?: LocalDate): KakeiboReflectionVM {
  const vm = fixtureBudgetPeriodVM(fx, periodStart ?? fx.today);
  const income = fixtureIncomeBasis(fx, vm.period.start);
  const isCurrent = vm.period.start === fx.periods.current.start;
  const prompts = [
    ["available", "Tôi có bao nhiêu tiền trong kỳ?"],
    ["save", "Tôi muốn để dành bao nhiêu?"],
    ["spent_on", "Tôi đã dùng tiền vào đâu?"],
    ["change_next", "Tôi muốn thay đổi điều gì ở kỳ sau?"],
  ] as const;
  const answers: Record<string, string> = isCurrent
    ? { available: "Lương 280.000 yên, chưa có thu thêm.", spent_on: "Ăn ngoài nhiều hơn dự định." }
    : {};
  return {
    period: vm.period,
    questions: prompts.map(([id, prompt]) => ({ id, prompt, answer: answers[id] ?? "" })),
    closingNote: isCurrent ? "Thử nấu cơm ở nhà ba buổi mỗi tuần." : "",
    status: isCurrent ? "draft" : null,
    savingsTarget: isCurrent ? Y(30_000) : null,
    figures: {
      income: income.amount,
      spent: vm.totals.spent,
      saved: Y(isCurrent ? 10_000 : 0),
    },
    updatedAt: isCurrent ? stamp(fx, -2) : null,
    lastEditedOn: isCurrent ? addDays(fx.today, -2) : null,
  };
}

// ---------------------------------------------------------------------------
// Nếu mua món này?
// ---------------------------------------------------------------------------

/** `simulatePurchase`: domain thuần trên dự báo và ngân sách fixture, không ghi gì. */
export function fixturePurchaseSimulation(
  fx: Fixture,
  input: SimulatePurchaseData,
): PurchaseSimulationVM {
  const cf = fixtureCashflowVM(fx);
  const forecast = cf.series.filter((p) => p.kind === "forecast");
  const periods = [fx.today, fx.periods.next.start].map((d) => fixtureBudgetPeriodVM(fx, d));
  const isCard = input.method.kind === "card";
  const hasSchedule = isCard && input.method.kind === "card" && input.method.cardAccountId === FX.accounts.card;
  const sim = simulatePurchase(
    {
      today: fx.today,
      nextPayday: cf.nextPayday,
      forecast: forecast.map((p) => ({ date: p.date, balance: p.balance })),
      availableUntilPayday: cf.availableUntilPayday,
      budgetPeriods: periods.map((p) => ({
        range: { start: p.period.start, endExclusive: p.period.endExclusive },
        source: p.isPreview ? "default_preview" : "stored",
        lines: p.lines.map((l) => ({
          categoryId: l.category.id,
          adjustedLimit: l.adjustedLimit,
          spent: l.spent,
          remaining: l.remaining,
        })),
      })),
    },
    {
      label: input.label,
      amount: Y(input.amount),
      date: input.date,
      categoryId: input.categoryId,
      method:
        input.method.kind === "cash"
          ? { kind: "cash", accountId: input.method.accountId }
          : {
              kind: "card",
              cardAccountId: input.method.cardAccountId,
              schedule: hasSchedule ? cardScheduleVersions(fx) : null,
              paymentDate: input.method.paymentDate ?? null,
            },
    },
  );
  const budgetPeriod =
    sim.budget.status === "ok"
      ? periods.find((p) => p.period.start === (sim.budget as { period: DateRange }).period.start)
      : undefined;
  const afterByDate = new Map(sim.afterForecast.map((p) => [p.date, p.balance]));
  const hashSource = JSON.stringify(input);
  let h = 7;
  for (let i = 0; i < hashSource.length; i++) h = (h * 33 + hashSource.charCodeAt(i)) | 0;
  return {
    budget:
      sim.budget.status === "ok" && budgetPeriod
        ? {
            period: budgetPeriod.period,
            isPreview: sim.budget.source === "default_preview",
            category: fixtureCategoryRef(fx, input.categoryId),
            adjustedLimit: sim.budget.after.adjustedLimit,
            spentBefore: sim.budget.before.spent,
            spentAfter: sim.budget.after.spent,
            remainingBefore: sim.budget.before.remaining,
            remainingAfter: sim.budget.after.remaining,
            overBudgetAfter: sim.budget.overBudgetAfter,
          }
        : null,
    outflowDate: sim.outflowDate,
    cardStatementKey: sim.statement?.key ?? null,
    availableBefore: sim.availableUntilPayday.before,
    availableAfter: sim.availableUntilPayday.after,
    lowestBefore: sim.lowest?.before ?? null,
    lowestAfter: sim.lowest?.after ?? null,
    firstNegative: sim.firstNegative,
    shortfallAfter:
      sim.lowest && sim.lowest.after.balance < 0
        ? { amount: Y(-sim.lowest.after.balance), date: sim.lowest.after.date }
        : null,
    outsideHorizon: sim.outsideHorizon,
    gaps: sim.gaps,
    seriesBefore: forecast,
    seriesAfter: forecast.map((p) => ({ ...p, balance: Y(afterByDate.get(p.date) ?? p.balance) })),
    simulationHash: `fxsim-${(h >>> 0).toString(16).padStart(8, "0")}-${input.amount}`,
  };
}

/** Các khoản kế hoạch đang mở trong fixture (để test). */
export function fixtureOpenPlanned(fx: Fixture): PlannedItemRef[] {
  return fx.plannedItems.filter((p) => p.status === "planned").map((p) => fixturePlannedRef(fx, p));
}
