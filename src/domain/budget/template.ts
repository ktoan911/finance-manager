/**
 * Cầu nối engine D6 ↔ phương pháp ngân sách (src/domain/planning). Hàm thuần.
 *
 * Dựng `PlanningBudgetState` của một kỳ từ `computeBudgetPeriod`, rồi chạy các `preview…` và
 * `combineBudgetPreviews` (một bộ phân bổ chung; một đồng giữ cho quỹ chỉ tính một lần).
 *
 * Quy ước "Tiền chưa phân bổ" (zero-based) của kỳ:
 *   unassigned = thu nhập cơ sở (D13.2) + U − Σ hạn mức cơ bản
 * với U = `adjustedLimit` của dòng "Chưa phân bổ" trong engine (chuyển dư về, ứng, điều chỉnh,
 * chuyển sang danh mục, giữ/nhả quỹ từ Chưa phân bổ…). Giữ quỹ từ một danh mục lấy tiền trong
 * hạn mức của danh mục đó nên không làm đổi số chưa phân bổ.
 * Domain planning tính `income + otherUnassigned − Σ base − Σ heldThisPeriod`, nên ta đặt
 * `heldThisPeriod = max(0, giữ ròng trong kỳ)` và `otherUnassigned = U + Σ heldThisPeriod`.
 */
import type { DateRange, LocalDate } from "../dates";
import { yen, type Yen } from "../money";
import {
  combineBudgetPreviews,
  previewEnvelope,
  previewFiftyThirtyTwenty,
  previewKakeibo,
  previewPayYourselfFirst,
  previewSinkingFunds,
  previewZeroBased,
  type AllocationTarget,
  type BudgetMethodId,
  type CombinedPlan,
  type ConflictResolution,
  type FiftyThirtyTwentyGroup,
  type IncomeBase,
  type MethodPreview,
  type PlanningBudgetState,
} from "../planning";
import type { BudgetPeriodComputation } from "./compute";

export interface TemplateGoalInput {
  goalId: string;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  /** Tổng đang giữ (xem `goalBalances`). */
  totalHeld: Yen;
  /** Giữ ròng trong kỳ (xem `goalNetForPeriod`), có thể âm. */
  netThisPeriod: Yen;
}

export interface TemplateStateInput {
  period: DateRange;
  periodStatus: PlanningBudgetState["periodStatus"];
  income: IncomeBase;
  computation: BudgetPeriodComputation;
  /** Quỹ đang dùng (chưa lưu trữ). */
  goals: readonly TemplateGoalInput[];
  /** Đơn vị sổ cho thông điệp (#3/D28). */
  currency?: PlanningBudgetState["currency"];
}

/** Trạng thái kỳ cho các phương pháp ngân sách (xem quy ước đầu file). */
export function templateState(input: TemplateStateInput): PlanningBudgetState {
  const goals = input.goals.map((g) => ({
    goalId: g.goalId,
    heldThisPeriod: yen(Math.max(0, g.netThisPeriod)),
    totalHeld: g.totalHeld,
    target: g.targetAmount,
    dueDate: g.targetDate,
  }));
  const heldSum = goals.reduce((s, g) => s + g.heldThisPeriod, 0);
  return {
    period: input.period,
    periodStatus: input.periodStatus,
    income: input.income,
    otherUnassigned: yen(input.computation.unassigned.adjustedLimit + heldSum),
    categories: input.computation.lines.map((l) => ({
      categoryId: l.categoryId!,
      base: l.base,
      spent: l.spent,
      remaining: l.remaining,
    })),
    goals,
    ...(input.currency ? { currency: input.currency } : {}),
  };
}

/** Cấu hình một phương pháp (= `params` đã kiểm bằng Zod ở contract, bỏ `version`). */
export type TemplateMethodConfig =
  | {
      method: "envelope";
      params: { envelopes: readonly { categoryId: string; limit: Yen | null }[] };
    }
  | { method: "zero_based"; params: { remainderTo?: AllocationTarget } }
  | {
      method: "pay_yourself_first";
      params: {
        basis?: "income" | "unassigned";
        funds: readonly { goalId: string; amount: Yen }[];
      };
    }
  | { method: "sinking_fund"; params: { goalIds: readonly string[] } }
  | {
      method: "fifty_thirty_twenty";
      params: {
        ratios: Record<FiftyThirtyTwentyGroup, number>;
        assignments: readonly { target: AllocationTarget; group: FiftyThirtyTwentyGroup }[];
        distribute?: "none" | "proportional" | "even";
      };
    }
  | { method: "kakeibo"; params: Record<string, unknown> };

/** Cấu hình mặc định khi người dùng chọn phương pháp chưa từng lưu cấu hình. */
export function defaultMethodConfig(
  method: BudgetMethodId,
  state: PlanningBudgetState,
): TemplateMethodConfig {
  switch (method) {
    case "envelope":
      return {
        method,
        params: {
          envelopes: state.categories.map((c) => ({ categoryId: c.categoryId, limit: null })),
        },
      };
    case "zero_based":
      return { method, params: {} };
    case "pay_yourself_first":
      return { method, params: { basis: "income", funds: [] } };
    case "sinking_fund":
      return {
        method,
        params: { goalIds: state.goals.filter((g) => g.dueDate && g.target).map((g) => g.goalId) },
      };
    case "fifty_thirty_twenty":
      return {
        method,
        params: {
          ratios: { needs: 50, wants: 30, savings: 20 },
          assignments: [],
          distribute: "none",
        },
      };
    case "kakeibo":
      return { method, params: {} };
  }
}

export interface TemplateRunInput {
  state: PlanningBudgetState;
  /** Thứ tự phương pháp tham gia (thứ tự cột/đóng góp trong bản xem trước). */
  methods: readonly BudgetMethodId[];
  configs: ReadonlyMap<BudgetMethodId, TemplateMethodConfig>;
  resolutions?: Readonly<Record<string, ConflictResolution>>;
  /** Kỳ còn lại (kỳ hiện tại trước) tới kỳ chứa hạn của từng quỹ, cho sinking fund. */
  goalPeriods: ReadonlyMap<string, readonly DateRange[]>;
}

export interface TemplateRun {
  previews: MethodPreview[];
  plan: CombinedPlan;
}

/** Chạy các phương pháp đã chọn trên cùng trạng thái kỳ rồi gộp. Không ghi gì. */
export function runBudgetTemplate(input: TemplateRunInput): TemplateRun {
  const { state } = input;
  const previews: MethodPreview[] = [];
  for (const method of input.methods) {
    const cfg = input.configs.get(method) ?? defaultMethodConfig(method, state);
    switch (cfg.method) {
      case "envelope":
        previews.push(previewEnvelope(state, { envelopes: cfg.params.envelopes }));
        break;
      case "zero_based":
        previews.push(previewZeroBased(state, { remainderTo: cfg.params.remainderTo }));
        break;
      case "pay_yourself_first":
        previews.push(
          previewPayYourselfFirst(state, { basis: cfg.params.basis, funds: cfg.params.funds }),
        );
        break;
      case "sinking_fund": {
        const known = new Set(state.goals.map((g) => g.goalId));
        previews.push(
          previewSinkingFunds(state, {
            funds: cfg.params.goalIds
              .filter((id) => known.has(id))
              .map((goalId) => ({ goalId, periods: input.goalPeriods.get(goalId) ?? [] })),
          }),
        );
        break;
      }
      case "fifty_thirty_twenty":
        previews.push(previewFiftyThirtyTwenty(state, cfg.params));
        break;
      case "kakeibo":
        previews.push(
          previewKakeibo(state, {
            spent: yen(state.categories.reduce((s, c) => s + (c.spent ?? 0), 0)),
          }),
        );
        break;
    }
  }
  return { previews, plan: combineBudgetPreviews(state, previews, input.resolutions ?? {}) };
}
