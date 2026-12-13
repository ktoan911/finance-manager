"use server";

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
  type AdjustBudgetInput,
  type AdvanceBudgetInput,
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
import { payPeriodContaining } from "@/domain/dates";
import { yen } from "@/domain/money";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { fixtureBudgetPeriodVM, periodIdFor } from "@/fixtures";
import { parseInput, toErr } from "@/server/action-utils";
import { getStubFixture, stubMovementResult } from "@/server/stubs";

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
    // TODO(backend): INSERT budget_periods ON CONFLICT(start) DO NOTHING + allocations từ default_limit.
    const fx = getStubFixture();
    const vm = fixtureBudgetPeriodVM(fx, parsed.data.periodStart);
    const range = payPeriodContaining(parsed.data.periodStart, fx.settings.payDay);
    const existing = vm.period.periodId;
    return ok(
      {
        periodId: existing ?? periodIdFor(range.start),
        periodStart: range.start,
        endExclusive: range.endExclusive,
        allocations: existing
          ? []
          : (vm.setup?.previewAllocations ?? []).map((a) => ({
              categoryId: a.category.id,
              amount: a.amount,
            })),
      },
      { replayed: existing !== null },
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
    // TODO(backend): upsert budget_allocations.
    const vm = fixtureBudgetPeriodVM(getStubFixture(), parsed.data.periodStart);
    if (!vm.period.periodId) throw new AppError("NOT_FOUND", "Kỳ chưa được thiết lập ngân sách");
    if (vm.period.status === "closed") {
      throw new AppError("PERIOD_CLOSED", "Kỳ đã chốt: dùng Điều chỉnh hạn mức");
    }
    return ok({
      periodStart: vm.period.start,
      periodId: vm.period.periodId,
      items: parsed.data.items,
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
    // TODO(backend): insert budget_movements(kind=transfer); ON CONFLICT(idempotency_key) → gốc.
    const d = parsed.data;
    const { data, warnings } = stubMovementResult(getStubFixture(), {
      kind: "transfer",
      amount: d.amount,
      reason: d.reason,
      from: { periodStart: d.periodStart, categoryId: d.fromCategoryId },
      to: { periodStart: d.periodStart, categoryId: d.toCategoryId },
      dryRun: d.dryRun,
    });
    return ok(data, { warnings });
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
    // TODO(backend): tạo kỳ nguồn nếu chưa có (D6a) + movement advance, một transaction, idempotent.
    const d = parsed.data;
    const { data, warnings } = stubMovementResult(getStubFixture(), {
      kind: "advance",
      amount: d.amount,
      reason: d.reason,
      from: { periodStart: d.fromPeriodStart, categoryId: d.fromCategoryId },
      to: { periodStart: d.toPeriodStart, categoryId: d.toCategoryId },
      dryRun: d.dryRun,
    });
    return ok(data, { warnings });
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
    // TODO(backend): insert movement adjustment; resolve các cờ trong resolvesReviewFlagIds.
    const d = parsed.data;
    const side = { periodStart: d.periodStart, categoryId: d.categoryId };
    const { data, warnings } = stubMovementResult(getStubFixture(), {
      kind: "adjustment",
      amount: yen(Math.abs(d.delta)),
      reason: d.reason,
      from: d.delta < 0 ? side : null,
      to: d.delta > 0 ? side : null,
      dryRun: false,
    });
    return ok(data, { warnings });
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
    // TODO(backend): insert reversal (reverses_movement_id UNIQUE) + cờ xem lại nếu chạm kỳ đã chốt.
    const fx = getStubFixture();
    const original = fx.budgetMovements.find((m) => m.id === parsed.data.movementId);
    if (!original) throw new AppError("NOT_FOUND", "Không tìm thấy bản ghi phân bổ");
    if (original.kind === "reversal") throw new AppError("CONFLICT", "Không đảo được một lần đảo");
    const startOf = (id: string | null) => fx.budgetPeriods.find((p) => p.id === id)?.start;
    const fromStart = startOf(original.fromPeriodId);
    const toStart = startOf(original.toPeriodId);
    // Đảo = tác động ngược: phía "to" của bản gốc bị trừ, phía "from" được cộng lại.
    const { data, warnings } = stubMovementResult(fx, {
      kind: "reversal",
      amount: yen(original.amount),
      reason: parsed.data.reason,
      from: toStart ? { periodStart: toStart, categoryId: original.toCategoryId } : null,
      to: fromStart ? { periodStart: fromStart, categoryId: original.fromCategoryId } : null,
      dryRun: false,
    });
    return ok(data, { warnings });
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
    // TODO(backend): transaction: snapshot + rollover movements (UNIQUE) + tạo kỳ kế nếu cần (D6a).
    const vm = fixtureBudgetPeriodVM(getStubFixture(), parsed.data.periodStart);
    if (!vm.period.periodId) throw new AppError("NOT_FOUND", "Kỳ chưa được thiết lập ngân sách");
    const alreadyClosed = vm.period.status === "closed";
    if (!alreadyClosed && !parsed.data.dryRun && !vm.closing.canClose) {
      throw new AppError("CONFLICT", vm.closing.blockers.join(". ") || "Chưa chốt được kỳ này");
    }
    const warnings: Warning[] = vm.closing.overspent.length
      ? [
          {
            code: "OVERSPENT_CATEGORIES",
            message: `${vm.closing.overspent.length} danh mục còn âm, cần bù bằng chuyển hoặc ứng`,
          },
        ]
      : [];
    return ok(
      {
        periodStart: vm.period.start,
        periodId: vm.period.periodId,
        dryRun: parsed.data.dryRun,
        closedAt: parsed.data.dryRun ? null : (vm.closing.closedAt ?? Date.now()),
        snapshot: vm.lines.map(({ category, status: _s, usedPct: _u, ...amounts }) => ({
          ...amounts,
          categoryId: category.id,
        })),
        rollovers: vm.closing.rolloverPreview.map((r) => ({
          categoryId: r.category.id,
          amount: r.amount,
          movementId: null,
          destinationLabel: r.destinationLabel,
        })),
        overspent: vm.closing.overspent.map((o) => ({
          categoryId: o.category.id,
          remaining: o.remaining,
        })),
      },
      { warnings, replayed: alreadyClosed },
    );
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
    // TODO(backend): set resolved_at, resolution_note.
    const flag = getStubFixture().periodReviewFlags.find((f) => f.id === parsed.data.flagId);
    if (!flag) throw new AppError("NOT_FOUND", "Không tìm thấy cờ xem lại");
    return ok({ flagId: flag.id, resolvedAt: Date.now() });
  } catch (error) {
    return toErr(error);
  }
}
