import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { DateRangeVM } from "./common";

/** D66: một khoản tiền vào (hoặc ra ngoài chi tiêu) trong kỳ. */
export interface PeriodFlowItemVM {
  transactionId: string;
  date: LocalDate;
  amount: Yen;
  label: string;
  accountName: string;
}

/** Các khoản cùng nguồn ("Lương", "Bổ sung Tiết kiệm tự do", "Được trả nợ"…). */
export interface PeriodFlowSourceVM {
  source: string;
  total: Yen;
  items: PeriodFlowItemVM[];
}

export interface UpcomingRecurringVM {
  occurrenceKey: string;
  date: LocalDate;
  label: string;
  direction: "in" | "out";
  amount: Yen;
  accountName: string;
  overdue: boolean;
}

/** Màn Dòng tiền: kỳ hiện tại, từ đầu kỳ đến hết hôm nay. */
export interface PeriodFlowVM {
  today: LocalDate;
  period: DateRangeVM;
  moneyIn: Yen;
  spent: Yen;
  /** Ra khỏi tài khoản mà không phải chi tiêu: lấy ra, điều chỉnh giảm, cho vay, trả nợ gốc. */
  otherOut: Yen;
  remaining: Yen;
  /** Nguồn lớn trước; khoản trong nguồn mới trước. */
  inSources: PeriodFlowSourceVM[];
  otherOutSources: PeriodFlowSourceVM[];
  /** Khoản định kỳ chưa xong, gồm quá hạn, đến hết ngày bắt đầu kỳ sau (ngày lương). */
  upcoming: UpcomingRecurringVM[];
  upcomingUntil: LocalDate;
  /** Khoản sắp thu/chi không phải định kỳ (nhập tay, trả thẻ, trả nợ) trong cùng khoảng. */
  otherUpcomingCount: number;
}
