import type {
  AdjustBudgetInput,
  AdvanceBudgetInput,
  BudgetMovementResult,
  ClosePeriodInput,
  ClosePeriodResult,
  ResolveReviewFlagInput,
  ResolveReviewFlagResult,
  Result,
  ReverseMovementInput,
  SetSpendingGroupsInput,
  SetSpendingGroupsResult,
  SetBaseAllocationsInput,
  SetBaseAllocationsResult,
  SetupBudgetPeriodInput,
  SetupBudgetPeriodResult,
  TransferBudgetInput,
} from "@/contracts";
import type { PreviewSavingsEffectInput, SavingsEffectVM } from "@/contracts/savings-pool";

/** Server action ngân sách, truyền từ page (server) xuống client qua props. */
export interface BudgetActions {
  setupBudgetPeriod: (input: SetupBudgetPeriodInput) => Promise<Result<SetupBudgetPeriodResult>>;
  setBaseAllocations: (input: SetBaseAllocationsInput) => Promise<Result<SetBaseAllocationsResult>>;
  transferBudget: (input: TransferBudgetInput) => Promise<Result<BudgetMovementResult>>;
  advanceBudget: (input: AdvanceBudgetInput) => Promise<Result<BudgetMovementResult>>;
  adjustBudget: (input: AdjustBudgetInput) => Promise<Result<BudgetMovementResult>>;
  reverseMovement: (input: ReverseMovementInput) => Promise<Result<BudgetMovementResult>>;
  closePeriod: (input: ClosePeriodInput) => Promise<Result<ClosePeriodResult>>;
  resolveReviewFlag: (input: ResolveReviewFlagInput) => Promise<Result<ResolveReviewFlagResult>>;
  /** D48: đánh dấu khoản cố định hàng tháng (thiếu = không hiện nút). */
  setSpendingGroups?: (input: SetSpendingGroupsInput) => Promise<Result<SetSpendingGroupsResult>>;
  /** D39: xem trước Tiết kiệm tự do khi đổi hạn mức (thiếu = không hiện dòng này). */
  previewSavingsEffect?: (input: PreviewSavingsEffectInput) => Promise<Result<SavingsEffectVM>>;
}
