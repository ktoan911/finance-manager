/**
 * D25b: lưu trữ của tư vấn — cài đặt tự động, kế hoạch tháng (khoản đặc biệt), số muốn nạp quỹ
 * theo kỳ, nhật ký "AI đã làm". Không `server-only` để test dùng được.
 */
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  PERIOD_PLAN_AUTO_DAYS,
  PERIOD_PLAN_QUESTION,
  PERIOD_PLAN_QUESTION_NEXT,
  type AdvisorActionKind,
  type AdvisorActionVM,
  type AdvisorSettingsVM,
  type PeriodPlanStatus,
  type PeriodPlanVM,
} from "@/contracts/advisor";
import type { RolloverPolicy } from "@/contracts/enums";
import * as a from "@/db/advisor-schema";
import * as s from "@/db/schema";
import { goalNetForPeriod, type BudgetMovement } from "@/domain/budget";
import { addDays, type DateRange, type LocalDate } from "@/domain/dates";
import { yen, type Yen } from "@/domain/money";
import type { Executor } from "./executor";
import { categoryRef, rangeVM, type CoreData } from "./views";

// ---------------------------------------------------------------------------
// Cài đặt
// ---------------------------------------------------------------------------

export interface AdvisorSettings {
  autoEnabled: boolean;
  keepCarryCategoryIds: string[];
  updatedAt: number | null;
}

/** Không có dòng ⇒ mặc định tự động BẬT (yêu cầu chủ dự án). */
export async function loadAdvisorSettings(ex: Executor): Promise<AdvisorSettings> {
  const row = await ex.select().from(a.advisorSettings).where(eq(a.advisorSettings.id, 1)).get();
  if (!row) return { autoEnabled: true, keepCarryCategoryIds: [], updatedAt: null };
  let keep: string[] = [];
  try {
    const parsed = JSON.parse(row.keepCarryCategoryIds) as unknown;
    if (Array.isArray(parsed)) keep = parsed.filter((x): x is string => typeof x === "string");
  } catch {
    keep = [];
  }
  return { autoEnabled: row.autoEnabled, keepCarryCategoryIds: keep, updatedAt: row.updatedAt };
}

export async function saveAdvisorSettings(
  ex: Executor,
  patch: { autoEnabled?: boolean; keepCarryCategoryIds?: string[] },
): Promise<AdvisorSettings> {
  const cur = await loadAdvisorSettings(ex);
  const next = {
    autoEnabled: patch.autoEnabled ?? cur.autoEnabled,
    keepCarryCategoryIds: JSON.stringify(patch.keepCarryCategoryIds ?? cur.keepCarryCategoryIds),
    updatedAt: Date.now(),
  };
  await ex
    .insert(a.advisorSettings)
    .values({ id: 1, ...next })
    .onConflictDoUpdate({ target: a.advisorSettings.id, set: next });
  return loadAdvisorSettings(ex);
}

export const settingsVM = (x: AdvisorSettings): AdvisorSettingsVM => ({
  autoEnabled: x.autoEnabled,
  keepCarryCategoryIds: x.keepCarryCategoryIds,
  updatedAt: x.updatedAt,
});

/**
 * D25b: tự động bật ⇒ danh mục `carry` (trừ danh mục người dùng giữ) chốt kỳ như "chuyển vào
 * tiết kiệm" = về Chưa phân bổ kỳ kế. `return_unassigned`/`to_goal` giữ nguyên.
 */
export function effectivePolicy(
  category: { id: string; rolloverPolicy: RolloverPolicy },
  settings: Pick<AdvisorSettings, "autoEnabled" | "keepCarryCategoryIds">,
): RolloverPolicy {
  if (
    settings.autoEnabled &&
    category.rolloverPolicy === "carry" &&
    !settings.keepCarryCategoryIds.includes(category.id)
  )
    return "return_unassigned";
  return category.rolloverPolicy;
}

// ---------------------------------------------------------------------------
// Kế hoạch tháng (§3)
// ---------------------------------------------------------------------------

export interface PeriodPlanState {
  row: a.AdvisorPeriodPlanRow | null;
  items: a.AdvisorSpecialItemRow[];
}

export async function loadPeriodPlan(
  ex: Executor,
  periodStart: LocalDate,
): Promise<PeriodPlanState> {
  const [row, items] = await Promise.all([
    ex
      .select()
      .from(a.advisorPeriodPlans)
      .where(eq(a.advisorPeriodPlans.periodStart, periodStart))
      .get(),
    ex
      .select()
      .from(a.advisorSpecialItems)
      .where(eq(a.advisorSpecialItems.periodStart, periodStart))
      .orderBy(asc(a.advisorSpecialItems.sortOrder), asc(a.advisorSpecialItems.createdAt)),
  ]);
  return { row: row ?? null, items };
}

export function periodPlanStatus(state: PeriodPlanState): PeriodPlanStatus {
  return state.row?.status ?? "unanswered";
}

export function periodPlanVM(
  core: CoreData,
  range: DateRange,
  state: PeriodPlanState,
  today: LocalDate,
): PeriodPlanVM {
  const status = periodPlanStatus(state);
  const items = state.items.map((x) => {
    const cat = x.categoryId ? core.categoryById.get(x.categoryId) : undefined;
    return {
      id: x.id,
      name: x.name,
      maxAmount: yen(x.maxAmount),
      category: cat ? categoryRef(cat) : null,
    };
  });
  const isNextPeriod = range.start > today;
  return {
    period: rangeVM(core, range, today),
    isNextPeriod,
    status,
    question: isNextPeriod ? PERIOD_PLAN_QUESTION_NEXT : PERIOD_PLAN_QUESTION,
    items,
    total: yen(items.reduce((acc, x) => acc + x.maxAmount, 0)),
    answeredAt: state.row?.answeredAt ?? null,
    autoApplyOn: autoApplyOn(range.start),
    autoAppliedAt: state.row?.autoAppliedAt ?? null,
    shouldAsk: status === "unanswered" && today < range.endExclusive,
  };
}

export const autoApplyOn = (periodStart: LocalDate): LocalDate =>
  addDays(periodStart, PERIOD_PLAN_AUTO_DAYS);

/** Ghi đè danh sách khoản đặc biệt + trạng thái của kỳ (trong transaction đang mở). */
export async function writePeriodPlan(
  ex: Executor,
  periodStart: LocalDate,
  status: PeriodPlanStatus,
  items: readonly { id?: string; name: string; maxAmount: number; categoryId: string | null }[],
): Promise<void> {
  const now = Date.now();
  await ex
    .insert(a.advisorPeriodPlans)
    .values({ periodStart, status, answeredAt: status === "auto_skipped" ? null : now })
    .onConflictDoUpdate({
      target: a.advisorPeriodPlans.periodStart,
      set: {
        status,
        ...(status === "auto_skipped" ? {} : { answeredAt: now }),
        updatedAt: now,
      },
    });
  const existing = await ex
    .select()
    .from(a.advisorSpecialItems)
    .where(eq(a.advisorSpecialItems.periodStart, periodStart));
  const keepIds = new Set(items.flatMap((x) => (x.id ? [x.id] : [])));
  const drop = existing.filter((x) => !keepIds.has(x.id)).map((x) => x.id);
  if (drop.length > 0)
    await ex.delete(a.advisorSpecialItems).where(inArray(a.advisorSpecialItems.id, drop));
  const known = new Set(existing.map((x) => x.id));
  for (const [i, x] of items.entries()) {
    const values = {
      name: x.name,
      maxAmount: x.maxAmount,
      categoryId: x.categoryId,
      sortOrder: i,
      updatedAt: now,
    };
    if (x.id && known.has(x.id)) {
      await ex.update(a.advisorSpecialItems).set(values).where(eq(a.advisorSpecialItems.id, x.id));
    } else {
      await ex.insert(a.advisorSpecialItems).values({ periodStart, ...values });
    }
  }
}

export async function markAutoApplied(ex: Executor, periodStart: LocalDate, at: number) {
  await ex
    .insert(a.advisorPeriodPlans)
    .values({ periodStart, status: "unanswered", autoAppliedAt: at })
    .onConflictDoUpdate({
      target: a.advisorPeriodPlans.periodStart,
      set: { autoAppliedAt: at, updatedAt: at },
    });
}

// ---------------------------------------------------------------------------
// Số muốn nạp quỹ theo kỳ (#1 #2) — số đã nạp thật đọc từ sổ cái
// ---------------------------------------------------------------------------

export const ADVISOR_KEY_PREFIX = "advisor:";

/** Movement do tư vấn ghi (khóa `advisor:…`) và các movement đảo chúng. */
export function advisorMovements(core: CoreData): BudgetMovement[] {
  const ids = new Set(
    core.movementRows
      .filter((m) => m.idempotencyKey.startsWith(ADVISOR_KEY_PREFIX))
      .map((m) => m.id),
  );
  return core.movements.filter(
    (m) => ids.has(m.id) || (m.reversesMovementId !== null && ids.has(m.reversesMovementId)),
  );
}

/** Số tư vấn đã nạp ròng cho từng quỹ trong kỳ `periodId` (sau nhả và đảo). */
export function advisorHeldByGoal(core: CoreData, periodId: string): Map<string, number> {
  const net = goalNetForPeriod(periodId, advisorMovements(core));
  return new Map([...net].map(([k, v]) => [k, Math.max(0, v)]));
}

export async function loadGoalTargets(ex: Executor, periodId: string): Promise<Map<string, Yen>> {
  const rows = await ex
    .select()
    .from(a.advisorGoalTargets)
    .where(eq(a.advisorGoalTargets.periodId, periodId));
  return new Map(rows.map((r) => [r.goalId, yen(r.targetAmount)]));
}

export async function saveGoalTarget(
  ex: Executor,
  periodId: string,
  goalId: string,
  targetAmount: number,
) {
  await ex
    .insert(a.advisorGoalTargets)
    .values({ periodId, goalId, targetAmount })
    .onConflictDoUpdate({
      target: [a.advisorGoalTargets.periodId, a.advisorGoalTargets.goalId],
      set: { targetAmount, updatedAt: Date.now() },
    });
}

/** Lần áp dụng gần nhất (thủ công hoặc tự động) cho một kỳ đã lưu. */
export async function lastApplication(
  ex: Executor,
  periodId: string,
): Promise<a.AdvisorApplicationRow | null> {
  return (
    (await ex
      .select()
      .from(a.advisorApplications)
      .where(eq(a.advisorApplications.periodId, periodId))
      .orderBy(desc(a.advisorApplications.appliedAt))
      .limit(1)
      .get()) ?? null
  );
}

// ---------------------------------------------------------------------------
// Nhật ký "AI đã làm" (§4)
// ---------------------------------------------------------------------------

/** Dữ liệu để hoàn tác một việc. */
export interface ActionUndoData {
  movementIds: string[];
  allocations: { periodId: string; categoryId: string; before: number | null; after: number }[];
  goalTargets: { periodId: string; goalId: string; before: number | null; after: number }[];
}

export const emptyUndo = (): ActionUndoData => ({
  movementIds: [],
  allocations: [],
  goalTargets: [],
});

export async function insertAction(
  ex: Executor,
  w: {
    kind: AdvisorActionKind;
    periodId: string | null;
    title: string;
    reason: string;
    amount: number;
    data: ActionUndoData;
    sourceRef?: string | null;
    moneyEpoch: number;
  },
): Promise<a.AdvisorActionRow> {
  const [row] = await ex
    .insert(a.advisorActions)
    .values({
      kind: w.kind,
      periodId: w.periodId,
      title: w.title.slice(0, 300),
      reason: w.reason.slice(0, 500),
      amount: Math.max(0, w.amount),
      data: JSON.stringify(w.data),
      sourceRef: w.sourceRef ?? null,
      moneyEpoch: w.moneyEpoch,
    })
    .returning();
  return row!;
}

export function undoDataOf(row: a.AdvisorActionRow): ActionUndoData {
  try {
    return { ...emptyUndo(), ...(JSON.parse(row.data) as Partial<ActionUndoData>) };
  } catch {
    return emptyUndo();
  }
}

export function actionVM(
  row: a.AdvisorActionRow,
  periods: ReadonlyMap<string, { start: string; endExclusive: string }>,
  today: LocalDate,
  currentEpoch: number,
): AdvisorActionVM {
  const p = row.periodId ? periods.get(row.periodId) : undefined;
  const data = undoDataOf(row);
  const hasEffect = data.movementIds.length > 0 || data.allocations.length > 0;
  return {
    id: row.id,
    kind: row.kind,
    createdAt: row.createdAt,
    period: p
      ? rangeVM(
          null,
          { start: p.start as LocalDate, endExclusive: p.endExclusive as LocalDate },
          today,
        )
      : null,
    title: row.title,
    reason: row.reason,
    amount: yen(row.amount),
    undoable:
      row.undoneAt === null &&
      row.kind !== "rebalance_skipped" &&
      hasEffect &&
      row.moneyEpoch === currentEpoch,
    undoneAt: row.undoneAt,
    href: p ? `/ngan-sach?range=payPeriod&anchor=${p.start}` : null,
  };
}

export async function listActions(ex: Executor, limit: number): Promise<a.AdvisorActionRow[]> {
  return ex.select().from(a.advisorActions).orderBy(desc(a.advisorActions.createdAt)).limit(limit);
}

export async function actionsByIds(ex: Executor, ids: readonly string[]) {
  if (ids.length === 0) return [];
  return ex
    .select()
    .from(a.advisorActions)
    .where(inArray(a.advisorActions.id, [...ids]));
}

export async function periodRefs(
  ex: Executor,
  ids: readonly string[],
): Promise<Map<string, s.BudgetPeriodRow>> {
  if (ids.length === 0) return new Map();
  const rows = await ex
    .select()
    .from(s.budgetPeriods)
    .where(inArray(s.budgetPeriods.id, [...new Set(ids)]));
  return new Map(rows.map((r) => [r.id, r]));
}

export async function actionVMs(
  ex: Executor,
  rows: readonly a.AdvisorActionRow[],
  today: LocalDate,
  currentEpoch: number,
): Promise<AdvisorActionVM[]> {
  const periods = await periodRefs(
    ex,
    rows.flatMap((r) => (r.periodId ? [r.periodId] : [])),
  );
  return rows.map((r) => actionVM(r, periods, today, currentEpoch));
}

/** Giành lượt hoàn tác (một câu UPDATE có điều kiện): false nếu đã hoàn tác trước đó. */
export async function markUndone(ex: Executor, id: string, at: number): Promise<boolean> {
  const res = await ex
    .update(a.advisorActions)
    .set({ undoneAt: at })
    .where(and(eq(a.advisorActions.id, id), isNull(a.advisorActions.undoneAt)))
    .returning({ id: a.advisorActions.id });
  return res.length > 0;
}
