import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { BudgetLineVM } from "./budget";
import type { BalancePointVM, ShortfallVM } from "./cashflow";
import type {
  CategoryRef,
  DateRangeVM,
  MoneyComparison,
  PeriodRefVM,
  PlannedItemRef,
} from "./common";

/** Chi theo danh mục kỳ này so với kỳ trước ("vì sao chi nhiều/ít hơn"). */
export interface CategorySpendComparisonVM extends MoneyComparison {
  category: CategoryRef;
}

/**
 * Tóm tắt ứng kỳ sau trên Tổng quan: "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000".
 * null khi kỳ hiện tại không ứng từ kỳ nào.
 */
export interface AdvanceSummaryVM {
  nextPeriod: DateRangeVM & { periodId: string | null };
  /** Tổng phải bù cho kỳ sau (Σ advanceIn của kỳ hiện tại lấy từ kỳ sau). */
  owedToNextPeriod: Yen;
  /** Σ remaining của kỳ sau trên các danh mục bị ứng, trước các khoản chi mới. */
  nextPeriodRemaining: Yen;
  items: {
    category: CategoryRef | null;
    amount: Yen;
    nextPeriodBase: Yen;
    nextPeriodRemaining: Yen;
  }[];
}

/** Trang Tổng quan (Đợt 1). Luôn tính cho kỳ hiện tại. */
export interface OverviewVM {
  today: LocalDate;
  period: PeriodRefVM;
  nextPayday: LocalDate;
  daysUntilPayday: number;
  /** Ba chỉ số chính, tách riêng (D7). */
  headline: {
    /** Con số ưu tiên: "Còn tiêu được đến kỳ lương". Âm = thiếu hụt. */
    availableUntilPayday: Yen;
    /** Số dư thanh khoản hiện tại. */
    currentBalance: Yen;
    /** Số dư dự kiến thấp nhất từ nay đến hết tầm dự báo. */
    lowestProjected: { date: LocalDate; balance: Yen };
  };
  shortfall: ShortfallVM | null;
  /** Đã chi trong kỳ, so với cùng mốc kỳ trước. */
  spending: {
    thisPeriod: MoneyComparison;
    /** Kỳ trước dùng để so (cùng số ngày đã trôi qua). */
    previousPeriod: DateRangeVM;
    byCategory: CategorySpendComparisonVM[];
  };
  /** Thu trong kỳ (Σ income − không gồm transfer). */
  incomeThisPeriod: Yen;
  /** Chuỗi số dư thực tế + dự báo (cùng định nghĩa với CashflowVM.series). */
  cashflowSeries: BalancePointVM[];
  budget: {
    lines: BudgetLineVM[];
    totals: { adjustedLimit: Yen; spent: Yen; remaining: Yen };
    overspentCount: number;
  };
  advanceSummary: AdvanceSummaryVM | null;
  /** Khoản kế hoạch sắp đến hạn (và quá hạn) trước ngày lương kế, theo ngày. */
  upcoming: PlannedItemRef[];
  /** Có dữ liệu chưa (để hiển thị trạng thái trống). */
  isEmpty: boolean;
}
