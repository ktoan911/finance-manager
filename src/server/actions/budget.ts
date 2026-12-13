"use server";

import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  AppError,
  adjustBudgetInputSchema,
  advanceBudgetInputSchema,
  closePeriodInputSchema,
  ok,
  resolveReviewFlagInputSchema,
  reverseMovementInputSchema,
  setBaseAllocationsInputSchema,
  setupBudgetPeriodInputSchema,
  transferBudgetInputSchema,
  UNASSIGNED_LABEL,
  type AdjustBudgetInput,
  type AdvanceBudgetInput,
  type BudgetEffectVM,
  type BudgetMovementResult,
  type ClosePeriodInput,
  type ClosePeriodResult,
  type ResolveReviewFlagInput,
  type ResolveReviewFlagResult,
  type Result,
  type ReverseMovementInput,
  type SetBaseAllocationsInput,
  type SetBaseAllocationsResult,
  type SetupBudgetPeriodInput,
  type SetupBudgetPeriodResult,
  type TransferBudgetInput,
  type Warning,
} from "@/contracts";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { lineFor, type BudgetMovement } from "@/domain/budget";
import { formatRangeVi, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import {
  budgetWarnings,
  closedPeriodWarnings,
  DryRunRollback,
  revalidateFinancialPages,
  runDry,
} from "@/server/action-support";
import { getToday } from "@/server/clock";
import {
  allocationsRepo,
  budgetRepo,
  periodsRepo,
  reviewFlagsRepo,
  withWriteTransaction,
  type Executor,
} from "@/server/repo";
import { loadDataSet, movementVMById } from "@/server/repo/views";

// ---------------------------------------------------------------------------
// Hỗ trợ (không export: file "use server" chỉ export action)
// ---------------------------------------------------------------------------

type Side = { periodId: string; categoryId: string | null };

/** Kỳ đã lưu chứa `date`; chưa có → NOT_FOUND (hãy "Thiết lập ngân sách" trước). */
async function storedPeriod(ex: Executor, date: LocalDate) {
  const p = await periodsRepo.findPeriodContainingDate(ex, date);
  if (!p) throw new AppError("NOT_FOUND", "Kỳ chưa được thiết lập ngân sách");
  return p;
}

async function categoryName(ex: Executor, id: string | null): Promise<string> {
  if (id === null) return UNASSIGNED_LABEL;
  const c = await ex.select().from(s.categories).where(eq(s.categories.id, id)).get();
  return c?.name ?? id;
}

async function remainingOf(ex: Executor, side: Side) {
  const period = await periodsRepo.getPeriod(ex, side.periodId);
  return lineFor(await budgetRepo.computePeriodBudget(ex, period), side.categoryId).remaining;
}

/** Ảnh chụp "còn lại" trước khi ghi, cho mọi phía bị chạm. */
async function snapshotSides(ex: Executor, sides: readonly Side[]) {
  const before = new Map<string, number>();
  for (const side of sides)
    before.set(`${side.periodId}|${side.categoryId}`, await remainingOf(ex, side));
  return before;
}

async function effects(
  ex: Executor,
  sides: readonly Side[],
  before: Map<string, number>,
  projected: ReadonlySet<string> = new Set(),
): Promise<BudgetEffectVM[]> {
  const out: BudgetEffectVM[] = [];
  const seen = new Set<string>();
  for (const side of sides) {
    const key = `${side.periodId}|${side.categoryId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const period = await periodsRepo.getPeriod(ex, side.periodId);
    out.push({
      periodStart: period.start as LocalDate,
      categoryId: side.categoryId,
      categoryName: await categoryName(ex, side.categoryId),
      remainingBefore: yen(before.get(key) ?? 0),
      remainingAfter: await remainingOf(ex, side),
      projectedFromDefaults: projected.has(side.periodId),
    });
  }
  return out;
}

function sidesOf(m: BudgetMovement): Side[] {
  const sides: Side[] = [];
  if (m.fromPeriodId) sides.push({ periodId: m.fromPeriodId, categoryId: m.fromCategoryId });
  if (m.toPeriodId) sides.push({ periodId: m.toPeriodId, categoryId: m.toCategoryId });
  return sides;
}

async function movementResult(
  movementId: string | null,
  effectList: BudgetEffectVM[],
): Promise<BudgetMovementResult> {
  if (!movementId) return { movement: null, effects: effectList };
  const ds = await loadDataSet(await getDb());
  return { movement: movementVMById(ds, movementId, getToday()), effects: effectList };
}

async function warningsFor(
  ex: Executor,
  w: Parameters<typeof budgetWarnings>[0],
): Promise<Warning[]> {
  const names = new Map<string | null, string>();
  for (const x of w) names.set(x.categoryId, await categoryName(ex, x.categoryId));
  return budgetWarnings(w, (id) => names.get(id) ?? UNASSIGNED_LABEL);
}

async function flaggedWarnings(ex: Executor, periodIds: readonly string[]): Promise<Warning[]> {
  if (periodIds.length === 0) return [];
  const rows = await ex
    .select()
    .from(s.budgetPeriods)
    .where(inArray(s.budgetPeriods.id, [...new Set(periodIds)]));
  return closedPeriodWarnings(rows);
}

interface MovementOutcome {
  movementId: string | null;
  effects: BudgetEffectVM[];
  warnings: Warning[];
  replayed: boolean;
}

// ---------------------------------------------------------------------------
// Action
// ---------------------------------------------------------------------------

/**
 * D6a "Thiết lập ngân sách": tạo kỳ + allocations từ default_limit (cùng transaction).
 * Kỳ đã có → `replayed: true`, không ghi gì thêm.
 */
export async function setupBudgetPeriod(
  input: SetupBudgetPeriodInput,
): Promise<Result<SetupBudgetPeriodResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setupBudgetPeriodInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      const { period, created } = await periodsRepo.ensurePeriodContaining(
        tx,
        parsed.data.periodStart,
      );
      const createdTarget = created.some((p) => p.id === period.id);
      const allocations = createdTarget ? await allocationsRepo.listAllocations(tx, period.id) : [];
      return { period, createdTarget, allocations };
    });
    if (out.createdTarget) revalidateFinancialPages();
    return ok(
      {
        periodId: out.period.id,
        periodStart: out.period.start as LocalDate,
        endExclusive: out.period.endExclusive as LocalDate,
        allocations: out.allocations.map((a) => ({
          categoryId: a.categoryId,
          amount: yen(a.amount),
        })),
      },
      { replayed: !out.createdTarget },
    );
  } catch (error) {
    return toErr(error);
  }
}

/** "Sửa hạn mức cơ bản" (kỳ đang mở). Kỳ đã chốt → PERIOD_CLOSED; kỳ chưa tạo → NOT_FOUND. */
export async function setBaseAllocations(
  input: SetBaseAllocationsInput,
): Promise<Result<SetBaseAllocationsResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(setBaseAllocationsInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      const period = await storedPeriod(tx, d.periodStart);
      const items = [];
      for (const [i, item] of d.items.entries()) {
        const row = await allocationsRepo.setAllocation(
          tx,
          { periodId: period.id, categoryId: item.categoryId, amount: item.amount },
          `items.${i}.categoryId`,
        );
        items.push({ categoryId: row.categoryId, amount: yen(row.amount) });
      }
      return { period, items };
    });
    revalidateFinancialPages();
    return ok({
      periodStart: out.period.start as LocalDate,
      periodId: out.period.id,
      items: out.items,
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Chuyển ngân sách giữa danh mục trong một kỳ; `dryRun` để xem trước + cảnh báo. */
export async function transferBudget(
  input: TransferBudgetInput,
): Promise<Result<BudgetMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(transferBudgetInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const work = (tx: Executor) => async (): Promise<MovementOutcome> => {
      const period = await storedPeriod(tx, d.periodStart);
      const sides: Side[] = [
        { periodId: period.id, categoryId: d.fromCategoryId },
        { periodId: period.id, categoryId: d.toCategoryId },
      ];
      const before = await snapshotSides(tx, sides);
      const res = await budgetRepo.createBudgetTransfer(tx, {
        periodId: period.id,
        fromCategoryId: d.fromCategoryId,
        toCategoryId: d.toCategoryId,
        amount: d.amount,
        reason: d.reason,
        idempotencyKey: d.idempotencyKey,
      });
      return {
        movementId: res.movement.id,
        effects: await effects(tx, sides, before),
        warnings: await warningsFor(tx, res.warnings),
        replayed: res.replayed,
      };
    };
    const db = await getDb();
    const out = d.dryRun
      ? await runDry<MovementOutcome>(() =>
          withWriteTransaction(db, async (tx) => {
            throw new DryRunRollback({ ...(await work(tx)()), movementId: null, replayed: false });
          }),
        )
      : await withWriteTransaction(db, (tx) => work(tx)());
    if (!d.dryRun) revalidateFinancialPages();
    return ok(await movementResult(out.movementId, out.effects), {
      warnings: out.warnings,
      replayed: out.replayed,
    });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Ứng từ kỳ tương lai (D6): kỳ nguồn bị trừ đúng một lần; nguồn âm → cảnh báo
 * SOURCE_PERIOD_NEGATIVE (vẫn ghi). Gọi `dryRun: true` trước để UI xác nhận.
 */
export async function advanceBudget(
  input: AdvanceBudgetInput,
): Promise<Result<BudgetMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(advanceBudgetInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const work = (tx: Executor) => async (): Promise<MovementOutcome> => {
      const toPeriod = await storedPeriod(tx, d.toPeriodStart);
      // Kỳ nguồn chưa có thì được tạo (kèm hạn mức mặc định, D6a) trong cùng transaction.
      const ensured = await periodsRepo.ensurePeriodContaining(tx, d.fromPeriodStart);
      const fromPeriod = ensured.period;
      const projected = new Set(ensured.created.map((p) => p.id));
      const sides: Side[] = [
        { periodId: fromPeriod.id, categoryId: d.fromCategoryId },
        { periodId: toPeriod.id, categoryId: d.toCategoryId },
      ];
      const before = await snapshotSides(tx, sides);
      const res = await budgetRepo.createAdvance(tx, {
        toPeriodId: toPeriod.id,
        toCategoryId: d.toCategoryId,
        from: { periodId: fromPeriod.id },
        fromCategoryId: d.fromCategoryId,
        amount: d.amount,
        reason: d.reason,
        idempotencyKey: d.idempotencyKey,
      });
      return {
        movementId: res.movement.id,
        effects: await effects(tx, res.replayed ? sidesOf(res.movement) : sides, before, projected),
        warnings: await warningsFor(tx, res.warnings),
        replayed: res.replayed,
      };
    };
    const db = await getDb();
    const out = d.dryRun
      ? await runDry<MovementOutcome>(() =>
          withWriteTransaction(db, async (tx) => {
            throw new DryRunRollback({ ...(await work(tx)()), movementId: null, replayed: false });
          }),
        )
      : await withWriteTransaction(db, (tx) => work(tx)());
    if (!d.dryRun) revalidateFinancialPages();
    return ok(await movementResult(out.movementId, out.effects), {
      warnings: out.warnings,
      replayed: out.replayed,
    });
  } catch (error) {
    return toErr(error);
  }
}

/** "Điều chỉnh hạn mức": movement adjustment một phía có lý do; kỳ đã chốt → cờ xem lại. */
export async function adjustBudget(
  input: AdjustBudgetInput,
): Promise<Result<BudgetMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(adjustBudgetInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const out = await withWriteTransaction(await getDb(), async (tx): Promise<MovementOutcome> => {
      const period = await storedPeriod(tx, d.periodStart);
      const sides: Side[] = [{ periodId: period.id, categoryId: d.categoryId }];
      const before = await snapshotSides(tx, sides);
      const res = await budgetRepo.createBudgetAdjustment(tx, {
        periodId: period.id,
        categoryId: d.categoryId,
        amount: d.delta,
        reason: d.reason,
        idempotencyKey: d.idempotencyKey,
      });
      if (!res.replayed) {
        for (const flagId of d.resolvesReviewFlagIds ?? []) {
          const flag = await tx
            .select()
            .from(s.periodReviewFlags)
            .where(and(eq(s.periodReviewFlags.id, flagId), isNull(s.periodReviewFlags.resolvedAt)))
            .get();
          if (flag && flag.periodId === period.id) {
            await reviewFlagsRepo.resolveReviewFlag(tx, flagId, `Đã điều chỉnh: ${d.reason}`);
          }
        }
      }
      return {
        movementId: res.movement.id,
        effects: await effects(tx, sides, before),
        warnings: await flaggedWarnings(tx, res.flaggedPeriodIds),
        replayed: res.replayed,
      };
    });
    revalidateFinancialPages();
    return ok(await movementResult(out.movementId, out.effects), {
      warnings: out.warnings,
      replayed: out.replayed,
    });
  } catch (error) {
    return toErr(error);
  }
}

/** Đảo một movement (mỗi movement chỉ đảo một lần; đã đảo → CONFLICT). */
export async function reverseMovement(
  input: ReverseMovementInput,
): Promise<Result<BudgetMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(reverseMovementInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const out = await withWriteTransaction(await getDb(), async (tx): Promise<MovementOutcome> => {
      const original = await budgetRepo.getMovement(tx, d.movementId);
      const sides = sidesOf(original);
      const before = await snapshotSides(tx, sides);
      const res = await budgetRepo.reverseMovement(tx, {
        movementId: d.movementId,
        reason: d.reason,
        idempotencyKey: d.idempotencyKey,
      });
      return {
        movementId: res.movement.id,
        effects: await effects(tx, sides, before),
        warnings: await flaggedWarnings(tx, res.flaggedPeriodIds),
        replayed: res.replayed,
      };
    });
    revalidateFinancialPages();
    return ok(await movementResult(out.movementId, out.effects), {
      warnings: out.warnings,
      replayed: out.replayed,
    });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Chốt kỳ: snapshot + rollover (chỉ remaining > 0) theo chính sách; remaining < 0 liệt kê,
 * không tự chuyển. Chốt lại → `replayed: true`, không sinh trùng (D6).
 */
export async function closePeriod(input: ClosePeriodInput): Promise<Result<ClosePeriodResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(closePeriodInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const d = parsed.data;
    const today = getToday();
    const work = (tx: Executor) => async () => {
      const period = await storedPeriod(tx, d.periodStart);
      const res = await budgetRepo.closePeriod(tx, period.id, today);
      const nextLabel = formatRangeVi({
        start: res.nextPeriod.start as LocalDate,
        endExclusive: res.nextPeriod.endExclusive as LocalDate,
      });
      const rollovers = [];
      for (const m of res.rolloverMovements) {
        if (m.fromCategoryId === null) continue;
        const goal = m.toGoalId
          ? await tx.select().from(s.goals).where(eq(s.goals.id, m.toGoalId)).get()
          : undefined;
        const destinationLabel = m.toGoalId
          ? (goal?.name ?? "Quỹ mục tiêu")
          : `${await categoryName(tx, m.toCategoryId)} · ${nextLabel}`;
        rollovers.push({
          categoryId: m.fromCategoryId,
          amount: m.amount,
          movementId: d.dryRun ? null : m.id,
          destinationLabel,
        });
      }
      const result: ClosePeriodResult = {
        periodStart: res.period.start as LocalDate,
        periodId: res.period.id,
        dryRun: d.dryRun,
        closedAt: d.dryRun ? null : res.period.closedAt,
        snapshot: res.snapshot,
        rollovers,
        overspent: res.overspent
          .filter((l): l is typeof l & { categoryId: string } => l.categoryId !== null)
          .map((l) => ({ categoryId: l.categoryId, remaining: l.remaining })),
      };
      return { result, replayed: res.replayed };
    };
    const db = await getDb();
    const out = d.dryRun
      ? await runDry<Awaited<ReturnType<ReturnType<typeof work>>>>(() =>
          withWriteTransaction(db, async (tx) => {
            throw new DryRunRollback(await work(tx)());
          }),
        )
      : await withWriteTransaction(db, (tx) => work(tx)());
    if (!d.dryRun) revalidateFinancialPages();
    const warnings: Warning[] =
      out.result.overspent.length > 0
        ? [
            {
              code: "OVERSPENT_CATEGORIES",
              message: `${out.result.overspent.length} danh mục còn âm, cần bù bằng chuyển hoặc ứng`,
              details: { count: out.result.overspent.length },
            },
          ]
        : [];
    return ok(out.result, { warnings, replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function resolveReviewFlag(
  input: ResolveReviewFlagInput,
): Promise<Result<ResolveReviewFlagResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(resolveReviewFlagInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const row = await withWriteTransaction(await getDb(), (tx) =>
      reviewFlagsRepo.resolveReviewFlag(tx, parsed.data.flagId, parsed.data.note ?? null),
    );
    revalidateFinancialPages();
    return ok({ flagId: row.id, resolvedAt: row.resolvedAt ?? Date.now() });
  } catch (error) {
    return toErr(error);
  }
}
