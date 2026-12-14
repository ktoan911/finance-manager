import type { Result } from "@/contracts";
import type {
  AdvisorPlanResult,
  ApplyAllocationPlanInput,
  ApplyAllocationPlanResult,
  DismissMonthlyReviewInput,
  EnsureMonthlyReviewResult,
  MonthlyReviewVM,
  PlanAllocationInput,
  RegenerateMonthlyReviewInput,
} from "@/contracts/advisor";

/** Server action tư vấn (D25) truyền từ trang server xuống thẻ client. */
export interface AdvisorActions {
  ensure: () => Promise<Result<EnsureMonthlyReviewResult>>;
  regenerate: (input: RegenerateMonthlyReviewInput) => Promise<Result<MonthlyReviewVM>>;
  dismiss: (input: DismissMonthlyReviewInput) => Promise<Result<MonthlyReviewVM>>;
  plan: (input: PlanAllocationInput) => Promise<Result<AdvisorPlanResult>>;
  apply: (input: ApplyAllocationPlanInput) => Promise<Result<ApplyAllocationPlanResult>>;
}
