import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { AccountRef, DateRangeVM, GoalRef, PlannedItemRef, TimeFilterNavVM } from "./common";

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
  /** Đợt 2: nguồn của dòng (bỏ trống = như cũ). `recurring`/`card` là khoản ảo chưa có bản ghi. */
  source?: CashflowSourceVM;
  /** Khoản định kỳ ảo: khóa lần (`ruleId:originalDate`), để mở luật/lần tương ứng. */
  occurrenceKey?: string | null;
}

/**
 * Nguồn của một dòng dòng tiền: kế hoạch đã lưu, giao dịch ghi trước, lần định kỳ ảo, trả thẻ ảo,
 * lần trả nợ đến hạn (D27, khoản ảo tính từ trang Vay & nợ).
 */
export type CashflowSourceVM = "planned" | "transaction" | "recurring" | "card" | "loan";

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
  /** Đợt 2: nguồn của sự kiện (bỏ trống = như cũ). */
  source?: CashflowSourceVM;
  /** Lần định kỳ ảo: `ruleId:originalDate`. */
  occurrenceKey?: string | null;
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
  /** #33/D28: ngày lương danh nghĩa khi `nextPayday` (ngày tiền về) bị dời sớm; `null`/vắng nếu không. */
  paydayShiftedFrom?: LocalDate | null;
  daysUntilPayday: number;
  /** Mốc cuối (nửa mở) của đường dự báo = ngày lương kế + tầm nhìn cấu hình. */
  horizonEndExclusive: LocalDate;
  /** Tài khoản thanh khoản được tính (D7: include_in_cashflow và chưa lưu trữ). */
  liquidAccounts: (AccountRef & { balance: Yen })[];
  currentBalance: Yen;
  /**
   * UI2-3: tài khoản thanh khoản đang xem (`getCashflow({ accountIds })`). Khác null thì số dư hiện
   * tại, chuỗi số dư, thấp nhất và mốc chỉ tính các tài khoản này; "Còn tiêu được", dòng cấu thành và
   * thiếu hụt vẫn theo toàn bộ thanh khoản.
   */
  accountScope?: string[] | null;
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
  /**
   * Đợt 2 (D7, D14.1): tiền đang giữ cho quỹ mục tiêu, đã trừ chi tiêu bằng quỹ và đã gồm chuyển dư
   * `to_goal`. Đúng bằng dòng cấu thành `goal_hold` (một lần, không trừ lại).
   */
  goalReserve?: { total: Yen; byGoal: { goal: GoalRef; amount: Yen }[] };
  /**
   * Đợt 2 (D13.1/D13.3): mốc trả thẻ theo kỳ sao kê trong tầm dự báo (và kỳ trả trong 31 ngày qua).
   * `outstanding` = phải trả − đã trả (trả một phần làm giảm ngay); dự báo dùng `outstanding` ở `dueDate`.
   */
  cardPayments?: CardPaymentMilestoneVM[];
  /** Đợt 2 (D13): lần định kỳ chưa sinh kế hoạch, đã đưa vào dự báo dạng ảo (không trùng lần đã sinh). */
  virtualOccurrences?: VirtualOccurrenceVM[];
}

export interface CardPaymentMilestoneVM {
  card: AccountRef;
  /** Khóa kỳ (= ngày chốt). */
  statementKey: string;
  statementRange: DateRangeVM;
  closeDate: LocalDate;
  dueDate: LocalDate;
  paymentAccount: AccountRef | null;
  due: Yen;
  paid: Yen;
  outstanding: Yen;
  /** Đã qua ngày chốt (chưa chốt → "Dự kiến"). */
  closed: boolean;
  overdue: boolean;
  settlement: "nothing_due" | "unpaid" | "partial" | "paid";
  /** Kế hoạch trả thẻ đã lưu (số tiền hiển thị = `outstanding`); null nếu khoản ảo. */
  plannedItemId: string | null;
  virtual: boolean;
}

export interface VirtualOccurrenceVM {
  /** `ruleId:originalDate`. */
  occurrenceKey: string;
  ruleId: string;
  label: string;
  date: LocalDate;
  originalDate: LocalDate;
  direction: "in" | "out";
  amount: Yen;
  account: AccountRef;
  confirmed: boolean;
}
