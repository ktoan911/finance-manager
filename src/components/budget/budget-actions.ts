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
  SetBaseAllocationsInput,
  SetBaseAllocationsResult,
  SetupBudgetPeriodInput,
  SetupBudgetPeriodResult,
  TransferBudgetInput,
} from "@/contracts";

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
}
