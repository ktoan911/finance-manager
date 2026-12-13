/**
 * Tạo movement ngân sách (D6): transfer, advance, adjustment, reversal. Chỉ thêm, không sửa.
 */
import { DomainError, FieldErrorCollector } from "../errors";
import { isYen, yen, type Yen } from "../money";
import {
  lineFor,
  type BaseMovementKind,
  type BudgetMovement,
  type BudgetPeriodComputation,
} from "./compute";

export interface MovementSides {
  fromPeriodId: string | null;
  fromCategoryId: string | null;
  toPeriodId: string | null;
  toCategoryId: string | null;
  toGoalId: string | null;
  /** Quỹ nguồn (`goal_release`). */
  fromGoalId?: string | null;
}

export interface TransferRequest {
  periodId: string;
  /** `null` = Chưa phân bổ. */
  fromCategoryId: string | null;
  toCategoryId: string | null;
  amount: number;
}

export interface AdvanceRequest {
  /** Kỳ hưởng (thường là kỳ hiện tại). */
  toPeriodId: string;
  /** `null` = Chưa phân bổ. */
  toCategoryId: string | null;
  /** Kỳ chịu (kỳ tương lai). */
  fromPeriodId: string;
  fromCategoryId: string | null;
  amount: number;
}

export interface AdjustmentRequest {
  periodId: string;
  categoryId: string | null;
  /** Có dấu, ≠ 0: dương tăng hạn mức (phía to), âm giảm (phía from). */
  amount: number;
}

function assertAmount(errors: FieldErrorCollector, amount: number, path = "amount") {
  if (!isYen(amount) || amount <= 0) errors.add(path, "Số tiền phải là số nguyên lớn hơn 0");
}

export function transferSides(req: TransferRequest): MovementSides & { amount: Yen } {
  const errors = new FieldErrorCollector();
  assertAmount(errors, req.amount);
  if (req.fromCategoryId === req.toCategoryId)
    errors.add("toCategoryId", "Danh mục nguồn và đích phải khác nhau");
  errors.throwIfAny("Chuyển ngân sách chưa hợp lệ");
  return {
    fromPeriodId: req.periodId,
    fromCategoryId: req.fromCategoryId,
    toPeriodId: req.periodId,
    toCategoryId: req.toCategoryId,
    toGoalId: null,
    amount: yen(req.amount),
  };
}

export function advanceSides(
  req: AdvanceRequest,
  periods: { from: { start: string }; to: { start: string } },
): MovementSides & { amount: Yen } {
  const errors = new FieldErrorCollector();
  assertAmount(errors, req.amount);
  if (req.fromPeriodId === req.toPeriodId) errors.add("fromPeriodId", "Kỳ chịu phải khác kỳ hưởng");
  else if (periods.from.start <= periods.to.start)
    errors.add("fromPeriodId", "Chỉ được ứng từ một kỳ sau kỳ hưởng");
  errors.throwIfAny("Ứng ngân sách chưa hợp lệ");
  return {
    fromPeriodId: req.fromPeriodId,
    fromCategoryId: req.fromCategoryId,
    toPeriodId: req.toPeriodId,
    toCategoryId: req.toCategoryId,
    toGoalId: null,
    amount: yen(req.amount),
  };
}

export function adjustmentSides(req: AdjustmentRequest): MovementSides & { amount: Yen } {
  const errors = new FieldErrorCollector();
  if (!isYen(req.amount) || req.amount === 0)
    errors.add("amount", "Số tiền điều chỉnh phải khác 0");
  errors.throwIfAny("Điều chỉnh ngân sách chưa hợp lệ");
  const up = req.amount > 0;
  return {
    fromPeriodId: up ? null : req.periodId,
    fromCategoryId: up ? null : req.categoryId,
    toPeriodId: up ? req.periodId : null,
    toCategoryId: up ? req.categoryId : null,
    toGoalId: null,
    amount: yen(Math.abs(req.amount)),
  };
}

/** Reversal chép nguyên các phía + số tiền của bản gốc. Không đảo reversal. */
export function reversalOf(
  original: BudgetMovement,
): MovementSides & { amount: Yen; reversedKind: BaseMovementKind } {
  if (original.kind === "reversal")
    throw new DomainError("CONFLICT", "Không thể đảo một bản ghi đảo");
  return {
    fromPeriodId: original.fromPeriodId,
    fromCategoryId: original.fromCategoryId,
    toPeriodId: original.toPeriodId,
    toCategoryId: original.toCategoryId,
    toGoalId: original.toGoalId,
    fromGoalId: original.fromGoalId ?? null,
    amount: original.amount,
    reversedKind: original.kind,
  };
}

/** Các kỳ mà movement chạm tới (để kiểm tra kỳ đã chốt). */
export function periodsTouched(m: Pick<MovementSides, "fromPeriodId" | "toPeriodId">): string[] {
  return [...new Set([m.fromPeriodId, m.toPeriodId].filter((x): x is string => !!x))];
}

export interface BudgetWarning {
  code: "SOURCE_PERIOD_NEGATIVE" | "SOURCE_CATEGORY_NEGATIVE";
  periodId: string;
  categoryId: string | null;
  remaining: Yen;
}

/**
 * Cảnh báo sau khi ghi (D6): nếu phía nguồn có `remaining < 0` trong kỳ nguồn.
 * `sourceComputation` là kết quả `computeBudgetPeriod` của kỳ nguồn SAU khi đã có movement.
 */
export function sourceWarnings(
  kind: "advance" | "transfer",
  sides: Pick<MovementSides, "fromPeriodId" | "fromCategoryId">,
  sourceComputation: BudgetPeriodComputation,
): BudgetWarning[] {
  if (!sides.fromPeriodId) return [];
  const line = lineFor(sourceComputation, sides.fromCategoryId);
  if (line.remaining >= 0) return [];
  return [
    {
      code: kind === "advance" ? "SOURCE_PERIOD_NEGATIVE" : "SOURCE_CATEGORY_NEGATIVE",
      periodId: sides.fromPeriodId,
      categoryId: sides.fromCategoryId,
      remaining: line.remaining,
    },
  ];
}
