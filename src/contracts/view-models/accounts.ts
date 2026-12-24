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

/**
 * #30 (D28): tiền mặt/ví điện tử đang âm (ngoài đời không thể âm). UI hiện cảnh báo kèm liên kết
 * "Điều chỉnh số dư" (`/tai-khoan/{accountId}/doi-soat`).
 */
export interface AccountBalanceWarningVM {
  code: "NEGATIVE_BALANCE";
  accountId: string;
  accountName: string;
  accountType: AccountType;
  balance: Yen;
  /** Câu hiển thị theo đơn vị sổ, ví dụ "Tiền mặt đang âm −¥6.440. Có thể thiếu giao dịch…". */
  message: string;
}

export interface AccountsVM {
  asOf: LocalDate;
  accounts: AccountVM[];
  /** Cảnh báo số dư âm vô lý (#30), theo thứ tự tài khoản. */
  warnings: AccountBalanceWarningVM[];
  totals: {
    /** Σ số dư tài khoản tính vào dòng tiền, chưa lưu trữ. */
    liquid: Yen;
    /** Σ dư nợ thẻ tín dụng (số dương). */
    creditCardDebt: Yen;
    /** Σ mọi số dư (tài sản ròng đơn giản). */
    net: Yen;
  };
}

/** D55: tài sản ròng theo tháng (cuối mỗi tháng trong 12 tháng + hôm nay). */
export interface NetWorthPointVM {
  date: import("@/domain/dates").LocalDate;
  cash: number;
  books: number;
  receivable: number;
  debt: number;
  net: number;
}

export interface NetWorthVM {
  today: import("@/domain/dates").LocalDate;
  points: NetWorthPointVM[];
  latest: NetWorthPointVM;
  /** So với cuối tháng trước; null khi chưa đủ dữ liệu. */
  changeSinceLastMonth: number | null;
  changeOverRange: number | null;
  rangeStart: import("@/domain/dates").LocalDate;
}
