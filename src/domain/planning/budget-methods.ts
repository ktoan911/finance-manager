/**
 * Phương pháp ngân sách (Đợt 2): mỗi hàm `preview…` trả về **đề xuất** phân bổ, không ghi gì.
 * Gộp nhiều phương pháp bằng `combineBudgetPreviews` (xem `budget-combine.ts`).
 *
 * Quy ước số tiền trong đề xuất (`AllocationProposal.amount`) là **giá trị tuyệt đối của kỳ**:
 * - đích danh mục → hạn mức cơ bản đề xuất của danh mục trong kỳ (`budget_allocations`);
 * - đích quỹ → tổng tiền giữ cho quỹ **trong kỳ này** (đã giữ + giữ thêm), không phải số cộng dồn.
 * Nhờ giá trị tuyệt đối, hai phương pháp đề xuất cùng một quỹ chỉ tạo **một** dòng giữ: đồng ý thì
 * dùng chung, khác nhau thì người dùng chọn một giá trị. Một đồng giữ cho quỹ chỉ tính một lần.
 *
 * Mọi phép chia dùng số nguyên, làm tròn xuống, phần dư dồn vào phần tử cuối (D3).
 */
import {
  periodContaining,
  type DateRange,
  type LocalDate,
  type PeriodContext,
  type PeriodKind,
} from "../dates";
import {
  allocateByWeights,
  formatMoney,
  splitEvenly,
  subYen,
  sumYen,
  yen,
  ZERO_YEN,
  type Currency,
  type Yen,
} from "../money";
import { ensure, isIntIn, type PlanningIssue } from "./issues";

// ---------------------------------------------------------------------------
// Kiểu dùng chung
// ---------------------------------------------------------------------------

export type AllocationTarget =
  { kind: "category"; categoryId: string } | { kind: "goal"; goalId: string };

/** Khóa đích: `category:<id>` hoặc `goal:<id>`. */
export function targetKey(t: AllocationTarget): string {
  return t.kind === "category" ? `category:${t.categoryId}` : `goal:${t.goalId}`;
}

export const BUDGET_METHODS = [
  "envelope",
  "zero_based",
  "pay_yourself_first",
  "sinking_fund",
  "fifty_thirty_twenty",
  "kakeibo",
] as const;
export type BudgetMethodId = (typeof BUDGET_METHODS)[number];

/** Nguồn tiền của một đề xuất (hiện ở cột "Nguồn" của bảng xem trước). */
export type ProposalSource = "income" | "unassigned" | "current";

export interface AllocationProposal {
  method: BudgetMethodId;
  target: AllocationTarget;
  /** Giá trị tuyệt đối đề xuất cho kỳ (xem đầu file). ≥ 0. */
  amount: Yen;
  source: ProposalSource;
}

export interface MethodPreview<D = unknown> {
  method: BudgetMethodId;
  proposals: AllocationProposal[];
  issues: PlanningIssue[];
  /** Số liệu riêng của phương pháp cho UI. */
  details: D;
}

/** D13.2: nguồn của thu nhập cơ sở. */
export type IncomeSource = "actual" | "planned" | "mixed" | "none";

export interface IncomeBase {
  amount: Yen;
  source: IncomeSource;
}

export interface IncomeItem {
  /** Id lịch lương hoặc khoản kế hoạch thu. */
  id: string;
  /** Số thực nhận theo kế hoạch. */
  plannedAmount: Yen;
  /** Số thực tế khi giao dịch lương đã khớp; `null` = chưa nhận. */
  actualAmount: Yen | null;
}

/**
 * D13.2: thu nhập thực nhận của kỳ. Mỗi khoản dùng số thực tế nếu đã khớp, nếu chưa thì dùng số
 * kế hoạch. `source`: tất cả thực tế → `actual`; không khoản nào thực tế → `planned`; lẫn lộn →
 * `mixed`; danh sách rỗng → `none`. UI ghi rõ nguồn (ví dụ "Dự kiến từ lương chưa nhận" khi khác
 * `actual`).
 */
export function resolveIncomeBase(items: readonly IncomeItem[]): IncomeBase {
  if (items.length === 0) return { amount: ZERO_YEN, source: "none" };
  const actualCount = items.filter((i) => i.actualAmount !== null).length;
  const amount = sumYen(items.map((i) => i.actualAmount ?? i.plannedAmount));
  const source: IncomeSource =
    actualCount === items.length ? "actual" : actualCount === 0 ? "planned" : "mixed";
  return { amount, source };
}

export interface CategoryBudgetState {
  categoryId: string;
  /** Hạn mức cơ bản hiện tại của kỳ (kỳ chưa tạo: hạn mức mặc định D6a). */
  base: Yen;
  /** Đã chi trong kỳ (cho bảng xem trước). */
  spent?: Yen;
  /** Còn lại theo `computeBudgetPeriod` (cho bảng xem trước). */
  remaining?: Yen;
}

export interface GoalBudgetState {
  goalId: string;
  /** Tiền đã giữ cho quỹ **trong kỳ này** (movement từ Chưa phân bổ của kỳ → quỹ). */
  heldThisPeriod: Yen;
  /** Tổng đang giữ của quỹ (mọi kỳ, gồm `heldThisPeriod`). */
  totalHeld: Yen;
  /** Số tiền mục tiêu (> 0) nếu có. */
  target?: Yen | null;
  /** Hạn mục tiêu nếu có. */
  dueDate?: LocalDate | null;
}

/** Trạng thái ngân sách của **một** kỳ, do backend dựng từ D6 (`computeBudgetPeriod`) và quỹ. */
export interface PlanningBudgetState {
  period: DateRange;
  /** `not_created`: kỳ chưa có bản ghi, số liệu là bản xem trước theo D6a. */
  periodStatus: "open" | "closed" | "not_created";
  income: IncomeBase;
  /**
   * Tiền khác đã vào/ra quỹ "Chưa phân bổ" của kỳ, có dấu: chuyển dư `return_unassigned` từ kỳ
   * trước, rút quỹ về Chưa phân bổ… Mặc định 0.
   */
  otherUnassigned?: Yen;
  categories: readonly CategoryBudgetState[];
  goals: readonly GoalBudgetState[];
  /** Đơn vị sổ (D18) để dựng thông điệp; mặc định JPY (#3/D28). Không ảnh hưởng số. */
  currency?: Currency;
}

/** Định dạng tiền trong thông điệp theo đơn vị của `state` (#3/D28). */
export function stateMoney(state: Pick<PlanningBudgetState, "currency">, amount: number): string {
  return formatMoney(amount, state.currency ?? "JPY");
}

// ---------------------------------------------------------------------------
// Zero-based: tiền chưa phân bổ
// ---------------------------------------------------------------------------

export interface UnassignedBreakdown {
  /** = income + otherUnassigned − Σ hạn mức cơ bản − Σ giữ quỹ trong kỳ. Âm = thiếu nguồn. */
  amount: Yen;
  income: IncomeBase;
  otherUnassigned: Yen;
  allocatedToCategories: Yen;
  heldForGoals: Yen;
}

/** Tiền chưa phân bổ của kỳ (KPI "Tiền chưa phân bổ"), kèm các dòng cấu thành. */
export function computeUnassigned(state: PlanningBudgetState): UnassignedBreakdown {
  const other = state.otherUnassigned ?? ZERO_YEN;
  const allocated = sumYen(state.categories.map((c) => c.base));
  const held = sumYen(state.goals.map((g) => g.heldThisPeriod));
  return {
    amount: yen(state.income.amount + other - allocated - held),
    income: state.income,
    otherUnassigned: other,
    allocatedToCategories: allocated,
    heldForGoals: held,
  };
}

function currentAmount(state: PlanningBudgetState, target: AllocationTarget): Yen {
  if (target.kind === "category") {
    return state.categories.find((c) => c.categoryId === target.categoryId)?.base ?? ZERO_YEN;
  }
  return state.goals.find((g) => g.goalId === target.goalId)?.heldThisPeriod ?? ZERO_YEN;
}

/** Giá trị hiện tại của một đích trong kỳ (hạn mức cơ bản hoặc tiền giữ trong kỳ). */
export function currentTargetAmount(state: PlanningBudgetState, target: AllocationTarget): Yen {
  return currentAmount(state, target);
}

export interface ZeroBasedConfig {
  /** Đích nhận toàn bộ phần chưa phân bổ dương (tùy chọn). */
  remainderTo?: AllocationTarget;
}

export interface ZeroBasedDetails {
  unassigned: UnassignedBreakdown;
}

/**
 * Zero-based ("Phân bổ về 0"): tính tiền chưa phân bổ; nếu có `remainderTo` và phần chưa phân bổ
 * > 0 thì đề xuất cộng hết vào đích đó (để chưa phân bổ về 0). Âm → issue `over_allocated`.
 */
export function previewZeroBased(
  state: PlanningBudgetState,
  config: ZeroBasedConfig = {},
): MethodPreview<ZeroBasedDetails> {
  const unassigned = computeUnassigned(state);
  const issues: PlanningIssue[] = [];
  const proposals: AllocationProposal[] = [];
  if (state.income.source === "none") {
    issues.push({ code: "missing_income", message: "Chưa có lương thực nhận trong kỳ này." });
  }
  if (unassigned.amount < 0) {
    issues.push({
      code: "over_allocated",
      message: `Nguồn thiếu ${stateMoney(state, -unassigned.amount)}. Giảm số phân bổ hoặc xem lại nguồn thu.`,
    });
  } else if (config.remainderTo && unassigned.amount > 0) {
    proposals.push({
      method: "zero_based",
      target: config.remainderTo,
      amount: yen(currentAmount(state, config.remainderTo) + unassigned.amount),
      source: "unassigned",
    });
  }
  return { method: "zero_based", proposals, issues, details: { unassigned } };
}

// ---------------------------------------------------------------------------
// Phong bì
// ---------------------------------------------------------------------------

export interface EnvelopeConfig {
  /** Mỗi phong bì ánh xạ tới một danh mục chi. `limit: null` = giữ hạn mức cơ bản hiện tại. */
  envelopes: readonly { categoryId: string; limit: Yen | null }[];
}

export interface EnvelopeRow {
  categoryId: string;
  before: Yen;
  after: Yen;
  /** after − before ("chênh hạn mức"). */
  diff: Yen;
  spent: Yen;
  /** Còn lại sau đổi hạn mức = remaining hiện tại + diff (nếu biết `remaining`). */
  remainingAfter: Yen | null;
}

/**
 * Phong bì: giữ/đặt hạn mức cơ bản theo danh mục. Một danh mục chỉ có một hạn mức gốc trong kỳ →
 * danh mục trùng là issue `duplicate_category` (dòng sau bị bỏ). Hạn mức âm là lỗi dữ liệu.
 */
export function previewEnvelope(
  state: PlanningBudgetState,
  config: EnvelopeConfig,
): MethodPreview<{ rows: EnvelopeRow[] }> {
  const issues: PlanningIssue[] = [];
  const proposals: AllocationProposal[] = [];
  const rows: EnvelopeRow[] = [];
  const seen = new Set<string>();
  for (const env of config.envelopes) {
    if (seen.has(env.categoryId)) {
      issues.push({
        code: "duplicate_category",
        message: "Một danh mục chỉ có một hạn mức gốc trong kỳ.",
        path: `category:${env.categoryId}`,
      });
      continue;
    }
    seen.add(env.categoryId);
    ensure(env.limit === null || env.limit >= 0, "Hạn mức phong bì phải ≥ 0");
    const cat = state.categories.find((c) => c.categoryId === env.categoryId);
    const before = cat?.base ?? ZERO_YEN;
    const after = env.limit ?? before;
    const diff = subYen(after, before);
    rows.push({
      categoryId: env.categoryId,
      before,
      after,
      diff,
      spent: cat?.spent ?? ZERO_YEN,
      remainingAfter: cat?.remaining !== undefined ? yen(cat.remaining + diff) : null,
    });
    proposals.push({
      method: "envelope",
      target: { kind: "category", categoryId: env.categoryId },
      amount: after,
      source: env.limit === null ? "current" : "unassigned",
    });
  }
  return { method: "envelope", proposals, issues, details: { rows } };
}

// ---------------------------------------------------------------------------
// Pay yourself first
// ---------------------------------------------------------------------------

export interface PayYourselfFirstConfig {
  /**
   * - `income` (mặc định): trích từ thu nhập cơ sở trước mọi danh mục; nguồn = thu nhập − tiền đã
   *   giữ trong kỳ cho các quỹ **không** có trong danh sách.
   * - `unassigned`: chỉ trích từ tiền chưa phân bổ; nguồn = chưa phân bổ + tiền đã giữ trong kỳ
   *   của các quỹ trong danh sách (vì phần đó đã bị trừ khỏi chưa phân bổ).
   */
  basis?: "income" | "unassigned";
  /** Thứ tự ưu tiên (Lên/Xuống). `amount` = mức muốn trích cho kỳ (tuyệt đối, ≥ 0). */
  funds: readonly { goalId: string; amount: Yen }[];
}

export interface PayYourselfFirstRow {
  goalId: string;
  requested: Yen;
  /** Đã giữ trong kỳ ("phần đã cấp"). */
  alreadyHeld: Yen;
  /** Tổng giữ đề xuất cho kỳ (≥ alreadyHeld: không tự đề xuất rút). */
  allocated: Yen;
  /** Phần giữ thêm = allocated − alreadyHeld ("phần còn đề xuất"). */
  delta: Yen;
  /** Phần còn thiếu so với mức muốn trích khi hết nguồn. */
  shortfall: Yen;
}

export interface PayYourselfFirstDetails {
  pool: Yen;
  rows: PayYourselfFirstRow[];
  /** Nguồn còn lại sau khi trích hết danh sách. */
  poolRemaining: Yen;
}

/**
 * Pay yourself first: trích quỹ lần lượt theo thứ tự ưu tiên tới khi hết nguồn. Mỗi quỹ nhận
 * `max(đã giữ, min(mức muốn, nguồn còn lại))`; nguồn giảm đúng số đó (không âm). Quỹ trùng trong
 * danh sách là issue `duplicate_goal` (dòng sau bị bỏ).
 */
export function previewPayYourselfFirst(
  state: PlanningBudgetState,
  config: PayYourselfFirstConfig,
): MethodPreview<PayYourselfFirstDetails> {
  const issues: PlanningIssue[] = [];
  const funds: { goalId: string; amount: Yen }[] = [];
  for (const f of config.funds) {
    ensure(f.amount >= 0, "Mức trích phải ≥ 0");
    if (funds.some((x) => x.goalId === f.goalId)) {
      issues.push({
        code: "duplicate_goal",
        message: "Mỗi quỹ chỉ xuất hiện một lần trong thứ tự trích.",
        path: `goal:${f.goalId}`,
      });
      continue;
    }
    funds.push(f);
  }
  const listed = new Set(funds.map((f) => f.goalId));
  const heldOf = (id: string) =>
    state.goals.find((g) => g.goalId === id)?.heldThisPeriod ?? ZERO_YEN;
  const basis = config.basis ?? "income";
  if (basis === "income" && state.income.source === "none") {
    issues.push({ code: "missing_income", message: "Chưa có lương thực nhận trong kỳ này." });
  }
  const pool =
    basis === "income"
      ? state.income.amount -
        sumYen(state.goals.filter((g) => !listed.has(g.goalId)).map((g) => g.heldThisPeriod))
      : computeUnassigned(state).amount + sumYen(funds.map((f) => heldOf(f.goalId)));
  let remaining = Math.max(0, pool);
  const rows: PayYourselfFirstRow[] = [];
  const proposals: AllocationProposal[] = [];
  for (const f of funds) {
    const alreadyHeld = heldOf(f.goalId);
    const allocated = Math.max(alreadyHeld, Math.min(f.amount, remaining));
    remaining = Math.max(0, remaining - allocated);
    const shortfall = Math.max(0, f.amount - allocated);
    rows.push({
      goalId: f.goalId,
      requested: f.amount,
      alreadyHeld,
      allocated: yen(allocated),
      delta: yen(allocated - alreadyHeld),
      shortfall: yen(shortfall),
    });
    if (shortfall > 0) {
      issues.push({
        code: "insufficient_source",
        message: `Nguồn thiếu ${stateMoney(state, shortfall)} cho quỹ này. Có thể trích ${stateMoney(state, allocated)}.`,
        path: `goal:${f.goalId}`,
      });
    }
    proposals.push({
      method: "pay_yourself_first",
      target: { kind: "goal", goalId: f.goalId },
      amount: yen(allocated),
      source: basis,
    });
  }
  return {
    method: "pay_yourself_first",
    proposals,
    issues,
    details: { pool: yen(pool), rows, poolRemaining: yen(remaining) },
  };
}

// ---------------------------------------------------------------------------
// Sinking funds
// ---------------------------------------------------------------------------

/** Kỳ kế tiếp của một kỳ (kỳ bắt đầu đúng tại `period.endExclusive`). */
export type NextPeriodFn = (period: DateRange) => DateRange;

/**
 * Các kỳ ngân sách từ kỳ `current` đến kỳ chứa `dueDate` (bao gồm). Trả `[]` nếu hạn đã qua
 * trước kỳ hiện tại.
 *
 * W2-5 / D4c: kỳ kế tiếp lấy qua `next`. Backend truyền bộ dịch kỳ dùng **kỳ đã lưu** nếu có, nếu
 * không thì lịch lương có hiệu lực (gồm kỳ chuyển tiếp), không dùng `payDay` hiện tại cho mọi kỳ.
 * Dạng `(kind, ctx)` cũ vẫn nhận được, chỉ hợp khi lịch không đổi (test, xem trước thuần).
 */
export function budgetPeriodsUntil(
  current: DateRange,
  dueDate: LocalDate,
  next: NextPeriodFn,
): DateRange[];
export function budgetPeriodsUntil(
  current: DateRange,
  dueDate: LocalDate,
  kind: PeriodKind,
  ctx: PeriodContext,
): DateRange[];
export function budgetPeriodsUntil(
  current: DateRange,
  dueDate: LocalDate,
  nextOrKind: NextPeriodFn | PeriodKind,
  ctx?: PeriodContext,
): DateRange[] {
  const next: NextPeriodFn =
    typeof nextOrKind === "function"
      ? nextOrKind
      : (p) => periodContaining(nextOrKind, p.endExclusive, ctx!);
  if (dueDate < current.start) return [];
  const out: DateRange[] = [current];
  let p = current;
  while (dueDate >= p.endExclusive) {
    const n = next(p);
    ensure(n.start === p.endExclusive && n.endExclusive > n.start, "Kỳ kế tiếp không liền mạch");
    p = n;
    out.push(p);
    ensure(out.length <= 1200, "Hạn mục tiêu quá xa (hơn 1200 kỳ)");
  }
  return out;
}

export type SinkingFundStatus = "ok" | "needs_due_date" | "overdue" | "reached" | "needs_target";

export interface SinkingFundSchedule {
  goalId: string;
  status: SinkingFundStatus;
  /** Còn cần tính từ đầu kỳ hiện tại = mục tiêu − (tổng giữ − giữ trong kỳ). */
  remainingNeed: Yen;
  /** Mốc từng kỳ; tổng bằng `remainingNeed` khi `status = ok`. */
  schedule: { period: DateRange; amount: Yen }[];
  /** Kỳ hiện tại: đã giữ. */
  alreadyHeld: Yen;
  /** Thiếu khi hết hạn (status `overdue`). */
  shortfall: Yen;
}

export interface SinkingFundConfig {
  funds: readonly {
    goalId: string;
    /** Các kỳ còn lại, phần tử đầu là kỳ hiện tại (xem `budgetPeriodsUntil`). */
    periods: readonly DateRange[];
  }[];
}

/**
 * Sinking funds ("Quỹ theo kỳ"): chia số còn cần cho số kỳ còn lại; mỗi kỳ = floor(còn cần / số
 * kỳ), phần dư dồn vào **kỳ cuối** (D3). Ví dụ ¥10.001 / 3 kỳ → ¥3.333, ¥3.333, ¥3.335.
 *
 * "Còn cần" tính từ đầu kỳ hiện tại (không trừ phần đã giữ trong kỳ) để lịch không trôi khi người
 * dùng đã nạp một phần; đề xuất cho kỳ hiện tại = `max(đã giữ trong kỳ, mốc kỳ đầu)`.
 */
export function previewSinkingFunds(
  state: PlanningBudgetState,
  config: SinkingFundConfig,
): MethodPreview<{ funds: SinkingFundSchedule[] }> {
  const issues: PlanningIssue[] = [];
  const proposals: AllocationProposal[] = [];
  const out: SinkingFundSchedule[] = [];
  for (const f of config.funds) {
    const goal = state.goals.find((g) => g.goalId === f.goalId);
    ensure(goal, `Không có quỹ ${f.goalId} trong trạng thái kỳ`);
    const alreadyHeld = goal.heldThisPeriod;
    const base: Omit<SinkingFundSchedule, "status"> = {
      goalId: f.goalId,
      remainingNeed: ZERO_YEN,
      schedule: [],
      alreadyHeld,
      shortfall: ZERO_YEN,
    };
    if (goal.target == null || goal.target <= 0) {
      out.push({ ...base, status: "needs_target" });
      continue;
    }
    const need = goal.target - (goal.totalHeld - alreadyHeld);
    base.remainingNeed = yen(Math.max(0, need));
    if (need <= 0) {
      out.push({ ...base, status: "reached" });
      continue;
    }
    if (goal.dueDate == null) {
      out.push({ ...base, status: "needs_due_date" });
      issues.push({
        code: "needs_due_date",
        message: "Thêm hạn mục tiêu để chia tiền theo kỳ.",
        path: `goal:${f.goalId}`,
      });
      continue;
    }
    if (f.periods.length === 0) {
      out.push({ ...base, status: "overdue", shortfall: yen(Math.max(0, need - alreadyHeld)) });
      issues.push({
        code: "goal_overdue",
        message: `Quỹ đã quá hạn, còn thiếu ${stateMoney(state, Math.max(0, need - alreadyHeld))}.`,
        path: `goal:${f.goalId}`,
      });
      continue;
    }
    const parts = splitEvenly(yen(need), f.periods.length);
    const schedule = f.periods.map((period, i) => ({ period, amount: parts[i]! }));
    out.push({ ...base, status: "ok", schedule });
    proposals.push({
      method: "sinking_fund",
      target: { kind: "goal", goalId: f.goalId },
      amount: yen(Math.max(alreadyHeld, parts[0]!)),
      source: "unassigned",
    });
  }
  return { method: "sinking_fund", proposals, issues, details: { funds: out } };
}

// ---------------------------------------------------------------------------
// 50/30/20
// ---------------------------------------------------------------------------

export const FIFTY_THIRTY_TWENTY_GROUPS = ["needs", "wants", "savings"] as const;
export type FiftyThirtyTwentyGroup = (typeof FIFTY_THIRTY_TWENTY_GROUPS)[number];

/** Nhãn hiển thị, khớp phương án 50/30/20 của trợ lý (D25b, D31). */
export const FIFTY_THIRTY_TWENTY_LABELS: Record<FiftyThirtyTwentyGroup, string> = {
  needs: "Nhu cầu thiết yếu",
  wants: "Sở thích",
  savings: "Tiết kiệm / trả nợ",
};

export const DEFAULT_RATIOS: Record<FiftyThirtyTwentyGroup, number> = {
  needs: 50,
  wants: 30,
  savings: 20,
};

export interface FiftyThirtyTwentyConfig {
  /** Phần trăm nguyên 0–100 mỗi nhóm, tổng phải bằng 100. */
  ratios: Record<FiftyThirtyTwentyGroup, number>;
  assignments: readonly { target: AllocationTarget; group: FiftyThirtyTwentyGroup }[];
  /**
   * Cách chia số tiền nhóm cho các thành viên:
   * - `none` (mặc định): chỉ hiện số tiền nhóm, không đề xuất từng dòng.
   * - `proportional`: theo tỷ lệ giá trị hiện tại của thành viên (tất cả 0 → chia đều).
   * - `even`: chia đều.
   * Phần dư làm tròn dồn vào thành viên cuối (D3).
   */
  distribute?: "none" | "proportional" | "even";
}

export interface FiftyThirtyTwentyGroupRow {
  group: FiftyThirtyTwentyGroup;
  label: string;
  ratio: number;
  /** Số tiền nhóm từ thu nhập cơ sở. */
  amount: Yen;
  /** Đang phân bổ cho thành viên nhóm (hạn mức cơ bản + giữ quỹ trong kỳ). */
  currentAllocated: Yen;
  /** amount − currentAllocated. */
  gap: Yen;
  members: AllocationTarget[];
}

export interface FiftyThirtyTwentyDetails {
  income: IncomeBase;
  /** `true` khi cơ sở chưa phải lương thực nhận đã ghi → nhãn "Dự kiến từ lương chưa nhận". */
  provisional: boolean;
  ratioSum: number;
  groups: FiftyThirtyTwentyGroupRow[];
}

/** Kiểm tra tỷ lệ 50/30/20: nguyên 0–100, tổng 100. */
export function validateRatios(
  ratios: Record<FiftyThirtyTwentyGroup, number>,
): PlanningIssue<"ratio_invalid" | "ratio_sum">[] {
  const issues: PlanningIssue<"ratio_invalid" | "ratio_sum">[] = [];
  for (const g of FIFTY_THIRTY_TWENTY_GROUPS) {
    if (!isIntIn(ratios[g], 0, 100)) {
      issues.push({
        code: "ratio_invalid",
        message: "Tỷ lệ phải là số nguyên từ 0 đến 100.",
        path: `ratios.${g}`,
      });
    }
  }
  if (issues.length > 0) return issues;
  const sum = ratios.needs + ratios.wants + ratios.savings;
  if (sum !== 100) {
    issues.push({
      code: "ratio_sum",
      message: `Tổng tỷ lệ phải bằng 100%. Hiện là ${sum}%.`,
      path: "ratios",
    });
  }
  return issues;
}

/**
 * 50/30/20 trên thu nhập thực nhận (D13.2). Số tiền nhóm = chia `income.amount` theo tỷ lệ bằng
 * phép nguyên, phần dư dồn vào nhóm cuối (Tiết kiệm và trả nợ). Tỷ lệ sai → chỉ trả issues.
 */
export function previewFiftyThirtyTwenty(
  state: PlanningBudgetState,
  config: FiftyThirtyTwentyConfig,
): MethodPreview<FiftyThirtyTwentyDetails> {
  const ratioIssues = validateRatios(config.ratios);
  const ratioSum = FIFTY_THIRTY_TWENTY_GROUPS.reduce(
    (s, g) => s + (Number.isFinite(config.ratios[g]) ? config.ratios[g] : 0),
    0,
  );
  const provisional = state.income.source !== "actual";
  const issues: PlanningIssue[] = [...ratioIssues];
  if (state.income.source === "none") {
    issues.push({ code: "missing_income", message: "Chưa có lương thực nhận trong kỳ này." });
  }
  const details: FiftyThirtyTwentyDetails = {
    income: state.income,
    provisional,
    ratioSum,
    groups: [],
  };
  if (ratioIssues.length > 0) {
    return { method: "fifty_thirty_twenty", proposals: [], issues, details };
  }

  const seen = new Set<string>();
  const members: Record<FiftyThirtyTwentyGroup, AllocationTarget[]> = {
    needs: [],
    wants: [],
    savings: [],
  };
  for (const a of config.assignments) {
    const key = targetKey(a.target);
    if (seen.has(key)) {
      issues.push({
        code: "duplicate_assignment",
        message: "Mỗi danh mục hoặc quỹ chỉ thuộc một nhóm.",
        path: key,
      });
      continue;
    }
    seen.add(key);
    members[a.group].push(a.target);
  }

  const amounts = allocateByWeights(
    state.income.amount,
    FIFTY_THIRTY_TWENTY_GROUPS.map((g) => config.ratios[g]),
  );
  const proposals: AllocationProposal[] = [];
  const distribute = config.distribute ?? "none";
  FIFTY_THIRTY_TWENTY_GROUPS.forEach((group, i) => {
    const amount = amounts[i]!;
    const list = members[group];
    const current = list.map((t) => currentAmount(state, t));
    const currentAllocated = sumYen(current);
    details.groups.push({
      group,
      label: FIFTY_THIRTY_TWENTY_LABELS[group],
      ratio: config.ratios[group],
      amount,
      currentAllocated,
      gap: subYen(amount, currentAllocated),
      members: list,
    });
    if (distribute === "none" || list.length === 0) return;
    const useEven = distribute === "even" || currentAllocated === 0;
    const shares = useEven ? splitEvenly(amount, list.length) : allocateByWeights(amount, current);
    list.forEach((target, j) => {
      proposals.push({
        method: "fifty_thirty_twenty",
        target,
        amount: shares[j]!,
        source: "income",
      });
    });
  });
  return { method: "fifty_thirty_twenty", proposals, issues, details };
}
