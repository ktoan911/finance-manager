"use server";

import { withReserveGuard } from "@/server/repo/savings-pool";
import { ok, type Result } from "@/contracts";
import {
  archiveGoalInputSchema,
  createGoalInputSchema,
  holdToGoalInputSchema,
  linkGoalSpendingInputSchema,
  releaseFromGoalInputSchema,
  unlinkGoalSpendingInputSchema,
  updateGoalInputSchema,
  type ArchiveGoalInput,
  type CreateGoalInput,
  type GoalMovementResult,
  type GoalSummaryVM,
  type HoldToGoalInput,
  type LinkGoalSpendingInput,
  type ReleaseFromGoalInput,
  type UnlinkGoalSpendingInput,
  type UpdateGoalInput,
} from "@/contracts/wave2";
import { getDb } from "@/db/client";
import * as s from "@/db/schema";
import { lineFor } from "@/domain/budget";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney, yen } from "@/domain/money";
import { computeUnassigned } from "@/domain/planning";
import { eq } from "drizzle-orm";
import {
  DryRunRollback,
  revalidateFinancialPages,
  runDry,
  withMoneyWriteTransaction,
} from "@/server/action-support";
import { parseInput, toErr } from "@/server/action-utils";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getToday } from "@/server/clock";
import {
  budgetRepo,
  periodsRepo,
  settingsRepo,
  withWriteTransaction,
  type Executor,
} from "@/server/repo";
import { loadTemplateContext } from "@/server/repo/budget-methods";
import * as goalsRepo from "@/server/repo/goals";
import { availableNow, goalSummaryVM, type GoalViewInput } from "@/server/repo/goals-views";

// ---------------------------------------------------------------------------
// Hỗ trợ (không export)
// ---------------------------------------------------------------------------

async function viewInput(ex: Executor, today: LocalDate): Promise<GoalViewInput> {
  const [ctx, spendings, templateMovementIds] = await Promise.all([
    loadTemplateContext(ex, today),
    goalsRepo.loadGoalSpendings(ex),
    goalsRepo.templateMovementIds(ex),
  ]);
  return { ctx, spendings, templateMovementIds, today };
}

async function summary(ex: Executor, goalId: string, today: LocalDate): Promise<GoalSummaryVM> {
  const input = await viewInput(ex, today);
  const goal = input.ctx.ds.goalById.get(goalId) ?? (await goalsRepo.getGoal(ex, goalId));
  return goalSummaryVM(input, goal);
}

async function tooMuch(ex: Executor, max: number, message: string): Promise<never> {
  const currency = await settingsRepo.readCurrency(ex);
  throw new DomainError("VALIDATION", message, {
    amount: [`Tối đa ${formatMoney(Math.max(0, max), currency)}`],
  });
}

/** Ghi nạp/rút trong `tx`, trả kết quả trước/sau. `dryRun` do người gọi rollback. */
async function goalMovement(
  tx: Executor,
  kind: "goal_hold" | "goal_release",
  d: {
    idempotencyKey: string;
    goalId: string;
    periodStart: LocalDate;
    fromCategoryId?: string | null;
    amount: number;
    reason: string;
  },
  today: LocalDate,
): Promise<{ result: GoalMovementResult; replayed: boolean }> {
  const goal = await goalsRepo.getGoal(tx, d.goalId);
  const replay = await goalsRepo.movementExists(tx, d.idempotencyKey);
  const heldBefore = await goalsRepo.heldOf(tx, d.goalId);
  const before = await viewInput(tx, today);
  const availableBefore = availableNow(before.ctx.ds, today);

  let periodId: string;
  if (replay) {
    const p = await periodsRepo.findPeriodContainingDate(tx, d.periodStart);
    if (!p) throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
    periodId = p.id;
  } else {
    if (goal.archivedAt !== null) throw new DomainError("ARCHIVED", "Quỹ đã lưu trữ");
    const { period } = await periodsRepo.ensurePeriodContaining(tx, d.periodStart);
    if (period.status === "closed")
      throw new DomainError(
        "PERIOD_CLOSED",
        "Kỳ này đã chốt. Chọn kỳ đang mở hoặc dùng điều chỉnh hạn mức.",
      );
    periodId = period.id;
    if (kind === "goal_hold") {
      if (d.fromCategoryId) {
        const cat = await tx
          .select()
          .from(s.categories)
          .where(eq(s.categories.id, d.fromCategoryId))
          .get();
        if (!cat || cat.kind !== "expense")
          throw new DomainError("VALIDATION", "Chỉ lấy được từ danh mục chi", {
            fromCategoryId: ["Danh mục không hợp lệ"],
          });
        if (cat.archivedAt !== null)
          throw new DomainError("ARCHIVED", "Danh mục đã lưu trữ", {
            fromCategoryId: ["Danh mục đã lưu trữ"],
          });
        const remaining = lineFor(
          await budgetRepo.computePeriodBudget(tx, period),
          d.fromCategoryId,
        ).remaining;
        if (d.amount > remaining) await tooMuch(tx, remaining, "Danh mục nguồn không đủ tiền");
      } else {
        const ctx = await loadTemplateContext(tx, period.start as LocalDate);
        const unassigned = computeUnassigned(ctx.state).amount;
        if (d.amount > unassigned) await tooMuch(tx, unassigned, "Chưa phân bổ không đủ tiền");
      }
    } else {
      await goalsRepo.assertCanRelease(tx, d.goalId, d.amount);
    }
  }

  const res = await goalsRepo.insertGoalMovement(tx, {
    kind,
    goalId: d.goalId,
    periodId,
    fromCategoryId: d.fromCategoryId ?? null,
    amount: d.amount,
    reason: d.reason,
    idempotencyKey: d.idempotencyKey,
  });
  const heldAfter = await goalsRepo.heldOf(tx, d.goalId);
  const delta = res.replayed ? 0 : heldAfter - heldBefore;
  return {
    result: {
      goal: await summary(tx, d.goalId, today),
      heldBefore: res.replayed ? heldAfter : heldBefore,
      heldAfter,
      availableBefore,
      // D7: tiền giữ cho quỹ nằm trong dự phòng ⇒ "Còn tiêu được" giảm đúng phần giữ thêm.
      availableAfter: yen(availableBefore - delta),
      movementId: res.movementId,
    },
    replayed: res.replayed,
  };
}

async function runMovement(
  kind: "goal_hold" | "goal_release",
  d: Parameters<typeof goalMovement>[2] & {
    dryRun: boolean;
    moneyEpoch: number;
    emergencyReason?: string | undefined;
  },
): Promise<Result<GoalMovementResult>> {
  const today = getToday();
  const db = await getDb();
  type Out = Awaited<ReturnType<typeof goalMovement>>;
  const out = d.dryRun
    ? await runDry<Out>(() =>
        withMoneyWriteTransaction(db, d, async (tx) => {
          const r = await goalMovement(tx, kind, d, today);
          throw new DryRunRollback<Out>({
            result: { ...r.result, movementId: null },
            replayed: false,
          });
        }),
      )
    : await withMoneyWriteTransaction(db, d, (tx, currency) =>
        // D53: đưa tiền vào quỹ lấn vào quỹ khẩn cấp (20 % Tiết kiệm tự do) thì phải có lý do.
        kind === "goal_hold"
          ? withReserveGuard(tx, today, currency, d.emergencyReason, "Đưa vào quỹ mục tiêu", () =>
              goalMovement(tx, kind, d, today),
            )
          : goalMovement(tx, kind, d, today),
      );
  if (!d.dryRun && !out.replayed) revalidateFinancialPages();
  return ok(out.result, { replayed: out.replayed });
}

// ---------------------------------------------------------------------------
// Action
// ---------------------------------------------------------------------------

export async function createGoal(input: CreateGoalInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(createGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const vm = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const row = await goalsRepo.createGoal(tx, parsed.data);
      return summary(tx, row.id, today);
    });
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/** Sửa tên/mục tiêu/hạn/ghi chú ("Đổi hạn mục tiêu" cũng dùng action này). */
export async function updateGoal(input: UpdateGoalInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(updateGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const { id, ...patch } = parsed.data;
    const vm = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      await goalsRepo.updateGoal(tx, id, patch);
      return summary(tx, id, today);
    });
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/** Lưu trữ khi số đang giữ = 0 và không còn danh mục chuyển dư vào quỹ (CONFLICT nếu không). */
export async function archiveGoal(input: ArchiveGoalInput): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(archiveGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const vm = await withWriteTransaction(await getDb(), async (tx) => {
      await goalsRepo.setGoalArchived(tx, parsed.data.id, parsed.data.archived);
      return summary(tx, parsed.data.id, today);
    });
    revalidateFinancialPages();
    return ok(vm);
  } catch (error) {
    return toErr(error);
  }
}

/**
 * "Nạp quỹ": movement `goal_hold` từ Chưa phân bổ (hoặc một danh mục) của kỳ sang quỹ. Không
 * vượt số nguồn hiện có (VALIDATION kèm số tối đa). Idempotent theo `idempotencyKey`; `dryRun`
 * để xem trước quỹ/còn tiêu được trước → sau.
 */
export async function holdToGoal(input: HoldToGoalInput): Promise<Result<GoalMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(holdToGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    return await runMovement("goal_hold", parsed.data);
  } catch (error) {
    return toErr(error);
  }
}

/** "Rút quỹ": movement `goal_release` về Chưa phân bổ của kỳ; không vượt số đang giữ. */
export async function releaseFromGoal(
  input: ReleaseFromGoalInput,
): Promise<Result<GoalMovementResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(releaseFromGoalInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    return await runMovement("goal_release", { ...parsed.data, fromCategoryId: null });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * Đánh dấu giao dịch chi đã dùng tiền quỹ: số giữ giảm đúng một lần, "Còn tiêu được" không giảm
 * lần nữa (tiền đã rời phạm vi thanh khoản qua giao dịch). Gửi lại cùng số → `replayed`.
 */
export async function linkGoalSpending(
  input: LinkGoalSpendingInput,
): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(linkGoalSpendingInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withMoneyWriteTransaction(await getDb(), parsed.data, async (tx) => {
      const res = await goalsRepo.linkGoalSpending(tx, parsed.data);
      return { vm: await summary(tx, parsed.data.goalId, today), replayed: res.replayed };
    });
    if (!out.replayed) revalidateFinancialPages();
    return ok(out.vm, { replayed: out.replayed });
  } catch (error) {
    return toErr(error);
  }
}

export async function unlinkGoalSpending(
  input: UnlinkGoalSpendingInput,
): Promise<Result<GoalSummaryVM>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(unlinkGoalSpendingInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const today = getToday();
    const out = await withWriteTransaction(await getDb(), async (tx) => {
      await goalsRepo.getGoal(tx, parsed.data.goalId);
      const removed = await goalsRepo.unlinkGoalSpending(tx, parsed.data);
      return { vm: await summary(tx, parsed.data.goalId, today), removed };
    });
    if (out.removed) revalidateFinancialPages();
    return ok(out.vm, { replayed: !out.removed });
  } catch (error) {
    return toErr(error);
  }
}
