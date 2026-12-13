import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { AccountRef, DateRangeVM, PlannedItemRef, TimeFilterNavVM } from "./common";

/**
 * Một dòng cấu thành con số "Còn tiêu được đến kỳ lương" (D7). `amount` có dấu:
 * dương cộng vào, âm trừ đi. Σ amount = availableUntilPayday.
 */
export interface AvailableComponentVM {
  kind: "current_balance" | "confirmed_income" | "planned_expense" | "reserve" | "goal_hold";
  label: string;
  /** Ngày của khoản (null với số dư hiện tại / dự phòng). */
  date: LocalDate | null;
  amount: Yen;
  overdue: boolean;
  plannedItemId: string | null;
  accountId: string | null;
}

/** Thiếu hụt: số dương = số tiền thiếu, kèm ngày và các khoản gây ra (D7). */
export interface ShortfallVM {
  amount: Yen;
  date: LocalDate;
  causes: { label: string; date: LocalDate; amount: Yen; plannedItemId: string | null }[];
}

/** Một sự kiện trong ngày của đường dự báo. `amount` có dấu. */
export interface ForecastEventVM {
  label: string;
  amount: Yen;
  plannedItemId: string | null;
  overdue: boolean;
}

/**
 * Điểm số dư cuối ngày (D7: áp dụng mọi dòng của ngày rồi mới ghi điểm).
 * `kind = 'actual'` cho ngày đã qua/hôm nay (từ giao dịch thật), `'forecast'` cho tương lai.
 * UI vẽ actual nét liền, forecast nét đứt; hôm nay xuất hiện ở cả hai chuỗi để nối liền.
 */
export interface BalancePointVM {
  date: LocalDate;
  balance: Yen;
  kind: "actual" | "forecast";
  inflow: Yen;
  /** Số dương. */
  outflow: Yen;
  events: ForecastEventVM[];
}

export interface CashflowMilestoneVM {
  date: LocalDate;
  kind: "today" | "payday" | "due" | "lowest" | "shortfall";
  label: string;
  amount: Yen | null;
  plannedItemId: string | null;
}

/**
 * Màn Dòng tiền (và nguồn số cho Tổng quan). Gọi `getCashflow({ time })`: bộ lọc CHỈ áp vào phần
 * lịch sử (`historyRange`, các điểm `actual`); mọi con số còn lại luôn tính từ hôm nay.
 */
export interface CashflowVM {
  today: LocalDate;
  /** Phần thực tế của `series`: khoảng lọc cắt tại hết hôm nay. */
  historyRange: DateRangeVM;
  /** Điều hướng + độ phủ dữ liệu của bộ lọc lịch sử (D4c, FE-4/FE-6). */
  historyNav?: TimeFilterNavVM;
  nextPayday: LocalDate;
  daysUntilPayday: number;
  /** Mốc cuối (nửa mở) của đường dự báo = ngày lương kế + tầm nhìn cấu hình. */
  horizonEndExclusive: LocalDate;
  /** Tài khoản thanh khoản được tính (D7: include_in_cashflow và chưa lưu trữ). */
  liquidAccounts: (AccountRef & { balance: Yen })[];
  currentBalance: Yen;
  availableUntilPayday: Yen;
  components: AvailableComponentVM[];
  shortfall: ShortfallVM | null;
  /** Chuỗi thực tế (quá khứ gần → hôm nay) rồi dự báo (hôm nay → horizon). */
  series: BalancePointVM[];
  lowestPoint: { date: LocalDate; balance: Yen };
  /** Số dư dự kiến cuối ngày trước ngày lương kế. */
  projectedBalanceBeforePayday: Yen;
  milestones: CashflowMilestoneVM[];
  /** Khoản kế hoạch đang `planned` trong [quá khứ chưa khớp, horizon), sắp theo ngày. */
  plannedItems: PlannedItemRef[];
  overdueCount: number;
}
