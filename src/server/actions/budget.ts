"use server";

import { withReserveGuard } from "@/server/repo/savings-pool";
import { and, eq, isNull } from "drizzle-orm";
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
  type BudgetMovementVM,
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
import { DomainError } from "@/domain/errors";
import { formatMoney, yen } from "@/domain/money";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { parseInput, toErr } from "@/server/action-utils";
import {
  budgetWarnings,
  closedPeriodWarnings,
  DryRunRollback,
  revalidateFinancialPages,
  runDry,
  withMoneyWriteTransaction,
} from "@/server/action-support";
import { getToday } from "@/server/clock";
import {
  allocationsRepo,
  budgetRepo,
  periodsRepo,
  reviewFlagsRepo,
  settingsRepo,
  withWriteTransaction,
  type Executor,
} from "@/server/repo";
import { movementVM, type MovementLookup } from "@/server/repo/views";
import { recordCloseCarryover } from "@/server/repo/advisor-auto";
import { effectivePolicy, loadAdvisorSettings } from "@/server/repo/advisor-store";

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

function sidesOf(m: BudgetMovement): Side[] {
  const sides: Side[] = [];
  if (m.fromPeriodId) sides.push({ periodId: m.fromPeriodId, categoryId: m.fromCategoryId });
  if (m.toPeriodId) sides.push({ periodId: m.toPeriodId, categoryId: m.toCategoryId });
  return sides;
}

const categoryNameIn = (ctx: budgetRepo.BudgetContext, id: string | null) =>
  id === null ? UNASSIGNED_LABEL : (ctx.categoryById.get(id)?.name ?? id);

/** "Còn lại" trước/sau của từng phía, tính trong bộ nhớ từ kết quả repo (không đọc lại DB, BE-4). */
function effectsOf(
  res: budgetRepo.MovementOutcome,
  projected: ReadonlySet<string> = new Set(),
): BudgetEffectVM[] {
  const out: BudgetEffectVM[] = [];
  const seen = new Set<string>();
  for (const side of sidesOf(res.movement)) {
    const key = `${side.periodId}|${side.categoryId}`;
    const before = res.before.get(side.periodId);
    const after = res.after.get(side.periodId);
    const period = res.context.periods.get(side.periodId);
    if (seen.has(key) || !before || !after || !period) continue;
    seen.add(key);
    out.push({
      periodStart: period.start as LocalDate,
      categoryId: side.categoryId,
      categoryName: categoryNameIn(res.context, side.categoryId),
      remainingBefore: lineFor(before, side.categoryId).remaining,
      remainingAfter: lineFor(after, side.categoryId).remaining,
      projectedFromDefaults: projected.has(side.periodId),
    });
  }
  return out;
}

/** Dựng `BudgetMovementVM` từ ngữ cảnh đã có; chỉ đọc thêm khi cần (quỹ đích, bản đã đảo). */
async function movementVMOf(
  ex: Executor,
  res: budgetRepo.MovementOutcome,
): Promise<BudgetMovementVM> {
  const m = res.movement;
  const [goal, reversedBy] = await Promise.all([
    m.toGoalId
      ? ex.select().from(s.goals).where(eq(s.goals.id, m.toGoalId)).get()
      : Promise.resolve(undefined),
    res.replayed ? budgetRepo.reversedByOf(ex, m.id) : Promise.resolve(null),
  ]);
  const lookup: MovementLookup = {
    periodById: res.context.periods,
    categoryById: res.context.categoryById,
    goalById: new Map(goal ? [[goal.id, goal]] : []),
    reversedBy: () => reversedBy,
  };
  return movementVM(lookup, m, getToday());
}

async function warningsFor(
  ex: Executor,
  ctx: budgetRepo.BudgetContext,
  w: Parameters<typeof budgetWarnings>[0],
): Promise<Warning[]> {
  if (w.length === 0) return [];
  const { currency } = (await settingsRepo.readSettings(ex)) ?? settingsRepo.DEFAULT_SETTINGS;
  return budgetWarnings(w, (id) => categoryNameIn(ctx, id), currency);
}

function flaggedWarnings(ctx: budgetRepo.BudgetContext, periodIds: readonly string[]): Warning[] {
  const rows = [...new Set(periodIds)]
    .map((id) => ctx.periods.get(id))
    .filter((p): p is NonNullable<typeof p> => p !== undefined);
  return closedPeriodWarnings(rows);
}

/**
 * UI-12: chặn race ở server. `expected` = "còn lại" của phía nguồn người dùng đã xem trước. Nếu số
 * hiện tại (đọc trong cùng transaction ghi) khác → CONFLICT kèm số mới, không ghi gì. Gửi lại một
 * khóa đã ghi thì bỏ qua (số còn lại đã đổi chính vì lần ghi đó).
 */
async function assertSourceUnchanged(
  ex: Executor,
  idempotencyKey: string,
  expected: number | undefined,
  source: {
    period: Parameters<typeof budgetRepo.computePeriodBudget>[1];
    categoryId: string | null;
  },
) {
  if (expected === undefined) return;
  const current = lineFor(
    await budgetRepo.computePeriodBudget(ex, source.period),
    source.categoryId,
  ).remaining;
  if (expected === current) return;
  const used = await ex
    .select({ id: s.budgetMovements.id })
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.idempotencyKey, idempotencyKey))
    .get();
  if (used) return;
  const { currency } = (await settingsRepo.readSettings(ex)) ?? settingsRepo.DEFAULT_SETTINGS;
  const expectedMoney = formatMoney(expected, currency);
  const currentMoney = formatMoney(current, currency);
  throw new DomainError(
    "CONFLICT",
    `Số còn lại của nguồn vừa đổi: ${expectedMoney} → ${currentMoney}. Xem trước lại trước khi ghi.`,
    { expectedSourceRemaining: [`Hiện còn ${currentMoney}`] },
    { expectedSourceRemaining: expected, currentSourceRemaining: current },
  );
}

interface MovementOutcome {
  movement: BudgetMovementVM | null;
  effects: BudgetEffectVM[];
  warnings: Warning[];
  replayed: boolean;
}

/** Kết quả action (dựng TRONG transaction ghi, BE-7). */
async function outcomeOf(
  ex: Executor,
  res: budgetRepo.MovementOutcome,
  projected?: ReadonlySet<string>,
): Promise<MovementOutcome> {
  return {
    movement: await movementVMOf(ex, res),
    effects: effectsOf(res, projected),
    warnings: [
      ...(await warningsFor(ex, res.context, res.warnings)),
      ...flaggedWarnings(res.context, res.flaggedPeriodIds),
    ],
    replayed: res.replayed,
  };
}

/** dryRun: chạy đúng thao tác ghi rồi rollback (không trả movement). */
async function runMaybeDry(
  input: { dryRun: boolean; moneyEpoch: number },
  work: (tx: Executor) => Promise<MovementOutcome>,
): Promise<MovementOutcome> {
  const db = await getDb();
  if (!input.dryRun) return withMoneyWriteTransaction(db, input, work);
  return runDry<MovementOutcome>(() =>
    withMoneyWriteTransaction(db, input, async (tx) => {
      throw new DryRunRollback({ ...(await work(tx)), movement: null, replayed: false });
    }),
  );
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx, currency) =>
      // D53: tăng hạn mức kỳ hiện tại lấy từ Tiết kiệm tự do; lấn vào quỹ khẩn cấp thì phải có lý do.
      withReserveGuard(
        tx,
        getToday(),
        currency,
        d.emergencyReason,
        "Tăng hạn mức ngân sách",
        async () => {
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
        },
      ),
    );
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
    const out = await runMaybeDry(d, async (tx) => {
      const period = await storedPeriod(tx, d.periodStart);
      await assertSourceUnchanged(tx, d.idempotencyKey, d.expectedSourceRemaining, {
        period,
        categoryId: d.fromCategoryId,
      });
      const res = await budgetRepo.createBudgetTransfer(tx, {
        periodId: period.id,
        period,
        fromCategoryId: d.fromCategoryId,
        toCategoryId: d.toCategoryId,
        amount: d.amount,
        reason: d.reason,
        idempotencyKey: d.idempotencyKey,
      });
      return outcomeOf(tx, res);
    });
    if (!d.dryRun) revalidateFinancialPages();
    return ok(
      { movement: out.movement, effects: out.effects },
      { warnings: out.warnings, replayed: out.replayed },
    );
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
    const out = await runMaybeDry(d, async (tx) => {
      const toPeriod = await storedPeriod(tx, d.toPeriodStart);
      // Kỳ nguồn chưa có thì được tạo (kèm hạn mức mặc định, D6a/D6b) trong cùng transaction.
      const ensured = await periodsRepo.ensurePeriodContaining(tx, d.fromPeriodStart);
      await assertSourceUnchanged(tx, d.idempotencyKey, d.expectedSourceRemaining, {
        period: ensured.period,
        categoryId: d.fromCategoryId,
      });
      const res = await budgetRepo.createAdvance(tx, {
        toPeriodId: toPeriod.id,
        toCategoryId: d.toCategoryId,
        from: { periodId: ensured.period.id },
        fromCategoryId: d.fromCategoryId,
        amount: d.amount,
        reason: d.reason,
        idempotencyKey: d.idempotencyKey,
        preloaded: [toPeriod, ensured.period],
      });
      return outcomeOf(tx, res, new Set(ensured.created.map((p) => p.id)));
    });
    if (!d.dryRun) revalidateFinancialPages();
    return ok(
      { movement: out.movement, effects: out.effects },
      { warnings: out.warnings, replayed: out.replayed },
    );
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
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx, currency) =>
      withReserveGuard(
        tx,
        getToday(),
        currency,
        d.emergencyReason,
        "Điều chỉnh hạn mức",
        async () => {
          const period = await storedPeriod(tx, d.periodStart);
          const res = await budgetRepo.createBudgetAdjustment(tx, {
            periodId: period.id,
            period,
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
                .where(
                  and(eq(s.periodReviewFlags.id, flagId), isNull(s.periodReviewFlags.resolvedAt)),
                )
                .get();
              if (flag && flag.periodId === period.id) {
                await reviewFlagsRepo.resolveReviewFlag(tx, flagId, `Đã điều chỉnh: ${d.reason}`);
              }
            }
          }
          return outcomeOf(tx, res);
        },
      ),
    );
    revalidateFinancialPages();
    return ok(
      { movement: out.movement, effects: out.effects },
      { warnings: out.warnings, replayed: out.replayed },
    );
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
    const out = await withWriteTransaction(await getDb(), async (tx) =>
      outcomeOf(
        tx,
        await budgetRepo.reverseMovement(tx, {
          movementId: d.movementId,
          reason: d.reason,
          idempotencyKey: d.idempotencyKey,
        }),
      ),
    );
    revalidateFinancialPages();
    return ok(
      { movement: out.movement, effects: out.effects },
      { warnings: out.warnings, replayed: out.replayed },
    );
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
      // D25b: tự động bật ⇒ `carry` (trừ danh mục người dùng giữ) chuyển vào tiết kiệm.
      const advisorSettings = await loadAdvisorSettings(tx);
      const res = await budgetRepo.closePeriod(tx, period.id, today, (c) =>
        effectivePolicy(c, advisorSettings),
      );
      await recordCloseCarryover(tx, today, res.period.id, res.nextPeriod.id);
      const nextLabel = formatRangeVi({
        start: res.nextPeriod.start as LocalDate,
        endExclusive: res.nextPeriod.endExclusive as LocalDate,
      });
      const categoryName = async (_ex: Executor, id: string | null) => {
        if (id === null) return UNASSIGNED_LABEL;
        const c = await tx.select().from(s.categories).where(eq(s.categories.id, id)).get();
        return c?.name ?? id;
      };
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
