import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";
import type { MovementKind, PeriodStatus, ReviewFlagReason, RolloverPolicy } from "../enums";
import type { CategoryRef, DateRangeVM, GoalRef, PeriodRefVM, TimeFilterNavVM } from "./common";

/**
 * Các cột của một dòng ngân sách theo D6 — đầu ra của `computeBudgetPeriod` (domain/budget),
 * cũng là cấu trúc của `period_snapshots`.
 * `adjustedLimit = base + adjustments + transferIn − transferOut + advanceIn − advanceOut + rolloverIn − rolloverOut`
 * `remaining = adjustedLimit − spent`
 */
export interface BudgetLineAmounts {
  base: Yen;
  /** Điều chỉnh/ngoại lệ (±). */
  adjustments: Yen;
  transferIn: Yen;
  transferOut: Yen;
  /** Ứng nhận từ kỳ khác. */
  advanceIn: Yen;
  /** Bị kỳ khác ứng (phải bù). */
  advanceOut: Yen;
  rolloverIn: Yen;
  rolloverOut: Yen;
  adjustedLimit: Yen;
  /** Σ dòng tách expense − Σ dòng tách refund trong kỳ (D5). */
  spent: Yen;
  remaining: Yen;
}

export type BudgetLineStatus = "ok" | "near_limit" | "exact" | "over";

/** Một dòng danh mục trên trang Ngân sách / thẻ Tổng quan. */
export interface BudgetLineVM extends BudgetLineAmounts {
  category: CategoryRef & { rolloverPolicy: RolloverPolicy; rolloverGoal: GoalRef | null };
  status: BudgetLineStatus;
  /** spent / adjustedLimit × 100 (làm tròn); null khi adjustedLimit ≤ 0. */
  usedPct: number | null;
  /**
   * Chỉ kỳ đã chốt: chênh "Hiện tại − Số liệu khi chốt" ở từng cột có lệch (cột không lệch thì
   * không có khóa); `null` khi không lệch cột nào. Danh mục không có trong snapshot so với 0.
   * Bỏ trống (undefined) với kỳ chưa chốt.
   */
  snapshotDiff?: BudgetLineDiff | null;
}

/** Chênh từng cột (số sống − snapshot); chỉ có khóa ở cột khác 0. */
export type BudgetLineDiff = Partial<Record<keyof BudgetLineAmounts, Yen>>;

/** Một dòng của snapshot lúc chốt kỳ (`period_snapshots`). `categoryId` null = Chưa phân bổ. */
export interface BudgetLineSnapshot extends BudgetLineAmounts {
  categoryId: string | null;
  /** null với Chưa phân bổ. */
  category: CategoryRef | null;
}

/** "Số liệu khi chốt" (D6: báo cáo đã chốt không bị sửa im lặng). */
export interface ClosedSnapshotVM {
  /** Thời điểm chốt, ISO 8601 UTC. */
  closedAt: string;
  lines: BudgetLineSnapshot[];
}

/** Quỹ "Chưa phân bổ" của kỳ (category NULL), cùng các cột; `spent` luôn 0. */
export type UnassignedFundVM = BudgetLineAmounts;

export interface BudgetMovementSideVM {
  /** null khi phía này là quỹ mục tiêu hoặc không có (adjustment một phía). */
  period: (DateRangeVM & { periodId: string }) | null;
  /** null = Chưa phân bổ (nếu `period` khác null). */
  category: CategoryRef | null;
  goal: GoalRef | null;
}

/** Một dòng lịch sử phân bổ (sổ cái movement). */
export interface BudgetMovementVM {
  id: string;
  kind: MovementKind;
  amount: Yen;
  reason: string;
  from: BudgetMovementSideVM | null;
  to: BudgetMovementSideVM | null;
  createdAt: number;
  /** Movement này đảo movement nào (kind = reversal). */
  reversesMovementId: string | null;
  /** Movement đã bị đảo bởi movement nào. */
  reversedByMovementId: string | null;
  /** Còn đảo được không (chưa bị đảo, không phải reversal). */
  canReverse: boolean;
  /** Chạm vào kỳ đã chốt (đảo sẽ tạo cờ xem lại). */
  touchesClosedPeriod: boolean;
}

export type BudgetWarningCode =
  /** Danh mục đã chi vượt hạn mức sau điều chỉnh. */
  | "CATEGORY_OVERSPENT"
  /** Kỳ này đang bị kỳ trước ứng làm âm (`advanceOut` làm remaining < 0). */
  | "PERIOD_NEGATIVE_FROM_ADVANCE"
  /** Quỹ Chưa phân bổ âm. */
  | "UNASSIGNED_NEGATIVE";

export interface BudgetWarningVM {
  code: BudgetWarningCode;
  message: string;
  categoryId: string | null;
  amount: Yen;
}

export interface ReviewFlagVM {
  id: string;
  reason: ReviewFlagReason;
  message: string;
  transactionId: string | null;
  movementId: string | null;
  createdAt: number;
  resolvedAt: number | null;
}

export interface RolloverPreviewItemVM {
  category: CategoryRef;
  policy: RolloverPolicy;
  amount: Yen;
  /** Mô tả đích ("Ăn ngoài · 25/12–24/01", "Chưa phân bổ · …", "Quỹ du lịch"). */
  destinationLabel: string;
}

/** Thông tin chốt kỳ (D6). */
export interface PeriodClosingVM {
  status: PeriodStatus | "not_created";
  closedAt: number | null;
  /** Kỳ đã kết thúc (hôm nay ≥ endExclusive) và chưa chốt. */
  canClose: boolean;
  /** Lý do chưa chốt được (tiếng Việt). */
  blockers: string[];
  /** Phần dư sẽ chuyển khi chốt (`remaining > 0`). */
  rolloverPreview: RolloverPreviewItemVM[];
  /** Danh mục `remaining < 0`: không tự chuyển, UI liệt kê để bù bằng transfer/advance. */
  overspent: { category: CategoryRef; remaining: Yen }[];
}

/** Kỳ ngân sách kèm trạng thái (`not_created` = chỉ tính theo lịch, chưa có bản ghi). */
export type BudgetPeriodRefVM = PeriodRefVM & { status: PeriodStatus | "not_created" };

/**
 * "Bù kỳ sau ¥4.000 · Kỳ sau còn ¥26.000": các khoản kỳ đang xem đã ứng từ kỳ KẾ TIẾP
 * (advance chưa bị đảo, to = kỳ này, from = kỳ kế). Dùng ở Tổng quan và trang Ngân sách.
 */
export interface AdvanceSummaryVM {
  nextPeriod: DateRangeVM & { periodId: string | null };
  /** Tổng phải bù cho kỳ sau (Σ advance từ kỳ kế vào kỳ này). */
  owedToNextPeriod: Yen;
  /** Σ remaining của kỳ sau trên các danh mục bị ứng, trước các khoản chi mới. */
  nextPeriodRemaining: Yen;
  items: {
    /** null = Chưa phân bổ. */
    category: CategoryRef | null;
    amount: Yen;
    nextPeriodBase: Yen;
    nextPeriodRemaining: Yen;
  }[];
}

/**
 * D6a: kỳ chưa có bản ghi → trang hiện "chưa có ngân sách" + xem trước hạn mức lấy từ
 * `default_limit`; nút "Thiết lập ngân sách" gọi `setupBudgetPeriod`.
 */
export interface BudgetSetupVM {
  /** Bản xem trước allocations sẽ được tạo (danh mục chi đang hoạt động có default_limit). */
  previewAllocations: { category: CategoryRef; amount: Yen }[];
  previewTotal: Yen;
  /** Danh mục chi chưa có hạn mức mặc định (sẽ không có base). */
  categoriesWithoutDefault: CategoryRef[];
}

/** Trang Ngân sách theo kỳ. */
export interface BudgetPeriodVM {
  today: LocalDate;
  /** `status = 'not_created'`: kỳ chỉ tính theo lịch, chưa có bản ghi (periodId = null). */
  period: BudgetPeriodRefVM;
  /**
   * true khi kỳ chưa tạo: `lines` là bản dự kiến với `base` = hạn mức mặc định,
   * nhãn UI "Dự kiến theo hạn mức mặc định".
   */
  isPreview: boolean;
  /** Khác null khi kỳ chưa tạo (D6a). */
  setup: BudgetSetupVM | null;
  previousPeriod: PeriodRefVM | null;
  nextPeriod: PeriodRefVM;
  lines: BudgetLineVM[];
  unassigned: UnassignedFundVM;
  /** Tổng các cột trên mọi dòng danh mục (không gồm Chưa phân bổ). */
  totals: BudgetLineAmounts;
  /** Lịch sử movement chạm vào kỳ này, mới nhất trước. */
  movements: BudgetMovementVM[];
  /** Như ở Tổng quan; null nếu kỳ này không ứng từ kỳ kế. */
  advanceSummary: AdvanceSummaryVM | null;
  warnings: BudgetWarningVM[];
  reviewFlags: ReviewFlagVM[];
  closing: PeriodClosingVM;
  /**
   * Kỳ đã chốt: snapshot bất biến lúc chốt để UI hiện song song "Số liệu khi chốt" và "Hiện tại"
   * (kèm `lines[].snapshotDiff`) khi có cờ xem lại. `null` với kỳ chưa chốt hoặc chưa tạo.
   */
  closedSnapshot?: ClosedSnapshotVM | null;
  /** Kỳ trước/sau (theo kỳ đã lưu hoặc lịch có hiệu lực) và độ phủ dữ liệu của kỳ (FE-4/FE-6). */
  nav?: TimeFilterNavVM;
}
