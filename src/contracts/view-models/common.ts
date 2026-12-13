/**
 * Mảnh view-model dùng chung. Mọi VM là dữ liệu thuần (serializable) để truyền từ Server
 * Component sang Client Component: tiền là `Yen` (số nguyên), ngày là `LocalDate`,
 * timestamp là ms epoch (number).
 */
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type {
  AccountType,
  BudgetMode,
  CategoryKind,
  RolloverPolicy,
  SpendingGroup,
  TransactionType,
} from "../enums";

/** Khoảng nửa mở kèm nhãn hiển thị sẵn ("25/11–24/12"). */
export interface DateRangeVM {
  start: LocalDate;
  endExclusive: LocalDate;
  /** Ngày cuối thực tế (= endExclusive − 1), tiện hiển thị. */
  lastDay: LocalDate;
  /** `formatRangeVi`, có năm khi khác năm hiện tại. */
  label: string;
}

export interface AccountRef {
  id: string;
  name: string;
  type: AccountType;
  archived: boolean;
}

export interface CategoryRef {
  id: string;
  name: string;
  kind: CategoryKind;
  spendingGroup: SpendingGroup | null;
  archived: boolean;
}

/** `null` = quỹ "Chưa phân bổ" (D6). */
export type BudgetCategoryRef = CategoryRef | null;

export interface GoalRef {
  id: string;
  name: string;
}

/** So sánh hai giá trị (kỳ này / kỳ trước). `deltaPct` = null khi kỳ trước = 0. */
export interface MoneyComparison {
  current: Yen;
  previous: Yen;
  /** current − previous */
  delta: Yen;
  /** delta / previous × 100, làm tròn 1 chữ số; null khi previous = 0. */
  deltaPct: number | null;
}

/**
 * D6b: kỳ chuyển tiếp (đổi lịch lương) nhận hạn mức mặc định theo tỷ lệ
 * `floor(default_limit × days / fullPeriodDays)`. UI hiện `label`.
 */
export interface TransitionInfoVM {
  /** Số ngày của kỳ chuyển tiếp. */
  days: number;
  /** Số ngày của kỳ đầy đủ đầu tiên theo lịch mới. */
  fullPeriodDays: number;
  /** `true` khi hạn mức bị chia theo tỷ lệ (days < fullPeriodDays). */
  prorated: boolean;
  /** "Kỳ chuyển tiếp N ngày · hạn mức theo tỷ lệ". */
  label: string;
}

/** Độ phủ dữ liệu của một khoảng so với ngày bắt đầu có dữ liệu (`dataStartDate`). */
export type DataCoverage = "none" | "partial" | "full";

/**
 * Điều hướng + độ phủ dữ liệu của bộ lọc thời gian đã resolve (D4c, FE-4/FE-6). Nút trước/sau
 * dùng `prevAnchor`/`nextAnchor` (kỳ đã lưu hoặc lịch có hiệu lực), không tự tính theo payDay.
 */
export interface TimeFilterNavVM {
  /** Ngày neo (= ngày bắt đầu) của kỳ trước cùng loại. */
  prevAnchor: LocalDate;
  /** Ngày neo (= ngày bắt đầu) của kỳ sau cùng loại. */
  nextAnchor: LocalDate;
  /** Ngày sớm nhất có dữ liệu: min(ngày số dư đầu các tài khoản, giao dịch đầu tiên); null nếu chưa có gì. */
  dataStartDate: LocalDate | null;
  /**
   * Khoảng đang xem so với `dataStartDate`: `none` (kết thúc trước ngày có dữ liệu, hoặc chưa có dữ liệu),
   * `partial` (bắt đầu trước ngày có dữ liệu), `full`. UI hiện "kỳ thiếu dữ liệu" thay vì ¥0.
   */
  periodHasData: DataCoverage;
  /** Như trên, cho khoảng của kỳ trước dùng để so sánh. */
  previousPeriodHasData: DataCoverage;
}

/** Kỳ ngân sách/báo cáo đang xem. */
export interface PeriodRefVM extends DateRangeVM {
  /** Id bản ghi `budget_periods`; null nếu kỳ chưa được tạo (chỉ là kỳ tính theo lịch). */
  periodId: string | null;
  mode: BudgetMode;
  isTransition: boolean;
  /** Chỉ kỳ chuyển tiếp (D6b); `null`/bỏ trống với kỳ thường. */
  transition?: TransitionInfoVM | null;
}

/** Một khoản kế hoạch rút gọn (sắp đến hạn, dòng cấu thành…). */
export interface PlannedItemRef {
  id: string;
  date: LocalDate;
  label: string;
  direction: "in" | "out";
  amount: Yen;
  account: AccountRef;
  category: CategoryRef | null;
  confirmed: boolean;
  /** date < hôm nay mà vẫn `planned` (D7: vẫn được tính, gắn cờ quá hạn). */
  overdue: boolean;
  /** Số ngày từ hôm nay (âm nếu quá hạn). */
  daysFromToday: number;
}

/** Lựa chọn cho form (thêm giao dịch nhanh, bộ lọc, chọn quỹ). Gồm cả mục đã lưu trữ (`archived`). */
export interface FormOptionsVM {
  accounts: AccountRef[];
  categories: CategoryRef[];
  goals: GoalRef[];
}

export type {
  AccountType,
  BudgetMode,
  CategoryKind,
  RolloverPolicy,
  SpendingGroup,
  TransactionType,
};
