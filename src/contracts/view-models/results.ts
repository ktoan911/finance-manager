/** Dữ liệu trả về trong `Result<T>` của các action. */
import type { AdvisorActionVM } from "../advisor";
import type { LocalDate } from "@/domain/dates";
import type { Currency, Yen } from "@/domain/money";
import type { CurrencyChangeMode } from "../enums";
import type { AccountVM } from "./accounts";
import type { BudgetMovementVM, BudgetLineAmounts } from "./budget";
import type { PlannedItemRef } from "./common";
import type { CategorySettingsVM, CurrencyChangeExampleVM, SettingsVM } from "./settings";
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

/** D18: kết quả (hoặc xem trước khi `dryRun`) của "Đổi đơn vị tiền". */
export interface ChangeCurrencyResult {
  dryRun: boolean;
  from: Currency;
  to: Currency;
  mode: CurrencyChangeMode;
  rateNum: number | null;
  rateDen: number | null;
  /** Số bản ghi có số tiền bị đổi theo bảng (relabel: chỉ `settings`). */
  affected: Record<string, number>;
  affectedTotal: number;
  /** Tối đa 5 bản ghi thực khi xem trước; rỗng khi ghi hoặc phát lại. */
  examples: CurrencyChangeExampleVM[];
  /** Số bản ghi tiền đổi cách hiển thị, theo bảng. Kịch bản đã lưu giữ đơn vị gốc. */
  displayAffected: Record<string, number>;
  isEmpty: boolean;
  /** Dấu vân tay của dữ liệu đã xem, dùng khi gửi xác nhận. */
  previewFingerprint: string | null;
  /** Số kỳ đã chốt cần xem lại và ngày bắt đầu để mở đúng kỳ. */
  flaggedPeriods: number;
  flaggedPeriodStarts: LocalDate[];
  /** null khi `dryRun`. */
  changeId: string | null;
  settings: SettingsVM["settings"];
}

export interface AccountResult {
  account: AccountVM;
}

export interface CategoryResult {
  category: CategorySettingsVM;
}

export interface TransactionResult {
  transaction: TransactionRowVM;
  /**
   * D25b §4: việc AI vừa tự làm sau khi ghi/sửa khoản chi (tự bù chi lố). Thiếu/rỗng = không có.
   * UI hiện toast kèm nút Hoàn tác (`undoAdvisorAction`).
   */
  autoActions?: AdvisorActionVM[];
  /** D54: khoản chi vừa ghi làm danh mục âm (kỳ đang mở) ⇒ form hỏi bù từ đâu. */
  overspend?: OverspendPromptVM;
}

export interface OverspendPromptVM {
  periodStart: LocalDate;
  periodEndExclusive: LocalDate;
  category: { id: string; name: string };
  /** Số đang âm (> 0). */
  over: number;
  /** Danh mục còn dư nhiều nhất (không gồm khoản cố định), tối đa 3. */
  donors: { id: string; name: string; remaining: number }[];
  free: { available: number; spendable: number; reserve: number };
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
