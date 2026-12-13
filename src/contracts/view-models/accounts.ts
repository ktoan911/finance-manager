import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { AccountType } from "../enums";

export interface AccountVM {
  id: string;
  name: string;
  type: AccountType;
  /** Số dư tính đến hết hôm nay (D5: số dư đầu + tổng tác động). Thẻ tín dụng âm = dư nợ. */
  balance: Yen;
  openingBalance: Yen;
  openingDate: LocalDate;
  includeInCashflow: boolean;
  sortOrder: number;
  archived: boolean;
  archivedAt: number | null;
  /** Có giao dịch/kế hoạch → chỉ lưu trữ được, không xóa (D5). */
  hasHistory: boolean;
  transactionCount: number;
  /** Số khoản kế hoạch `planned` đang dùng tài khoản này (hộp thoại lưu trữ). */
  pendingPlannedCount: number;
  /** Ngày giao dịch gần nhất. */
  lastActivityDate: LocalDate | null;
}

export interface AccountsVM {
  asOf: LocalDate;
  accounts: AccountVM[];
  totals: {
    /** Σ số dư tài khoản tính vào dòng tiền, chưa lưu trữ. */
    liquid: Yen;
    /** Σ dư nợ thẻ tín dụng (số dương). */
    creditCardDebt: Yen;
    /** Σ mọi số dư (tài sản ròng đơn giản). */
    net: Yen;
  };
}
