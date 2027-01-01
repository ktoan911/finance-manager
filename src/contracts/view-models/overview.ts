import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { WorkCalendar } from "@/domain/work-calendar";
import type { TimeFilter } from "../time-filter";
import type { AccountBalanceWarningVM } from "./accounts";
import type { BudgetPeriodRefVM, BudgetLineVM } from "./budget";
import type { BalancePointVM, ShortfallVM } from "./cashflow";
import type {
  CategoryRef,
  DateRangeVM,
  MoneyComparison,
  TimeFilterNavVM,
  PeriodRefVM,
  PlannedItemRef,
} from "./common";

export type { AdvanceSummaryVM } from "./budget";
import type { AdvanceSummaryVM } from "./budget";

/** Chi theo danh mục kỳ này so với kỳ trước ("vì sao chi nhiều/ít hơn"). */
export interface CategorySpendComparisonVM extends MoneyComparison {
  category: CategoryRef;
}

/**
 * Trang Tổng quan (Đợt 1). Gọi `getOverview({ time })`; bỏ trống `time` = mặc định theo
 * budgetMode (D4a). Phạm vi tác động của bộ lọc:
 * - `filter` quyết định `spending` (chi tiêu, so sánh cùng mốc kỳ trước), `incomeInRange` và phần
 *   thực tế của `cashflowSeries`.
 * - `budget` và `advanceSummary` dùng kỳ ngân sách ĐÃ LƯU chứa ngày neo của bộ lọc
 *   (`filter.anchor`; tùy chọn: ngày bắt đầu). Kỳ chưa tạo → `budget.isPreview = true`.
 * - `headline`, `shortfall`, `upcoming` và phần dự báo luôn tính từ hôm nay.
 */
export interface OverviewVM {
  today: LocalDate;
  /** Kỳ ngân sách chứa hôm nay (ngữ cảnh "đến kỳ lương"). */
  period: PeriodRefVM;
  nextPayday: LocalDate;
  /**
   * #33/D28: ngày lương danh nghĩa khi `nextPayday` (ngày tiền về) bị dời sớm vì rơi vào cuối
   * tuần/ngày lễ; `null`/vắng khi không dời.
   */
  paydayShiftedFrom?: LocalDate | null;
  daysUntilPayday: number;
  /** Bộ lọc đã chuẩn hóa + khoảng nửa mở tương ứng. */
  filter: {
    time: TimeFilter;
    range: DateRangeVM;
    anchor: LocalDate;
    /** Kỳ trước/sau và độ phủ dữ liệu (D4c, FE-4/FE-6). */
    nav?: TimeFilterNavVM;
  };
  /** Ba chỉ số chính, tách riêng (D7). Luôn tính từ hôm nay. */
  headline: {
    /** Con số ưu tiên: "Còn tiêu được đến kỳ lương". Âm = thiếu hụt. */
    availableUntilPayday: Yen;
    /** Số dư thanh khoản hiện tại. */
    currentBalance: Yen;
    /** Số dư dự kiến thấp nhất từ nay đến hết tầm dự báo. */
    lowestProjected: { date: LocalDate; balance: Yen };
  };
  shortfall: ShortfallVM | null;
  /** #30: tiền mặt/ví điện tử đang âm (số dư đến hết hôm nay). */
  accountWarnings: AccountBalanceWarningVM[];
  /** Đã chi trong khoảng lọc (tính đến hết hôm nay), so với cùng mốc của kỳ trước cùng loại. */
  spending: {
    /** Phần khoảng lọc đã trôi qua: [start, min(endExclusive, hôm nay + 1)). */
    range: DateRangeVM;
    thisPeriod: MoneyComparison;
    /** Khoảng so sánh của kỳ trước (cùng số ngày đã trôi qua). */
    previousPeriod: DateRangeVM;
    byCategory: CategorySpendComparisonVM[];
  };
  /** Thu trong `spending.range` (Σ income, không gồm transfer). */
  incomeInRange: Yen;
  /** Chuỗi số dư: thực tế trên khoảng lọc (≤ hôm nay) + dự báo từ hôm nay (cùng định nghĩa CashflowVM.series). */
  cashflowSeries: BalancePointVM[];
  budget: {
    /** Kỳ ngân sách chứa ngày neo của bộ lọc. */
    period: BudgetPeriodRefVM;
    /** Kỳ chưa tạo: `lines` là bản dự kiến theo hạn mức mặc định (D6a). */
    isPreview: boolean;
    lines: BudgetLineVM[];
    totals: { adjustedLimit: Yen; spent: Yen; remaining: Yen };
    overspentCount: number;
  };
  /** "Bù kỳ sau ¥X · Kỳ sau còn ¥Y" của kỳ ngân sách ở `budget.period`; null nếu không có ứng. */
  advanceSummary: AdvanceSummaryVM | null;
  /** D47: chi tiêu HÔM NAY theo danh mục (chi − hoàn), cho "Hôm nay còn tiêu được". */
  spentToday: { categoryId: string; amount: Yen }[];
  /** D68: chi theo ngày và danh mục từ đầu kỳ ngân sách đến hết hôm nay (để biết ngày nào tiêu lố). */
  spentByDay: { date: LocalDate; categoryId: string; amount: Yen }[];
  /** D68: lịch đi làm / nghỉ để chia mức tiêu hằng ngày. */
  workCalendar: WorkCalendar;
  /** Khoản kế hoạch sắp đến hạn (và quá hạn) trước ngày lương kế, theo ngày. */
  upcoming: PlannedItemRef[];
  /** Chưa có giao dịch nào (để hiển thị trạng thái trống). */
  isEmpty: boolean;
}
