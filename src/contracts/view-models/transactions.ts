import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { TransactionType } from "../enums";
import type { TransactionListQueryData } from "../transaction-filter";
import type { AccountRef, CategoryRef, DateRangeVM, TimeFilterNavVM } from "./common";

export interface TransactionSplitVM {
  id: string;
  category: CategoryRef;
  amount: Yen;
  note: string | null;
}

/** Một giao dịch (dòng danh sách và form sửa dùng chung). */
export interface TransactionRowVM {
  id: string;
  type: TransactionType;
  date: LocalDate;
  /** Luôn > 0, trừ adjustment (có dấu). */
  amount: Yen;
  /**
   * Tác động có dấu lên tài khoản đang lọc (hoặc lên tài khoản chính nếu không lọc):
   * chi/chuyển đi âm, thu/hoàn/chuyển đến dương.
   */
  signedAmount: Yen;
  /** Tài khoản chính (transfer: nguồn). */
  account: AccountRef;
  /** Chỉ transfer: tài khoản đích. */
  toAccount: AccountRef | null;
  merchant: string | null;
  note: string | null;
  splits: TransactionSplitVM[];
  /** Danh mục khi chỉ có một dòng tách; null khi tách nhiều dòng hoặc transfer/adjustment. */
  primaryCategory: CategoryRef | null;
  /** Transfer: giao dịch phí đi kèm. */
  fee: { transactionId: string; amount: Yen; account: AccountRef; category: CategoryRef } | null;
  /** Expense là phí của giao dịch chuyển nào. */
  feeOfTransactionId: string | null;
  /** Khoản kế hoạch đã khớp với giao dịch này. */
  matchedPlannedItemId: string | null;
  /** Thuộc kỳ đã chốt (sửa sẽ tạo cờ xem lại). */
  inClosedPeriod: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface PaginationVM {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

/** Trang Giao dịch: danh sách theo bộ lọc + phân trang. */
export interface TransactionListVM {
  /** Bộ lọc đã chuẩn hóa (dùng lại để dựng URL). */
  query: TransactionListQueryData;
  range: DateRangeVM;
  /** Điều hướng + độ phủ dữ liệu của bộ lọc (D4c, FE-4/FE-6). */
  nav?: TimeFilterNavVM;
  items: TransactionRowVM[];
  pagination: PaginationVM;
  /** Tổng trên toàn bộ kết quả lọc (không chỉ trang hiện tại). */
  totals: {
    income: Yen;
    /** Σ expense − Σ refund (D5). */
    spending: Yen;
    /**
     * #31: phần của `spending` có ngày sau hôm nay (giao dịch ghi trước). "Đã chi" ở Tổng quan chỉ tính
     * đến hết hôm nay nên khác đúng phần này. Vắng = 0.
     */
    spendingAfterToday?: Yen;
    transferCount: number;
  };
  /**
   * Chi − hoàn của từng ngày có trong `items`, tính trên toàn bộ kết quả lọc (ngày bị cắt giữa hai
   * trang vẫn là tổng cả ngày).
   */
  dailySpending: { date: LocalDate; amount: Yen }[];
  /** Lựa chọn cho bộ lọc / form thêm nhanh. */
  options: { accounts: AccountRef[]; categories: CategoryRef[] };
}
