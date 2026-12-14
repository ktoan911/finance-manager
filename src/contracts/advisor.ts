/**
 * Tư vấn phân bổ thu nhập và đánh giá tháng (D25, đặc tả `docs/superpowers/specs/2026-12-14-ai-center-design.md` §4–§5).
 *
 * - Mọi con số do bộ tính tất định `src/domain/advisor/` tính từ dữ liệu thật (tiền số nguyên, D3).
 *   AI chỉ DIỄN GIẢI (tiêu đề, 3 điểm chính, 3 khuyến nghị gắn id trong phương án), không tạo số mới.
 * - Cùng dữ liệu ⇒ cùng kết quả (không ngẫu nhiên, không phụ thuộc thời điểm ngoài ngày neo).
 * - Đánh giá tháng được lưu (bảng `advisor_reviews`, UNIQUE theo kỳ), tạo lười khi mở app ở kỳ mới.
 * - Áp dụng phương án = đặt hạn mức cơ bản kỳ đích + nạp quỹ, trong một transaction, idempotent,
 *   có `moneyEpoch` (D23). Người dùng luôn xác nhận trước khi gọi.
 *
 * Query (Server Component): `src/server/queries/advisor.ts`
 *   - `getLatestMonthlyReview(): Promise<MonthlyReviewVM | null>`
 *   - `getMonthlyReview({ periodStart }): Promise<MonthlyReviewVM | null>`
 * Action (`src/server/actions/advisor.ts`, trả `Result<T>`):
 *   - `ensureMonthlyReview()` → `Result<EnsureMonthlyReviewResult>` (tạo lười, idempotent theo kỳ)
 *   - `regenerateMonthlyReview(RegenerateMonthlyReviewInput)` → `Result<MonthlyReviewVM>` (giới hạn tần suất)
 *   - `dismissMonthlyReview(DismissMonthlyReviewInput)` → `Result<MonthlyReviewVM>`
 *   - `planAllocation(PlanAllocationInput)` → `Result<AdvisorPlanResult>` (chỉ đọc)
 *   - `applyAllocationPlan(ApplyAllocationPlanInput)` → `Result<ApplyAllocationPlanResult>`
 *
 * D25b (đặc tả `2026-12-15-month-plan-loans-design.md` §2–§4):
 *   Query: `getAdvisorHint()` → `AdvisorHintVM` (thẻ gợi ý theo trang, số hiện tại + trạng thái
 *   đã áp dụng), `getPeriodPlan({ periodStart? })` → `PeriodPlanVM`, `getAdvisorSettings()` →
 *   `AdvisorSettingsVM`, `listAdvisorActions({ limit? })` → `AdvisorActionVM[]`.
 *   Action: `savePeriodPlan(SavePeriodPlanInput)` → `Result<SavePeriodPlanResult>`,
 *   `updateAdvisorSettings(UpdateAdvisorSettingsInput)` → `Result<AdvisorSettingsVM>`,
 *   `undoAdvisorAction(UndoAdvisorActionInput)` → `Result<AdvisorActionVM>`,
 *   `runAdvisorAutomation()` → `Result<AdvisorAutoRunResult>` (tự phân bổ/nạp quỹ khi có tiền).
 *   `createTransaction`/`updateTransaction` trả thêm `autoActions?` (tự bù chi lố, §4).
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { Currency, Yen } from "@/domain/money";
import {
  idSchema,
  idempotencyKeySchema,
  localDateSchema,
  moneyWriteBase,
  nonNegativeYenSchema,
  positiveYenSchema,
} from "./primitives";
import type { SpendingGroup } from "./enums";
import type { CategoryRef, DateRangeVM, GoalRef } from "./view-models/common";

// ---------------------------------------------------------------------------
// Enum
// ---------------------------------------------------------------------------

/**
 * Biến thể phương án: `rule_50_30_20` (MẶC ĐỊNH, D25b: 50 % nhu cầu · 30 % sở thích · 20 % tiết
 * kiệm/trả nợ), `balanced` (Cân bằng), `aggressive` (Tiết kiệm mạnh), `target` (Theo mục tiêu:
 * người dùng nhập số tiết kiệm/kỳ và/hoặc chọn quỹ ưu tiên).
 */
export const ADVISOR_VARIANTS = ["rule_50_30_20", "balanced", "aggressive", "target"] as const;
export type AdvisorVariant = (typeof ADVISOR_VARIANTS)[number];
/** Biến thể mặc định và dùng cho chế độ tự động. */
export const ADVISOR_DEFAULT_VARIANT: AdvisorVariant = "rule_50_30_20";

export const ADVISOR_VARIANT_LABELS: Record<AdvisorVariant, string> = {
  rule_50_30_20: "50/30/20",
  balanced: "Cân bằng",
  aggressive: "Tiết kiệm mạnh",
  target: "Theo mục tiêu",
};

/** Trạng thái đánh giá tháng: chờ xem, đã áp dụng phương án, đã bỏ qua. */
export const ADVISOR_REVIEW_STATUSES = ["pending", "applied", "dismissed"] as const;
export type AdvisorReviewStatus = (typeof ADVISOR_REVIEW_STATUSES)[number];

/**
 * Xô phân bổ theo thứ tự ưu tiên: cố định → thiết yếu → linh hoạt → tiết kiệm/quỹ dự phòng → quỹ mục tiêu.
 * Danh mục nhóm `one_off` hoặc chưa gán nhóm được xếp vào `flexible`.
 */
export const ADVISOR_BUCKETS = ["fixed", "essential", "flexible", "savings", "goals"] as const;
export type AdvisorBucket = (typeof ADVISOR_BUCKETS)[number];

/** Xu hướng chi của danh mục qua các kỳ; `unknown` khi chưa đủ 3 kỳ có dữ liệu. */
export type AdvisorTrend = "up" | "down" | "stable" | "unknown";

/**
 * `ok`: đủ dữ liệu (≥ `ADVISOR_MIN_HISTORY_PERIODS` kỳ đầy đủ).
 * `insufficient_data`: "Chưa đủ dữ liệu" — vẫn có số, nhưng dựa trên ít kỳ hoặc hạn mức hiện tại.
 */
export type AdvisorDataStatus = "ok" | "insufficient_data";

/** Cờ chi tiêu (ngưỡng ở `docs/calculation-rules.md` §9). */
export const ADVISOR_FLAG_CODES = [
  /** Kỳ vừa qua vượt hạn mức ≥ 20 %. */
  "over_limit_strong",
  /** Vượt hạn mức ở ≥ một nửa số kỳ (≥ 3 kỳ có dữ liệu). */
  "often_over_limit",
  /** Tăng đều: xu hướng `up` và 3 kỳ gần nhất không giảm. */
  "rising",
  /** Kỳ vừa qua ≥ 1,5 × trung vị và chênh đủ lớn (khoản bất thường lớn). */
  "unusual_large",
] as const;
export type AdvisorFlagCode = (typeof ADVISOR_FLAG_CODES)[number];

/** Số kỳ lịch sử tối đa / tối thiểu để đánh giá "đủ dữ liệu". */
export const ADVISOR_MAX_HISTORY_PERIODS = 6;
export const ADVISOR_MIN_HISTORY_PERIODS = 2;
/** Giới hạn "Đánh giá lại": cách nhau tối thiểu (ms). */
export const ADVISOR_REGENERATE_COOLDOWN_MS = 10 * 60 * 1000;

// ---------------------------------------------------------------------------
// Đánh giá chi tiêu
// ---------------------------------------------------------------------------

export interface AdvisorFlagVM {
  code: AdvisorFlagCode;
  /** Id danh mục bị gắn cờ (`cat:<id>`, khớp `CategoryAssessmentVM.id`). */
  refId: string;
  /** "Ăn ngoài vượt hạn mức 35 %". */
  message: string;
}

/** Đánh giá một danh mục chi qua tối đa 6 kỳ đã qua. */
export interface CategoryAssessmentVM {
  /** `cat:<categoryId>`: id tham chiếu dùng chung với phương án và lời khuyên AI. */
  id: string;
  category: CategoryRef;
  bucket: Exclude<AdvisorBucket, "savings" | "goals">;
  /** Số kỳ đầy đủ có dữ liệu được dùng để tính (N). */
  periods: number;
  /** Chi tiêu ròng từng kỳ, cũ → mới, khớp `SpendingAssessmentVM.historyPeriods`. */
  series: Yen[];
  /** Trung vị N kỳ (làm tròn xuống). */
  median: Yen;
  /** Trung bình N kỳ (làm tròn xuống). */
  mean: Yen;
  /** Chi của kỳ được đánh giá (kỳ mới nhất trong `series`). */
  last: Yen;
  /** last − median. */
  deltaVsMedian: Yen;
  /** deltaVsMedian / median × 100, 1 chữ số thập phân; null khi median = 0. */
  deltaPct: number | null;
  trend: AdvisorTrend;
  /** Số kỳ chi > hạn mức điều chỉnh (chỉ kỳ đã lưu có hạn mức). */
  overLimitCount: number;
  /** Độ biến động: hệ số biến thiên (độ lệch chuẩn / trung bình × 100), số nguyên; null khi mean = 0. */
  volatilityPct: number | null;
  /** Hạn mức điều chỉnh của kỳ được đánh giá; null nếu kỳ chưa lưu hoặc không đặt hạn mức. */
  lastLimit: Yen | null;
  flags: AdvisorFlagCode[];
}

export interface AdvisorIncomeVM {
  amount: Yen;
  /**
   * `actual` lương đã nhận/khớp, `planned` kế hoạch, `mixed` một phần, `history` trung vị thu nhập
   * các kỳ trước (khi kỳ đích chưa có lương), `none` không có thu nhập nào.
   */
  source: "actual" | "planned" | "mixed" | "history" | "none";
  /** "Theo lương đã nhận", "Dự kiến từ lương chưa nhận", "Theo trung vị thu nhập 6 kỳ"… */
  label: string;
}

/** Đánh giá chi tiêu của kỳ vừa đóng (kỳ được đánh giá) so với lịch sử. */
export interface SpendingAssessmentVM {
  /** Kỳ được đánh giá. */
  period: DateRangeVM;
  /** Các kỳ đầy đủ có dữ liệu dùng để tính, cũ → mới (kỳ cuối = `period` nếu kỳ đó có dữ liệu). */
  historyPeriods: DateRangeVM[];
  dataStatus: AdvisorDataStatus;
  /** "Chưa đủ dữ liệu: mới có 1 kỳ đầy đủ, cần 2." — null khi `ok`. */
  dataNote: string | null;
  /** Thu nhập thực nhận của kỳ được đánh giá (D13.2: số thực tế đã khớp trước, chưa có thì kế hoạch). */
  income: AdvisorIncomeVM;
  totalSpent: Yen;
  /** Trung vị tổng chi các kỳ. */
  medianTotalSpent: Yen;
  /** income − totalSpent (âm = chi vượt thu). */
  saved: Yen;
  /** saved / income × 100, 1 chữ số thập phân; null khi income ≤ 0. */
  savingsRatePct: number | null;
  /** Danh mục chi có dữ liệu hoặc hạn mức, xếp theo `last` giảm dần rồi tên. */
  categories: CategoryAssessmentVM[];
  /** Mọi cờ, xếp theo mức độ (vượt mạnh → bất thường → tăng đều → hay vượt) rồi số tiền. */
  flags: AdvisorFlagVM[];
}

// ---------------------------------------------------------------------------
// Phương án phân bổ
// ---------------------------------------------------------------------------

/** Kỳ ngân sách được áp dụng phương án. */
export interface AdvisorTargetPeriodVM extends DateRangeVM {
  /** Kỳ đã có bản ghi chưa. Chưa có → áp dụng sẽ tạo kỳ theo D6a trước khi ghi. */
  exists: boolean;
  /** Kỳ đã chốt → không áp dụng được (`canApply = false`). */
  closed: boolean;
  /** Bắt đầu kỳ kế tiếp (để UI cho chọn "kỳ sau"). */
  nextPeriodStart: LocalDate;
}

/** Một dòng hạn mức đề xuất cho danh mục chi. */
export interface PlanCategoryLineVM {
  /** `cat:<categoryId>`. */
  id: string;
  category: CategoryRef;
  bucket: Exclude<AdvisorBucket, "savings" | "goals">;
  /** Điểm khởi đầu: trung vị lịch sử (cố định: max(trung vị, khoản định kỳ đã biết)). */
  baseline: Yen;
  /** Hạn mức cơ bản hiện tại của kỳ đích (hoặc mặc định D6a nếu kỳ chưa tạo); null = chưa đặt. */
  currentLimit: Yen | null;
  /** Hạn mức cơ bản đề xuất (đã làm tròn theo bước). */
  proposed: Yen;
  /** proposed − (currentLimit ?? 0). */
  deltaVsCurrent: Yen;
  /** baseline − proposed khi > 0 (phần cắt), ngược lại 0. */
  cut: Yen;
  /**
   * Mức sàn không cắt thấp hơn (cố định = baseline, thiết yếu ≈ 95 % trung vị; có giới hạn ổn
   * định thì ≥ hạn mức hiện tại − 15 %, dữ liệu ít thì = hạn mức hiện tại).
   */
  floor: Yen;
  /**
   * D25a: vì sao dòng bị giữ/giới hạn ("Mới có 1 kỳ dữ liệu đầy đủ: giữ hạn mức hiện tại…",
   * "Giới hạn ổn định: mỗi kỳ chỉ hạ tối đa 15 %…"). Thiếu/null = không có ghi chú (đánh giá cũ không có trường này).
   */
  reason?: string | null;
  /** D25b (#11): đã chi trong kỳ đích tới hôm nay (kỳ đang chạy); đề xuất không thấp hơn số này. Thiếu = 0. */
  spentSoFar?: Yen;
  /** D25b §3: phần hạn mức dành cho khoản đặc biệt gắn danh mục này (đã gồm trong `proposed`). Thiếu = 0. */
  special?: Yen;
  /** D25b (#27): chênh với hạn mức hiện tại nhỏ hơn một bước làm tròn ⇒ giữ nguyên (`proposed = currentLimit`). */
  unchanged?: boolean;
}

/** Một dòng nạp quỹ mục tiêu. */
export interface PlanGoalLineVM {
  /** `goal:<goalId>`. */
  id: string;
  goal: GoalRef;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  held: Yen;
  /** max(0, target − held). */
  remaining: Yen;
  /** Số kỳ còn lại tới hạn (tính cả kỳ đích); null khi không có hạn. */
  periodsLeft: number | null;
  /** Cần mỗi kỳ để kịp hạn = ⌈remaining ÷ periodsLeft⌉; không hạn: ⌈remaining ÷ 12⌉ (gợi ý). */
  neededPerPeriod: Yen;
  /** Số nạp đề xuất kỳ này. */
  proposed: Yen;
  /** proposed ≥ neededPerPeriod. */
  onTrack: boolean;
  /** Được người dùng chọn ưu tiên (biến thể `target`). */
  prioritized: boolean;
}

/** Quỹ dự phòng: mục tiêu = N tháng chi cố định + thiết yếu (mặc định 3, cấu hình được). */
export interface PlanEmergencyVM {
  id: "emergency";
  months: number;
  targetAmount: Yen;
  /** Tiền thanh khoản chưa giữ cho quỹ nào, coi là quỹ dự phòng hiện có (≥ 0). */
  currentAmount: Yen;
  shortfall: Yen;
  /** Phần tiết kiệm kỳ này dành cho dự phòng (nằm trong `savings`, KHÔNG ghi thành movement). */
  proposed: Yen;
}

/** Tổng theo xô (để vẽ thanh xếp chồng). */
export interface PlanBucketVM {
  bucket: AdvisorBucket;
  label: string;
  amount: Yen;
}

/** Một mục trong danh sách cắt giảm, xếp theo tác động (số tiền cắt giảm dần). */
export interface PlanCutVM {
  /** `cat:<categoryId>`. */
  refId: string;
  categoryName: string;
  amount: Yen;
  /** Cắt tối đa còn được tới mức sàn. */
  maxCut: Yen;
  /** D25a: ghi chú khi phần cắt chạm giới hạn ổn định hoặc vượt nó theo yêu cầu; thiếu/null = không có. */
  reason?: string | null;
}

/** D25b §3: một khoản đặc biệt của kỳ trong phương án (lấy trước từ sở thích, rồi tiết kiệm). */
export interface PlanSpecialItemVM {
  /** `special:<itemId>`. */
  id: string;
  itemId: string;
  name: string;
  /** Số tối đa người dùng nhập = hạn mức dành cho khoản này. */
  amount: Yen;
  /** Danh mục gắn; null = danh mục "Khoản đặc biệt tháng này" (tạo khi áp dụng nếu chưa có). */
  category: CategoryRef | null;
  /** Phần lấy từ xô sở thích. */
  fromWants: Yen;
  /** Phần lấy từ xô tiết kiệm (có cảnh báo). Không bao giờ lấy từ nhu cầu. */
  fromSavings: Yen;
}

/** D25b §2: tỷ lệ thực tế của phương án trên thu nhập (%, 1 chữ số). */
export interface PlanRatiosVM {
  /** Cố định + thiết yếu. */
  needsPct: number;
  /** Linh hoạt + khoản đặc biệt. */
  wantsPct: number;
  /** Nạp quỹ + tiết kiệm tự do (+ trả nợ khi có module nợ). */
  savingsPct: number;
  /** D25b: tiền thừa kỳ trước (`carryoverSavings`) so với thu nhập kỳ này; đứng ngoài tỷ lệ 20 %. Thiếu = 0. */
  carryoverPct?: number;
  /** D25b: trả nợ đến hạn trong kỳ / thu nhập (đã gồm trong `savingsPct` của 50/30/20). Thiếu = 0. */
  debtPct?: number;
}

/** D25b: một lần trả nợ đến hạn trong kỳ đích (module Vay & nợ, D27). */
export interface PlanDebtLineVM {
  /** `debt:<loanId>:<ngày>`. */
  id: string;
  loanId: string;
  label: string;
  counterpartyName: string;
  date: LocalDate;
  amount: Yen;
  /** Đến hạn trước hôm nay mà chưa trả. */
  overdue: boolean;
}

/**
 * D25b (#1 #2): áp dụng sẽ làm gì với quỹ. Nạp quỹ chỉ lấy từ "Chưa phân bổ" hiện có của kỳ đích
 * (không bao giờ làm âm); phần thiếu ghi "nạp khi có tiền". Áp dụng lại chỉ ghi phần chênh.
 */
export interface PlanApplyPreviewVM {
  /** "Chưa phân bổ" còn lại của kỳ đích lúc xem (≥ 0; kỳ chưa tạo = 0). */
  unassignedAvailable: Yen;
  goals: {
    goalId: string;
    /** Số phương án muốn nạp kỳ này. */
    target: Yen;
    /** Đã nạp cho kỳ này bởi lần áp dụng trước (tư vấn). */
    alreadyHeld: Yen;
    /** Sẽ nạp ngay (dương) hoặc nhả về Chưa phân bổ (âm) khi áp dụng. */
    holdNow: Yen;
    /** Còn chờ "nạp khi có tiền" sau khi áp dụng. */
    pendingAfter: Yen;
  }[];
  holdNowTotal: Yen;
  pendingTotal: Yen;
  /** Lần áp dụng trước cho kỳ đích (nếu có). */
  previouslyApplied: { appliedAt: number; variant: AdvisorVariant } | null;
  /** Số danh mục sẽ đổi hạn mức cơ bản. */
  allocationsToChange: number;
}

export interface AllocationPlanVM {
  /** `plan:<variant>`: id tham chiếu cho lời khuyên AI. */
  id: string;
  variant: AdvisorVariant;
  /** "Cân bằng" / "Tiết kiệm mạnh" / "Theo mục tiêu". */
  label: string;
  currency: Currency;
  targetPeriod: AdvisorTargetPeriodVM;
  income: AdvisorIncomeVM;
  dataStatus: AdvisorDataStatus;
  /** Bước làm tròn hạn mức (JPY 500, VND 50.000). */
  roundingStep: Yen;
  buckets: PlanBucketVM[];
  categories: PlanCategoryLineVM[];
  goals: PlanGoalLineVM[];
  emergency: PlanEmergencyVM;
  /**
   * Khoản cam kết ngoài danh mục đã trừ khỏi thu nhập trước khi chia. Hiện luôn 0: khoản kế hoạch
   * không gắn danh mục (trả thẻ, chuyển khoản) không bị trừ vì chi thật luôn có danh mục (tránh tính trùng).
   */
  otherCommitments: Yen;
  /** Tiết kiệm tự do (gồm phần dự phòng), không ghi movement: tiền nằm lại "Chưa phân bổ". */
  savings: Yen;
  /** Phần dư sau phân bổ (đệm + phần lẻ do làm tròn). */
  leftover: Yen;
  /** Σ hạn mức + Σ nạp quỹ + tiết kiệm + otherCommitments; luôn ≤ income (khi income > 0). */
  totalAllocated: Yen;
  /** Mục tiêu tiết kiệm của biến thể (Σ quỹ + dự phòng + tự do mong muốn). */
  desiredSavings: Yen;
  /** Tiết kiệm đạt được = Σ nạp quỹ + savings. */
  achievedSavings: Yen;
  /** Đạt được `desiredSavings` không. */
  feasible: boolean;
  /** Tiết kiệm tối đa khả thi khi cắt mọi danh mục về mức sàn. */
  maxFeasibleSavings: Yen;
  /** Danh sách cắt giảm xếp theo tác động. */
  cuts: PlanCutVM[];
  /** Ghi chú theo luật (tiếng Việt), ví dụ "Không đủ để đạt ¥80.000: tối đa ¥52.000". */
  notes: string[];
  /** Kỳ đích có thể áp dụng (`income > 0`, chưa chốt, có ít nhất một dòng). */
  canApply: boolean;
  /** Băm nội dung phương án; gửi kèm khi áp dụng, lệch → CONFLICT "Dữ liệu vừa đổi". */
  planHash: string;
  /** D25b §2: tỷ lệ nhu cầu/sở thích/tiết kiệm; null khi thu nhập = 0. Thiếu ở đánh giá cũ. */
  ratios?: PlanRatiosVM | null;
  /** D25b §3: khoản đặc biệt của kỳ đích. Thiếu = không có. */
  specialItems?: PlanSpecialItemVM[];
  /** D25b (#1 #2): xem trước tác động lên quỹ. Chỉ có ở phương án tính trực tiếp (planAllocation/getAdvisorHint), không có trong đánh giá đã lưu. */
  applyPreview?: PlanApplyPreviewVM;
  /**
   * D25b "tiền thừa kỳ này là tiết kiệm kỳ sau": tiền thừa của kỳ trước (hạn mức chưa tiêu chuyển về
   * tiết kiệm + thu nhập chưa phân bổ − chi vượt), cộng vào xô tiết kiệm của kỳ đích, đứng NGOÀI tỷ lệ
   * 20 % (không tính vào `achievedSavings`, không bao giờ thành hạn mức tiêu). Kỳ trước đã chốt ⇒ số
   * thật trong sổ; chưa chốt ⇒ số dự kiến (`carryoverProjected = true`). Thiếu = 0.
   */
  carryoverSavings?: Yen;
  carryoverProjected?: boolean;
  /**
   * D25b: khoản trả nợ đến hạn trong kỳ đích (gồm quá hạn chưa trả). 50/30/20: tính TRƯỚC trong
   * xô 20 %, phần còn lại mới chia cho quỹ/dự phòng/tiết kiệm; vượt 20 % thì lấy tiếp từ sở thích
   * (có ghi chú), không bao giờ từ nhu cầu. Biến thể khác: trừ khỏi thu nhập như khoản cam kết.
   * Gồm trong `totalAllocated` và trong xô `savings` của `buckets`; KHÔNG gồm trong
   * `savings`/`achievedSavings`. Áp dụng phương án không ghi gì cho khoản này (trả nợ là giao dịch thật).
   */
  debtRepayments?: PlanDebtLineVM[];
  debtTotal?: Yen;
}

/** "Muốn có T sau H kỳ → mỗi kỳ cần bao nhiêu?" */
export interface GoalWhatIfVM {
  targetAmount: Yen;
  periods: number;
  /** Đã có sẵn (held của quỹ được chọn, nếu có). */
  alreadyHeld: Yen;
  /** ⌈(T − đã có) ÷ H⌉. */
  perPeriod: Yen;
  /** perPeriod ≤ maxFeasibleSavings của phương án. */
  feasible: boolean;
  maxFeasibleSavings: Yen;
  /** Gợi ý máy tính lãi tiết kiệm (D15) khi gửi tiết kiệm có kỳ hạn. */
  calculatorHref: string;
}

export interface AdvisorPlanResult {
  plan: AllocationPlanVM;
  /** Chỉ khi input có `goalWhatIf`. */
  goalWhatIf: GoalWhatIfVM | null;
}

// ---------------------------------------------------------------------------
// Đánh giá tháng (persist)
// ---------------------------------------------------------------------------

export interface AdvisorRecommendationVM {
  text: string;
  /**
   * Id trong kết quả bộ tính mà khuyến nghị nói tới: `cat:<id>`, `goal:<id>`, `emergency`,
   * `savings`, `plan:<variant>`; null khi chung chung hoặc AI trả id không tồn tại.
   */
  refId: string | null;
}

/** Diễn giải có cấu trúc (AI hoặc văn bản theo luật khi AI lỗi/chưa cấu hình). */
export interface AdvisorNarrativeVM {
  source: "ai" | "rules";
  /** Model AI đã dùng; null khi `rules`. */
  model: string | null;
  title: string;
  /** Đúng 3 điểm chính (ít hơn khi dữ liệu quá ít). */
  highlights: string[];
  /** Tối đa 3 khuyến nghị. */
  recommendations: AdvisorRecommendationVM[];
  /** Vì sao dùng văn bản theo luật ("Trợ lý AI chưa bật"…); null khi `ai`. */
  fallbackReason: string | null;
}

export interface MonthlyReviewVM {
  id: string;
  /** Kỳ được đánh giá (kỳ vừa đóng). */
  period: DateRangeVM;
  status: AdvisorReviewStatus;
  /** Ngày neo khi tạo/đánh giá lại (hôm nay lúc đó). */
  generatedOn: LocalDate;
  createdAt: number;
  updatedAt: number;
  assessment: SpendingAssessmentVM;
  /** Phương án cho kỳ đích (kỳ sau kỳ được đánh giá): `rule_50_30_20` (mặc định, đầu mảng), `balanced`, `aggressive`. Đánh giá cũ có thể thiếu `rule_50_30_20`. */
  plans: AllocationPlanVM[];
  narrative: AdvisorNarrativeVM;
  /** Biến thể đã áp dụng (status = applied). */
  appliedVariant: AdvisorVariant | null;
  appliedAt: number | null;
  /** Đánh giá lại được ngay chưa (giới hạn tần suất). */
  canRegenerate: boolean;
  /** Thời điểm (ms) được đánh giá lại tiếp; null nếu được ngay. */
  regenerateAvailableAt: number | null;
}

export interface EnsureMonthlyReviewResult {
  /** null khi chưa có kỳ nào đã đóng có dữ liệu (sổ mới). */
  review: MonthlyReviewVM | null;
  /** `true` khi lần gọi này vừa tạo đánh giá. */
  created: boolean;
  /** D25b §4: việc AI vừa tự làm trong lần gọi này (tự phân bổ sau 3 ngày, nạp quỹ khi có tiền). */
  autoActions?: AdvisorActionVM[];
  /** D25b §3: kế hoạch tháng (câu hỏi đầu kỳ) của kỳ hiện tại. */
  periodPlan?: PeriodPlanVM;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

/** "Đánh giá lại" một kỳ đã có đánh giá. Gọi quá dày → CONFLICT kèm `details.retryAfterMs`. */
export const regenerateMonthlyReviewInputSchema = z.object({
  periodStart: localDateSchema,
});
export type RegenerateMonthlyReviewInput = z.input<typeof regenerateMonthlyReviewInputSchema>;

/** Bỏ qua đánh giá (status → dismissed). Đánh giá lại sẽ đưa về `pending`. */
export const dismissMonthlyReviewInputSchema = z.object({
  periodStart: localDateSchema,
});
export type DismissMonthlyReviewInput = z.input<typeof dismissMonthlyReviewInputSchema>;

const planRequestFields = {
  /**
   * Bắt đầu kỳ đích (kỳ đã lưu hoặc kỳ dự kiến theo lịch, D4c). Bỏ trống = kỳ chứa hôm nay, trừ khi
   * kỳ đó đã qua quá nửa (#11) thì là kỳ kế.
   */
  targetPeriodStart: localDateSchema.optional(),
  variant: z.enum(ADVISOR_VARIANTS).default(ADVISOR_DEFAULT_VARIANT),
  /**
   * Số muốn tiết kiệm mỗi kỳ (gồm cả nạp quỹ). `target` dùng thẳng; `aggressive` lấy max(30 %
   * thu nhập, số này). Có giá trị ở hai biến thể này thì được hạ thiết yếu vượt giới hạn ổn định
   * 15 %/kỳ (tới sàn 95 % trung vị) khi không đạt được nếu không cắt.
   */
  desiredSavings: nonNegativeYenSchema.optional(),
  /** Quỹ ưu tiên (thứ tự = thứ tự ưu tiên). Dùng cho `target`; các biến thể khác bỏ qua. */
  priorityGoalIds: z
    .array(idSchema)
    .max(20)
    .refine((ids) => new Set(ids).size === ids.length, "Mỗi quỹ chỉ một lần")
    .default([]),
};

function refineTarget(
  v: { variant: AdvisorVariant; desiredSavings?: unknown; priorityGoalIds: string[] },
  ctx: z.RefinementCtx,
) {
  if (v.variant === "target" && v.desiredSavings === undefined && v.priorityGoalIds.length === 0) {
    ctx.addIssue({
      code: "custom",
      path: ["desiredSavings"],
      message: "Nhập số muốn tiết kiệm mỗi kỳ hoặc chọn quỹ ưu tiên",
    });
  }
}

/** Lập phương án theo yêu cầu (chỉ đọc, không ghi gì). */
export const planAllocationInputSchema = z
  .object({
    ...planRequestFields,
    /** "Muốn có T sau H kỳ": tính số cần mỗi kỳ (tùy chọn gắn quỹ để trừ số đã có). */
    goalWhatIf: z
      .object({
        targetAmount: positiveYenSchema,
        periods: z.coerce.number().int().min(1, "Ít nhất 1 kỳ").max(120, "Tối đa 120 kỳ"),
        goalId: idSchema.optional(),
      })
      .optional(),
  })
  .superRefine(refineTarget);
export type PlanAllocationInput = z.input<typeof planAllocationInputSchema>;
export type PlanAllocationData = z.output<typeof planAllocationInputSchema>;

/**
 * Áp dụng phương án: tính lại đúng phương án theo cùng tham số, so `planHash` (lệch → CONFLICT),
 * tạo kỳ đích nếu chưa có (D6a), ghi hạn mức cơ bản từng danh mục và nạp từng quỹ (`goal_hold` từ
 * Chưa phân bổ) trong MỘT transaction. Gửi lại cùng `idempotencyKey` → bản gốc (`replayed`).
 * `reviewPeriodStart` có giá trị → đánh dấu đánh giá kỳ đó là `applied`.
 */
export const applyAllocationPlanInputSchema = z
  .object({
    ...moneyWriteBase.shape,
    ...planRequestFields,
    idempotencyKey: idempotencyKeySchema,
    planHash: z.string().min(16).max(128),
    reviewPeriodStart: localDateSchema.optional(),
  })
  .superRefine(refineTarget);
export type ApplyAllocationPlanInput = z.input<typeof applyAllocationPlanInputSchema>;
export type ApplyAllocationPlanData = z.output<typeof applyAllocationPlanInputSchema>;

export interface ApplyAllocationPlanResult {
  applicationId: string;
  periodStart: LocalDate;
  periodId: string;
  /** Kỳ đích vừa được tạo trong lần áp dụng này (D6a). */
  periodCreated: boolean;
  variant: AdvisorVariant;
  /** Số danh mục có hạn mức cơ bản thay đổi. */
  allocationsChanged: number;
  /** Các lần nạp quỹ đã ghi. */
  goalHolds: { goalId: string; amount: Yen; movementId: string }[];
  /** D25b (#2): nhả bớt về Chưa phân bổ khi áp dụng lại với số nhỏ hơn. Thiếu = không có. */
  goalReleases?: { goalId: string; amount: Yen; movementId: string }[];
  /** D25b (#1): phần chưa nạp được vì Chưa phân bổ không đủ, ghi "nạp khi có tiền". Thiếu = không có. */
  goalPending?: { goalId: string; amount: Yen }[];
  appliedAt: number;
  /** Trang nên mở để xem kết quả. */
  href: string;
}

// ---------------------------------------------------------------------------
// D25b §3: kế hoạch tháng (câu hỏi đầu kỳ "Tháng này có khoản nào cần dùng tiền không?")
// ---------------------------------------------------------------------------

/**
 * `unanswered`: chưa trả lời. `answered`: đã nhập khoản đặc biệt. `none`: "Không có gì đặc biệt".
 * `auto_skipped`: quá 3 ngày chưa trả lời, tự coi như không có khoản đặc biệt.
 */
export const PERIOD_PLAN_STATUSES = ["unanswered", "answered", "none", "auto_skipped"] as const;
export type PeriodPlanStatus = (typeof PERIOD_PLAN_STATUSES)[number];
/** Số ngày từ đầu kỳ trước khi tự phân bổ khi chưa trả lời. */
export const PERIOD_PLAN_AUTO_DAYS = 3;
export const PERIOD_PLAN_MAX_ITEMS = 20;
export const PERIOD_PLAN_QUESTION = "Tháng này có khoản nào cần dùng tiền không? Tối đa bao nhiêu?";
/** Câu hỏi khi kế hoạch là cho kỳ kế (kỳ hiện tại đã qua quá nửa). */
export const PERIOD_PLAN_QUESTION_NEXT =
  "Kỳ tới có khoản nào cần dùng tiền không? Tối đa bao nhiêu?";
/** Tên danh mục tạo cho khoản đặc biệt không chọn danh mục. */
export const SPECIAL_CATEGORY_NAME = "Khoản đặc biệt tháng này";

export interface SpecialItemVM {
  id: string;
  name: string;
  maxAmount: Yen;
  category: CategoryRef | null;
}

export interface PeriodPlanVM {
  /**
   * Kỳ ngân sách (đã lưu hoặc dự kiến) của kế hoạch. D25b: mặc định là KỲ ĐÍCH của phương án
   * (kỳ chứa hôm nay, hoặc kỳ kế khi kỳ hiện tại đã qua quá nửa — #11), để khoản đặc biệt luôn hiện
   * trong bảng phân bổ đang xem.
   */
  period: DateRangeVM;
  /** Kế hoạch cho kỳ kế (kỳ hiện tại đã qua quá nửa); câu hỏi đổi thành "Kỳ tới…". Thiếu = false. */
  isNextPeriod?: boolean;
  status: PeriodPlanStatus;
  question: string;
  items: SpecialItemVM[];
  total: Yen;
  answeredAt: number | null;
  /** Ngày tự phân bổ nếu chưa trả lời (đầu kỳ + 3 ngày). */
  autoApplyOn: LocalDate;
  /** Lần tự phân bổ gần nhất cho kỳ này (ms); null nếu chưa. */
  autoAppliedAt: number | null;
  /** Hiện câu hỏi trên trang chủ/trợ lý (status = unanswered). */
  shouldAsk: boolean;
}

const specialItemInputSchema = z.object({
  /** Có id = sửa dòng cũ; bỏ trống = dòng mới. */
  id: idSchema.optional(),
  name: z.string().trim().min(1, "Nhập tên khoản").max(60, "Tối đa 60 ký tự"),
  maxAmount: positiveYenSchema,
  categoryId: idSchema.nullish(),
});

/**
 * Lưu câu trả lời cho kỳ (ghi đè toàn bộ danh sách). `items: []` hoặc `noSpecial: true` = "Không có
 * gì đặc biệt". Chế độ tự động bật ⇒ áp dụng lại phương án mặc định (chỉ ghi phần chênh) và trả các
 * việc đã làm trong `autoActions`; tắt ⇒ chỉ lưu, trả phương án mới để người dùng xác nhận.
 */
export const savePeriodPlanInputSchema = z.object({
  ...moneyWriteBase.shape,
  /** Bỏ trống = kỳ đích mặc định của phương án (như `getPeriodPlan`). */
  periodStart: localDateSchema.optional(),
  noSpecial: z.boolean().default(false),
  items: z.array(specialItemInputSchema).max(PERIOD_PLAN_MAX_ITEMS).default([]),
});
export type SavePeriodPlanInput = z.input<typeof savePeriodPlanInputSchema>;
export type SavePeriodPlanData = z.output<typeof savePeriodPlanInputSchema>;

export interface SavePeriodPlanResult {
  plan: PeriodPlanVM;
  /** Phương án mặc định đã tính lại theo khoản đặc biệt. */
  allocation: AllocationPlanVM;
  /** Việc AI đã tự làm (chế độ tự động bật); rỗng khi tắt. */
  autoActions: AdvisorActionVM[];
  /** Cảnh báo theo luật, ví dụ "Khoản đặc biệt lấy ¥10.000 từ tiết kiệm; tiết kiệm còn 15 %". */
  warnings: string[];
}

// ---------------------------------------------------------------------------
// D25b §4: cài đặt "AI tự phân bổ và tự bù", nhật ký "AI đã làm", hoàn tác
// ---------------------------------------------------------------------------

export interface AdvisorSettingsVM {
  /** Mặc định BẬT. Tắt ⇒ quay về đề xuất kèm Xác nhận. */
  autoEnabled: boolean;
  /**
   * Danh mục chính sách `carry` mà người dùng chủ động giữ "chuyển dư sang cùng danh mục". Khi tự
   * động bật, các danh mục `carry` KHÁC được chốt kỳ như "chuyển vào tiết kiệm" (về Chưa phân bổ kỳ kế).
   */
  keepCarryCategoryIds: string[];
  updatedAt: number | null;
}

export const updateAdvisorSettingsInputSchema = z.object({
  autoEnabled: z.boolean().optional(),
  keepCarryCategoryIds: z
    .array(idSchema)
    .max(200)
    .refine((ids) => new Set(ids).size === ids.length, "Mỗi danh mục chỉ một lần")
    .optional(),
});
export type UpdateAdvisorSettingsInput = z.input<typeof updateAdvisorSettingsInputSchema>;

/**
 * `auto_allocate`: tự áp dụng phương án mặc định (hạn mức + nạp quỹ).
 * `goal_settle`: nạp phần "nạp khi có tiền" khi Chưa phân bổ có tiền.
 * `auto_rebalance`: tự bù chi lố bằng chuyển hạn mức (movement `transfer`, lý do "AI tự bù").
 * `rebalance_skipped`: vượt nhưng không bù (vượt nhỏ / sát cuối kỳ / không có nguồn) — chỉ báo, không hoàn tác.
 */
export const ADVISOR_ACTION_KINDS = [
  "auto_allocate",
  "goal_settle",
  "auto_rebalance",
  "rebalance_skipped",
] as const;
export type AdvisorActionKind = (typeof ADVISOR_ACTION_KINDS)[number];

export interface AdvisorActionVM {
  id: string;
  kind: AdvisorActionKind;
  createdAt: number;
  /** Kỳ ngân sách liên quan. */
  period: DateRangeVM | null;
  /** Câu cho toast/nhật ký: "AI đã chuyển ¥2.000 từ Mua sắm sang Ăn ngoài để bù vượt". */
  title: string;
  /** Lý do theo luật. */
  reason: string;
  /** Tổng số tiền của việc (≥ 0). */
  amount: Yen;
  /** Có hoàn tác được không (đã hoàn tác hoặc loại chỉ báo ⇒ false). */
  undoable: boolean;
  undoneAt: number | null;
  /** Trang nên mở để xem. */
  href: string | null;
}

export const listAdvisorActionsInputSchema = z.object({
  limit: z.number().int().min(1).max(100).default(20),
});

/** Hoàn tác một chạm: đảo các movement của việc đó (D6 reversal) và khôi phục hạn mức cơ bản cũ. */
export const undoAdvisorActionInputSchema = z.object({
  id: idSchema,
});
export type UndoAdvisorActionInput = z.input<typeof undoAdvisorActionInputSchema>;

export interface AdvisorAutoRunResult {
  autoActions: AdvisorActionVM[];
}

// ---------------------------------------------------------------------------
// D25b (#4): thẻ gợi ý theo trang đọc số hiện tại
// ---------------------------------------------------------------------------

export interface AdvisorHintVM {
  /**
   * Phương án mặc định tính trực tiếp từ dữ liệu hiện tại cho kỳ đích mặc định (kỳ chứa hôm nay,
   * hoặc kỳ kế khi đã qua quá nửa — cùng kỳ với `getPeriodPlan`); null khi chưa có dữ liệu.
   */
  plan: AllocationPlanVM | null;
  /** Lần áp dụng gần nhất cho kỳ đó; có giá trị ⇒ thẻ hiện "Đã áp dụng ngày dd/MM · Xem". */
  applied: { appliedAt: number; variant: AdvisorVariant; periodStart: LocalDate } | null;
}

export type { SpendingGroup };
