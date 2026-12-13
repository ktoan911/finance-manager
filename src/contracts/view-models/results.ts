/** Dữ liệu trả về trong `Result<T>` của các action. */
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { AccountVM } from "./accounts";
import type { BudgetMovementVM, BudgetLineAmounts } from "./budget";
import type { PlannedItemRef } from "./common";
import type { CategorySettingsVM, SettingsVM } from "./settings";
import type { TransactionRowVM } from "./transactions";

export interface OnboardingResult {
  settings: SettingsVM["settings"];
  accountIds: string[];
  categoryIds: string[];
  /** Kỳ ngân sách đầu tiên được tạo. */
  firstPeriodStart: LocalDate;
}

export interface UpdateSettingsResult {
  settings: SettingsVM["settings"];
  /** Khi đổi payDay/budgetMode: lịch mới áp dụng từ ngày này (D4); null nếu không đổi lịch. */
  scheduleEffectiveFrom: LocalDate | null;
}

export interface AccountResult {
  account: AccountVM;
}

export interface CategoryResult {
  category: CategorySettingsVM;
}

export interface TransactionResult {
  transaction: TransactionRowVM;
}

export interface DeleteTransactionResult {
  id: string;
  /** Id các giao dịch bị xóa mềm kèm theo (phí của giao dịch chuyển). */
  alsoDeletedIds: string[];
  deletedAt: number;
}

export interface PlannedItemResult {
  plannedItem: PlannedItemRef & {
    status: "planned" | "matched" | "cancelled";
    matchedTransactionId: string | null;
  };
}

/** Thay đổi `remaining` của một (kỳ, danh mục) do movement gây ra. */
export interface BudgetEffectVM {
  periodStart: LocalDate;
  categoryId: string | null;
  categoryName: string;
  remainingBefore: Yen;
  remainingAfter: Yen;
  /** D6a: kỳ chưa tạo → "Còn lại trước" tính theo hạn mức mặc định ("Dự kiến theo hạn mức mặc định"). */
  projectedFromDefaults: boolean;
}

export interface BudgetMovementResult {
  /** null khi `dryRun`. */
  movement: BudgetMovementVM | null;
  effects: BudgetEffectVM[];
}

export interface SetupBudgetPeriodResult {
  periodId: string;
  periodStart: LocalDate;
  endExclusive: LocalDate;
  /** Allocations đã sinh từ default_limit (rỗng nếu kỳ đã có từ trước). */
  allocations: { categoryId: string; amount: Yen }[];
}

export interface SetBaseAllocationsResult {
  periodStart: LocalDate;
  periodId: string;
  items: { categoryId: string; amount: Yen }[];
}

export interface ClosePeriodResult {
  periodStart: LocalDate;
  periodId: string | null;
  /** true khi `dryRun`: chưa ghi gì. */
  dryRun: boolean;
  closedAt: number | null;
  snapshot: (BudgetLineAmounts & { categoryId: string | null })[];
  rollovers: {
    categoryId: string;
    amount: Yen;
    movementId: string | null;
    destinationLabel: string;
  }[];
  /** Danh mục còn âm: không tự chuyển (D6). */
  overspent: { categoryId: string; remaining: Yen }[];
}

export interface ResolveReviewFlagResult {
  flagId: string;
  resolvedAt: number;
}
