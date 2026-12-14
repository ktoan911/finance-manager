/**
 * Phương pháp ngân sách (Đợt 2): cấu hình, thu nhập cơ sở (D13.2), xem trước và áp dụng mẫu.
 *
 * - Một bộ phân bổ chung (D6): hạn mức cơ bản (`budget_allocations`) + giữ quỹ (`goal_hold`/
 *   `goal_release`). Dòng "Chưa phân bổ" tính theo `templateState` (src/domain/budget/template.ts).
 * - Áp dụng idempotent theo `budget_template_applications.idempotency_key` (UNIQUE); mỗi danh mục/
 *   quỹ một dòng mỗi lần áp dụng (index một phần UNIQUE) ⇒ mỗi đồng chỉ rời Chưa phân bổ một lần.
 * - `previewHash` băm trạng thái + bản gộp; dữ liệu đổi giữa xem trước và áp dụng → CONFLICT.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lt, ne } from "drizzle-orm";
import {
  budgetMethodConfigSchema,
  type BudgetMethod,
  type BudgetMethodConfigData,
  type BudgetMethodConfigVM,
  type IncomeBasisVM,
  type TemplateApplicationResult,
  type TemplatePreviewRowVM,
  type TemplatePreviewVM,
} from "@/contracts/wave2";
import * as s from "@/db/schema";
import * as p from "@/db/planning-schema";
import {
  defaultMethodConfig,
  goalBalances,
  goalNetForPeriod,
  runBudgetTemplate,
  templateState,
  type TemplateMethodConfig,
  type TemplateRun,
} from "@/domain/budget";
import { salaryArrivalDate, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Yen } from "@/domain/money";
import {
  budgetPeriodsUntil,
  PlanningInputError,
  resolveIncomeBase,
  type BudgetMethodId,
  type ConflictResolution,
  type IncomeBase,
  type IncomeItem,
  type PlanningBudgetState,
} from "@/domain/planning";
import type { Executor } from "./executor";
import { assertCanRelease, insertGoalMovement, loadGoalSpendings } from "./goals";
import { ensurePeriodContaining } from "./periods";
import { DEFAULT_SETTINGS, readSettings } from "./settings";
import {
  budgetPeriodRefVM,
  categoryRef,
  computeBudget,
  goalRef,
  loadDataSet,
  budgetSpan,
  cashflowSpan,
  coverRanges,
  resolveNextPeriod,
  resolvePeriod,
  type DataSet,
  type ResolvedPeriod,
} from "./views";

// ---------------------------------------------------------------------------
// Thu nhập cơ sở (D13.2)
// ---------------------------------------------------------------------------

export interface IncomeBasis extends IncomeBase {
  items: IncomeItem[];
}

const INCOME_LABEL: Record<IncomeBase["source"], string> = {
  actual: "Theo lương đã nhận",
  planned: "Dự kiến từ lương chưa nhận",
  mixed: "Một phần dự kiến từ lương chưa nhận",
  none: "Chưa có lương thực nhận trong kỳ này",
};

export function incomeBasisVM(b: IncomeBase & { items?: readonly IncomeItem[] }): IncomeBasisVM {
  const vm: IncomeBasisVM = { amount: b.amount, source: b.source, label: INCOME_LABEL[b.source] };
  if (b.items) {
    // UI2-6: tách "Đã nhận" (đã khớp/ghi thật) và "Dự kiến từ lương chưa nhận".
    let received = 0;
    let expected = 0;
    for (const i of b.items) {
      if (i.actualAmount !== null) received += i.actualAmount;
      else expected += i.plannedAmount;
    }
    vm.received = yen(received);
    vm.expected = yen(expected);
  }
  return vm;
}

/**
 * Thu nhập thực nhận của kỳ `range` (D13.2):
 * 1. Có lịch lương (`recurring_rules.kind = salary`) sinh khoản kế hoạch trong kỳ → chỉ dùng các
 *    khoản đó (chưa hủy): đã khớp dùng số giao dịch thật, chưa khớp dùng số kế hoạch.
 * 2. Không có lịch lương → giao dịch `income` đã ghi trong kỳ mà chưa khớp kế hoạch nào (số thực
 *    tế) + khoản kế hoạch thu trong kỳ đã xác nhận hoặc đã khớp (cùng quy tắc như trên). Khoản
 *    thu chưa xác nhận không tính (giống D7).
 */
export async function loadIncomeBasis(ex: Executor, rangeIn: DateRange): Promise<IncomeBasis> {
  // #33/D28: lương trả sớm (mốc kỳ rơi vào ngày nghỉ) vẫn thuộc kỳ mới. Ở chế độ kỳ lương, cửa sổ
  // thu nhập là [ngày tiền về của mốc đầu, ngày tiền về của mốc cuối); ranh giới kỳ không đổi.
  const settings = await readSettings(ex);
  const shift =
    (settings?.paydayEarly ?? DEFAULT_SETTINGS.paydayEarly) &&
    (settings?.budgetMode ?? DEFAULT_SETTINGS.budgetMode) === "pay_period";
  const range: DateRange = shift
    ? {
        start: salaryArrivalDate(rangeIn.start, true),
        endExclusive: salaryArrivalDate(rangeIn.endExclusive, true),
      }
    : rangeIn;
  const planned = await ex
    .select({ item: s.plannedItems, ruleKind: p.recurringRules.kind })
    .from(s.plannedItems)
    .leftJoin(p.recurringOccurrences, eq(p.recurringOccurrences.plannedItemId, s.plannedItems.id))
    .leftJoin(p.recurringRules, eq(p.recurringRules.id, p.recurringOccurrences.ruleId))
    .where(
      and(
        eq(s.plannedItems.direction, "in"),
        ne(s.plannedItems.status, "cancelled"),
        gte(s.plannedItems.date, range.start),
        lt(s.plannedItems.date, range.endExclusive),
      ),
    )
    .orderBy(asc(s.plannedItems.date), asc(s.plannedItems.id));
  const incomes = await ex
    .select({ id: s.transactions.id, amount: s.transactions.amount })
    .from(s.transactions)
    .where(
      and(
        eq(s.transactions.type, "income"),
        isNull(s.transactions.deletedAt),
        gte(s.transactions.date, range.start),
        lt(s.transactions.date, range.endExclusive),
      ),
    )
    .orderBy(asc(s.transactions.date), asc(s.transactions.id));

  const salary = planned.filter((r) => r.ruleKind === "salary");
  const chosen =
    salary.length > 0
      ? salary
      : planned.filter((r) => r.item.confirmed || r.item.status === "matched");
  const matchedIds = new Set(
    planned
      .filter((r) => r.item.status === "matched" && r.item.matchedTransactionId)
      .map((r) => r.item.matchedTransactionId!),
  );
  const missing = [...matchedIds].filter((id) => !incomes.some((t) => t.id === id));
  const matchedTxs = missing.length
    ? await ex
        .select({ id: s.transactions.id, amount: s.transactions.amount })
        .from(s.transactions)
        .where(and(inArray(s.transactions.id, missing), isNull(s.transactions.deletedAt)))
    : [];
  const amountById = new Map([...incomes, ...matchedTxs].map((t) => [t.id, t.amount]));

  const items: IncomeItem[] = chosen.map(({ item }) => {
    const actual =
      item.status === "matched" && item.matchedTransactionId
        ? amountById.get(item.matchedTransactionId)
        : undefined;
    return {
      id: item.id,
      plannedAmount: yen(item.amount),
      actualAmount: actual === undefined ? null : yen(actual),
    };
  });
  if (salary.length === 0) {
    for (const t of incomes) {
      if (matchedIds.has(t.id)) continue;
      items.push({ id: t.id, plannedAmount: yen(t.amount), actualAmount: yen(t.amount) });
    }
  }
  return { ...resolveIncomeBase(items), items };
}

// ---------------------------------------------------------------------------
// Cấu hình
// ---------------------------------------------------------------------------

export async function loadMethodConfigs(
  ex: Executor,
): Promise<
  Map<BudgetMethod, { row: p.BudgetMethodConfigRow; config: BudgetMethodConfigData | null }>
> {
  const rows = await ex.select().from(p.budgetMethodConfigs);
  const out = new Map<
    BudgetMethod,
    { row: p.BudgetMethodConfigRow; config: BudgetMethodConfigData | null }
  >();
  for (const row of rows) {
    let config: BudgetMethodConfigData | null = null;
    try {
      const parsed = budgetMethodConfigSchema.safeParse({
        method: row.method,
        params: JSON.parse(row.params),
      });
      if (parsed.success) config = parsed.data;
    } catch {
      config = null;
    }
    out.set(row.method, { row, config });
  }
  return out;
}

export async function saveMethodConfig(
  ex: Executor,
  config: BudgetMethodConfigData,
  enabled: boolean,
): Promise<p.BudgetMethodConfigRow> {
  const params = JSON.stringify(config.params);
  const [row] = await ex
    .insert(p.budgetMethodConfigs)
    .values({ method: config.method, enabled, params })
    .onConflictDoUpdate({
      target: p.budgetMethodConfigs.method,
      set: { enabled, params, updatedAt: Date.now() },
    })
    .returning();
  return row!;
}

export function configVM(
  method: BudgetMethod,
  stored: { row: p.BudgetMethodConfigRow; config: BudgetMethodConfigData | null } | undefined,
  state: PlanningBudgetState,
): BudgetMethodConfigVM {
  const fallback = toContractConfig(defaultConfigFor(method, state));
  return {
    method,
    enabled: stored?.row.enabled ?? false,
    config: stored?.config ?? fallback,
    updatedAt: stored?.row.updatedAt ?? null,
  };
}

const defaultConfigFor = (method: BudgetMethod, state: PlanningBudgetState) =>
  defaultMethodConfig(method, state);

/** Cấu hình domain → dạng contract (thêm `version`). */
function toContractConfig(cfg: TemplateMethodConfig): BudgetMethodConfigData {
  return budgetMethodConfigSchema.parse({
    method: cfg.method,
    params: { version: 1, ...cfg.params },
  });
}

/** Cấu hình contract → domain (bỏ `version`). */
export function toDomainConfig(cfg: BudgetMethodConfigData): TemplateMethodConfig {
  const { version: _version, ...params } = cfg.params as { version: number } & Record<
    string,
    unknown
  >;
  return { method: cfg.method, params } as TemplateMethodConfig;
}

// ---------------------------------------------------------------------------
// Ngữ cảnh kỳ cho các phương pháp
// ---------------------------------------------------------------------------

export interface TemplateContext {
  ds: DataSet;
  period: ResolvedPeriod;
  range: DateRange;
  income: IncomeBasis;
  state: PlanningBudgetState;
  goalPeriods: Map<string, DateRange[]>;
}

/**
 * Kỳ từ kỳ `from` tới kỳ chứa `due` (bao gồm) theo D4c (W2-5): kỳ đã lưu nếu có, nếu không thì
 * lịch lương có hiệu lực (`resolveNextPeriod`), kể cả kỳ chuyển tiếp.
 */
export function periodsUntil(ds: DataSet, from: ResolvedPeriod, due: LocalDate): DateRange[] {
  const resolved = new Map<string, ResolvedPeriod>([[from.shape.start, from]]);
  const toRange = (r: ResolvedPeriod): DateRange => ({
    start: r.shape.start,
    endExclusive: r.shape.endExclusive,
  });
  try {
    return budgetPeriodsUntil(toRange(from), due, (range) => {
      const cur = resolved.get(range.start)!;
      const nxt = resolveNextPeriod(ds, cur);
      resolved.set(nxt.shape.start, nxt);
      return toRange(nxt);
    });
  } catch (error) {
    if (error instanceof PlanningInputError)
      throw new DomainError("VALIDATION", "Hạn mục tiêu quá xa");
    throw error;
  }
}

/** Dựng trạng thái kỳ chứa `anchor` (kỳ đã lưu hoặc xem trước D6a). Không ghi gì. */
export async function loadTemplateContext(
  ex: Executor,
  anchor: LocalDate,
  dsIn?: DataSet,
): Promise<TemplateContext> {
  // BE-3: kỳ của ngày neo (và kỳ kế) + từ ngày neo tới hết tầm dự báo ("còn tiêu được").
  const ds =
    dsIn ??
    (await loadDataSet(ex, anchor, (c) =>
      coverRanges([budgetSpan(c, anchor)], cashflowSpan(c, anchor)),
    ));
  const period = resolvePeriod(ds, anchor);
  const range = { start: period.shape.start, endExclusive: period.shape.endExclusive };
  const computation = computeBudget(ds, period);
  const income = await loadIncomeBasis(ex, range);
  const activeGoals = ds.goals.filter((g) => g.archivedAt === null);
  const spendings = await loadGoalSpendings(ex);
  const balances = goalBalances(ds.movements, spendings);
  const net = period.row ? goalNetForPeriod(period.row.id, ds.movements) : new Map<string, Yen>();
  const state = templateState({
    period: range,
    periodStatus: period.row ? period.row.status : "not_created",
    income,
    computation,
    currency: ds.settings.currency,
    goals: activeGoals.map((g) => ({
      goalId: g.id,
      targetAmount: g.targetAmount === null ? null : yen(g.targetAmount),
      targetDate: (g.targetDate as LocalDate | null) ?? null,
      totalHeld: balances.get(g.id)?.held ?? yen(0),
      netThisPeriod: net.get(g.id) ?? yen(0),
    })),
  });
  const goalPeriods = new Map<string, DateRange[]>();
  for (const g of activeGoals) {
    if (g.targetDate) goalPeriods.set(g.id, periodsUntil(ds, period, g.targetDate as LocalDate));
  }
  return { ds, period, range, income, state, goalPeriods };
}

// ---------------------------------------------------------------------------
// Xem trước
// ---------------------------------------------------------------------------

export interface TemplateRequest {
  periodStart: LocalDate;
  methods: readonly BudgetMethodId[];
  configs?: readonly BudgetMethodConfigData[];
  resolutions: Readonly<Record<string, ConflictResolution>>;
}

export interface TemplateEvaluation {
  ctx: TemplateContext;
  run: TemplateRun;
  previewHash: string;
}

function hashOf(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Chạy xem trước trên ngữ cảnh đã dựng. Không ghi gì. */
export async function evaluateTemplate(
  ex: Executor,
  req: TemplateRequest,
  ctxIn?: TemplateContext,
): Promise<TemplateEvaluation> {
  const ctx = ctxIn ?? (await loadTemplateContext(ex, req.periodStart));
  const stored = await loadMethodConfigs(ex);
  const configs = new Map<BudgetMethodId, TemplateMethodConfig>();
  for (const m of req.methods) {
    const trial = req.configs?.find((c) => c.method === m);
    const cfg = trial ?? stored.get(m)?.config ?? null;
    if (cfg) configs.set(m, toDomainConfig(cfg));
  }
  const run = runBudgetTemplate({
    state: ctx.state,
    methods: req.methods,
    configs,
    resolutions: req.resolutions,
    goalPeriods: ctx.goalPeriods,
  });
  const previewHash = hashOf({
    period: ctx.range,
    status: ctx.state.periodStatus,
    methods: req.methods,
    configs: [...configs.entries()],
    resolutions: req.resolutions,
    income: { amount: ctx.income.amount, source: ctx.income.source },
    categories: ctx.state.categories.map((c) => [c.categoryId, c.base]),
    goals: ctx.state.goals.map((g) => [g.goalId, g.heldThisPeriod, g.totalHeld]),
    unassigned: run.plan.unassignedBefore,
    rows: run.plan.rows.map((r) => [r.key, r.before, r.after, r.status]),
  });
  return { ctx, run, previewHash };
}

export function templatePreviewVM(ev: TemplateEvaluation, today: LocalDate): TemplatePreviewVM {
  const { ctx, run } = ev;
  const ds = ctx.ds;
  const rows: TemplatePreviewRowVM[] = run.plan.rows.map((r) => {
    const cat = r.target.kind === "category" ? ds.categoryById.get(r.target.categoryId) : undefined;
    const goal = r.target.kind === "goal" ? ds.goalById.get(r.target.goalId) : undefined;
    return {
      key: r.key,
      kind: r.kind,
      category: cat ? categoryRef(cat) : null,
      goal: goal ? goalRef(goal) : null,
      before: r.before,
      after: r.after,
      delta: r.delta,
      status: r.status,
      contributors: r.contributors,
    };
  });
  const issues: TemplatePreviewVM["issues"] = [];
  for (const pv of run.previews) {
    for (const i of pv.issues) issues.push({ code: i.code, message: i.message, method: pv.method });
  }
  for (const i of run.plan.issues) {
    if (i.code !== "method_issue") issues.push({ code: i.code, message: i.message, method: null });
  }
  return {
    period: budgetPeriodRefVM(ds, ctx.period, today),
    requiresPeriodCreation: run.plan.requiresPeriodCreation,
    income: incomeBasisVM(ctx.income),
    unassignedBefore: run.plan.unassignedBefore,
    unassignedAfter: run.plan.unassignedAfter,
    rows,
    changedCount: run.plan.changedCount,
    conflictCount: run.plan.rows.filter((r) => r.status === "conflict").length,
    canApply: run.plan.canApply,
    issues,
    methodDetails: run.previews.map((pv) => ({ method: pv.method, details: pv.details })),
    previewHash: ev.previewHash,
  };
}

// ---------------------------------------------------------------------------
// Áp dụng
// ---------------------------------------------------------------------------

/** Ném khi một tiến trình khác vừa chèn cùng khóa: rollback rồi đọc lại bản gốc. */
export class TemplateReplay extends Error {
  constructor(readonly applicationId: string) {
    super("template replay");
    this.name = "TemplateReplay";
  }
}

export async function applicationResult(
  ex: Executor,
  where: { id: string } | { idempotencyKey: string },
): Promise<TemplateApplicationResult | null> {
  const row = await ex
    .select({ app: p.budgetTemplateApplications, period: s.budgetPeriods })
    .from(p.budgetTemplateApplications)
    .innerJoin(s.budgetPeriods, eq(s.budgetPeriods.id, p.budgetTemplateApplications.periodId))
    .where(
      "id" in where
        ? eq(p.budgetTemplateApplications.id, where.id)
        : eq(p.budgetTemplateApplications.idempotencyKey, where.idempotencyKey),
    )
    .get();
  if (!row) return null;
  const items = await ex
    .select({
      before: p.budgetTemplateApplicationItems.beforeAmount,
      after: p.budgetTemplateApplicationItems.afterAmount,
    })
    .from(p.budgetTemplateApplicationItems)
    .where(eq(p.budgetTemplateApplicationItems.applicationId, row.app.id));
  return {
    applicationId: row.app.id,
    periodId: row.period.id,
    periodStart: row.period.start as LocalDate,
    appliedAt: row.app.appliedAt,
    changedCount: items.filter((i) => i.before !== i.after).length,
    unassignedAfter: yen(row.app.unassignedAfter),
  };
}

const sameRows = (a: TemplateRun, b: TemplateRun) =>
  JSON.stringify(a.plan.rows.map((r) => [r.key, r.after])) ===
    JSON.stringify(b.plan.rows.map((r) => [r.key, r.after])) &&
  a.plan.unassignedAfter === b.plan.unassignedAfter;

/**
 * Áp dụng đúng bản xem trước (gọi trong `withWriteTransaction`). Gửi lại cùng khóa → bản gốc
 * (`replayed`). Kỳ đã chốt → PERIOD_CLOSED. Hash lệch / dữ liệu đổi → CONFLICT. Còn xung đột
 * hoặc vượt nguồn → VALIDATION.
 */
export async function applyTemplate(
  ex: Executor,
  req: TemplateRequest & { idempotencyKey: string; previewHash: string },
): Promise<{ result: TemplateApplicationResult; replayed: boolean }> {
  const existing = await applicationResult(ex, { idempotencyKey: req.idempotencyKey });
  if (existing) return { result: existing, replayed: true };

  let ev = await evaluateTemplate(ex, req);
  if (ev.ctx.state.periodStatus === "closed")
    throw new DomainError(
      "PERIOD_CLOSED",
      "Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh có lý do.",
    );
  if (ev.previewHash !== req.previewHash)
    throw new DomainError("CONFLICT", "Nguồn tiền vừa đổi. Xem trước lại trước khi áp dụng.");
  if (!ev.run.plan.canApply) {
    const first = ev.run.plan.issues.find((i) => i.code !== "method_issue");
    throw new DomainError("VALIDATION", first?.message ?? "Chưa áp dụng được mẫu này.");
  }

  // Kỳ chưa tạo (D6a): tạo trong cùng transaction rồi tính lại trên kỳ thật.
  if (ev.ctx.state.periodStatus === "not_created") {
    await ensurePeriodContaining(ex, ev.ctx.range.start);
    const again = await evaluateTemplate(ex, req);
    if (!sameRows(ev.run, again.run) || !again.run.plan.canApply)
      throw new DomainError("CONFLICT", "Nguồn tiền vừa đổi. Xem trước lại trước khi áp dụng.");
    ev = again;
  }
  const periodRow = ev.ctx.period.row;
  if (!periodRow) throw new DomainError("CONFLICT", "Không tạo được kỳ ngân sách");

  const plan = ev.run.plan;
  const appliedAt = Date.now();
  const inserted = await ex
    .insert(p.budgetTemplateApplications)
    .values({
      periodId: periodRow.id,
      idempotencyKey: req.idempotencyKey,
      methods: JSON.stringify(req.methods),
      incomeBasisSource: ev.ctx.income.source,
      incomeBasisAmount: Math.max(0, ev.ctx.income.amount),
      unassignedBefore: plan.unassignedBefore,
      unassignedAfter: plan.unassignedAfter,
      previewHash: req.previewHash,
      appliedAt,
    })
    .onConflictDoNothing()
    .returning({ id: p.budgetTemplateApplications.id });
  const appId = inserted[0]?.id;
  if (!appId) {
    const other = await applicationResult(ex, { idempotencyKey: req.idempotencyKey });
    throw new TemplateReplay(other?.applicationId ?? "");
  }

  for (const r of plan.rows) {
    if (r.delta === 0) continue;
    const sourceMethod = chosenMethod(r, req.resolutions[r.key]);
    if (r.target.kind === "category") {
      await setBaseLimit(ex, periodRow.id, r.target.categoryId, r.after);
      await ex.insert(p.budgetTemplateApplicationItems).values({
        applicationId: appId,
        target: "base_limit",
        categoryId: r.target.categoryId,
        sourceMethod,
        beforeAmount: r.before,
        afterAmount: r.after,
      });
    } else {
      const goalId = r.target.goalId;
      const movementId = await writeGoalDelta(ex, {
        periodId: periodRow.id,
        goalId,
        delta: r.delta,
        idempotencyKey: `template:${req.idempotencyKey}:${goalId}`,
      });
      await ex.insert(p.budgetTemplateApplicationItems).values({
        applicationId: appId,
        target: "goal_hold",
        goalId,
        sourceMethod,
        beforeAmount: r.before,
        afterAmount: r.after,
        movementId,
      });
    }
  }
  const result = await applicationResult(ex, { id: appId });
  return { result: result!, replayed: false };
}

function chosenMethod(
  row: TemplateRun["plan"]["rows"][number],
  res: ConflictResolution | undefined,
): BudgetMethodId {
  if (res && "method" in res) return res.method;
  return (row.contributors.find((c) => c.amount === row.after) ?? row.contributors[0]!).method;
}

async function setBaseLimit(ex: Executor, periodId: string, categoryId: string, amount: number) {
  const cat = await ex.select().from(s.categories).where(eq(s.categories.id, categoryId)).get();
  if (!cat || cat.kind !== "expense")
    throw new DomainError("VALIDATION", "Chỉ danh mục chi mới có hạn mức");
  if (cat.archivedAt !== null) throw new DomainError("ARCHIVED", "Danh mục đã lưu trữ");
  await ex
    .insert(s.budgetAllocations)
    .values({ periodId, categoryId, amount })
    .onConflictDoUpdate({
      target: [s.budgetAllocations.periodId, s.budgetAllocations.categoryId],
      set: { amount, updatedAt: Date.now() },
    });
}

/** Ghi phần chênh giữ quỹ: dương = goal_hold từ Chưa phân bổ, âm = goal_release về Chưa phân bổ. */
async function writeGoalDelta(
  ex: Executor,
  w: { periodId: string; goalId: string; delta: number; idempotencyKey: string },
): Promise<string> {
  const goal = await ex.select().from(s.goals).where(eq(s.goals.id, w.goalId)).get();
  if (!goal) throw new DomainError("NOT_FOUND", "Không tìm thấy quỹ mục tiêu");
  if (goal.archivedAt !== null) throw new DomainError("ARCHIVED", "Quỹ đã lưu trữ");
  if (w.delta < 0) await assertCanRelease(ex, w.goalId, -w.delta);
  const res = await insertGoalMovement(ex, {
    kind: w.delta > 0 ? "goal_hold" : "goal_release",
    goalId: w.goalId,
    periodId: w.periodId,
    fromCategoryId: null,
    amount: Math.abs(w.delta),
    reason: "Áp dụng mẫu ngân sách",
    idempotencyKey: w.idempotencyKey,
  });
  return res.movementId;
}
