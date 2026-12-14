import type { LocalDate } from "@/domain/dates";
import type { Currency, Yen } from "@/domain/money";
import type { BudgetMode, CurrencyChangeMode, RolloverPolicy } from "../enums";
import type { CategoryRef, GoalRef } from "./common";

export interface CategorySettingsVM extends CategoryRef {
  rolloverPolicy: RolloverPolicy;
  rolloverGoal: GoalRef | null;
  /** D6a: hạn mức mặc định cho kỳ mới; null = không có (danh mục thu luôn null). */
  defaultLimit: Yen | null;
  sortOrder: number;
  archivedAt: number | null;
  /** Đã có giao dịch/hạn mức → chỉ lưu trữ được (D5). */
  hasHistory: boolean;
}

export interface PayScheduleEntryVM {
  payDay: number;
  budgetMode: BudgetMode;
  effectiveFrom: LocalDate;
  createdAt: number;
}

export interface CurrencyChangeEntryVM {
  id: string;
  /** Thời điểm ghi, ms epoch. */
  createdAt: number;
  from: Currency;
  to: Currency;
  mode: CurrencyChangeMode;
  rateNum: number | null;
  rateDen: number | null;
}

export interface CurrencyChangeExampleVM {
  table: string;
  recordId: string | number;
  label: string;
  before: number;
  after: number;
}

export interface SettingsVM {
  owner: { email: string; name: string | null };
  settings: {
    payDay: number;
    budgetMode: BudgetMode;
    reserveAmount: Yen;
    /** D7a: "Dự báo thêm sau ngày lương (ngày)", 0–366, mặc định 14. */
    forecastExtraDays: number;
    /**
     * #33/D28: lương rơi vào thứ Bảy/Chủ nhật/ngày lễ Nhật thì tiền về ngày làm việc trước (mặc định
     * bật). Chỉ đổi ngày tiền về trong dự báo, "Còn tiêu được" và nhãn ngày lương; kỳ giữ nguyên.
     */
    paydayEarly: boolean;
    /** D18: đơn vị tiền của cả ứng dụng; mọi số hiển thị qua `formatMoney(amount, currency)`. */
    currency: Currency;
    onboardingCompleted: boolean;
  };
  /** Lịch lương: đang áp dụng + lịch sử (mới nhất trước). Đổi lịch chỉ áp dụng từ `nextEffectiveFrom` (D4). */
  schedule: {
    current: PayScheduleEntryVM | null;
    history: PayScheduleEntryVM[];
    /** Mốc sớm nhất mà một thay đổi lịch mới có thể áp dụng (= hết kỳ cuối đã tạo). */
    nextEffectiveFrom: LocalDate;
  };
  /** Lịch sử đổi đơn vị (D18), mới nhất trước. */
  currencyChanges: CurrencyChangeEntryVM[];
  categories: CategorySettingsVM[];
  goals: GoalRef[];
}

/** Trạng thái app tối thiểu cho layout/điều hướng (đã thiết lập chưa). */
export interface AppStatusVM {
  moneyEpoch: number;
  onboardingCompleted: boolean;
  /** D18: cho `CurrencyProvider` ở layout. */
  currency: Currency;
  today: LocalDate;
}
