/**
 * Phương án phân bổ thu nhập kỳ tới (D25 §4.2–§4.3). Hàm thuần, tiền số nguyên, tất định.
 *
 * Xô: cố định → thiết yếu → linh hoạt → tiết kiệm/quỹ dự phòng → từng quỹ mục tiêu.
 * 1. Điểm khởi đầu mỗi danh mục = max(trung vị lịch sử, khoản định kỳ đã biết trong kỳ đích);
 *    chưa có lịch sử → hạn mức hiện tại. Cố định làm tròn LÊN theo bước.
 * 2. Mục tiêu tiết kiệm của biến thể (xem `desiredSavingsFor`).
 * 3. Thiếu thì cắt: trước hết danh mục linh hoạt (tỷ lệ theo dư địa × điểm ưu tiên: biến động
 *    cao, vượt trung vị), rồi thiết yếu (giữ ≥ 95 % trung vị). Hết dư địa mà vẫn thiếu → không
 *    khả thi: tiết kiệm = mức tối đa khả thi, kèm danh sách cắt theo tác động.
 * 4. Làm tròn hạn mức không cố định theo bước bằng largest-remainder; phần lẻ vào "phần dư".
 *    Danh mục có chi thật (trung vị > 0) tối thiểu một bước, không về 0.
 * 5. Chia tiết kiệm: quỹ (ưu tiên → hạn gần → tên) theo số cần/kỳ, rồi dự phòng, còn lại tự do.
 * Bất biến khi thu nhập > 0: Σ hạn mức + Σ nạp quỹ + tiết kiệm + khoản cam kết khác ≤ thu nhập.
 */
import type { LocalDate } from "../dates";
import { formatMoney, yen, type Currency, type Yen } from "../money";
import { allocateByWeights } from "../money";
import type { CategoryBucket } from "./assess";
import { ceilDiv, ceilToStep, roundingStepFor, roundLargestRemainder } from "./stats";

export type AdvisorVariant = "rule_50_30_20" | "balanced" | "aggressive" | "target";

/** Tham số theo biến thể (D25, builder chọn). */
export const VARIANT_RULES: Record<
  AdvisorVariant,
  {
    /** Sàn của danh mục linh hoạt (% điểm khởi đầu). */
    flexibleFloorPct: number;
    /** Tỷ lệ tiết kiệm tối thiểu mong muốn (% thu nhập). */
    minSavingsPct: number;
    /** Số kỳ để lấp đầy quỹ dự phòng (0 = không tự dành). */
    emergencyFillPeriods: number;
    /** Phần dư sau khi đủ mục tiêu: `leftover` (đệm) hay dồn vào tiết kiệm. */
    surplusTo: "leftover" | "savings";
  }
> = {
  rule_50_30_20: {
    flexibleFloorPct: 0,
    minSavingsPct: 20,
    emergencyFillPeriods: 12,
    surplusTo: "savings",
  },
  balanced: {
    flexibleFloorPct: 80,
    minSavingsPct: 20,
    emergencyFillPeriods: 12,
    surplusTo: "leftover",
  },
  aggressive: {
    flexibleFloorPct: 60,
    minSavingsPct: 30,
    emergencyFillPeriods: 6,
    surplusTo: "savings",
  },
  target: {
    flexibleFloorPct: 50,
    minSavingsPct: 0,
    emergencyFillPeriods: 0,
    surplusTo: "leftover",
  },
};

/** Thiết yếu giữ ≥ 95 % điểm khởi đầu. */
export const ESSENTIAL_FLOOR_PCT = 95;
/**
 * Giới hạn ổn định (D25a): khi đủ dữ liệu, mỗi kỳ chỉ hạ hạn mức cố định/thiết yếu tối đa 15 % so
 * với hạn mức hiện tại. Ngoại lệ: người dùng tự nhập số tiết kiệm (biến thể Tiết kiệm mạnh hoặc
 * Theo mục tiêu) mà không đạt được nếu không cắt thêm — khi đó được hạ tiếp tới mức sàn 95 %.
 */
export const ESSENTIAL_MAX_DROP_PCT = 15;
/** Số kỳ đầy đủ tối thiểu để tin lịch sử (dưới mức này không hạ cố định/thiết yếu). */
export const TRUSTED_HISTORY_PERIODS = 2;
/** Quỹ dự phòng = 3 tháng chi cố định + thiết yếu (mặc định). */
export const DEFAULT_EMERGENCY_MONTHS = 3;
/** Quỹ không có hạn: gợi ý góp đủ trong 12 kỳ. */
export const NO_DEADLINE_PERIODS = 12;

export interface PlanCategoryInput {
  id: string;
  name: string;
  bucket: CategoryBucket;
  /** Trung vị lịch sử (0 nếu chưa có). */
  median: Yen;
  /** Số kỳ có dữ liệu (0 → dùng `currentLimit`). */
  periods: number;
  volatilityPct: number | null;
  /** Chi kỳ gần nhất (để ưu tiên cắt danh mục đang vượt trung vị). */
  last: Yen;
  /** Hạn mức cơ bản hiện tại của kỳ đích (hoặc mặc định D6a); null = chưa đặt. */
  currentLimit: Yen | null;
  /** Khoản định kỳ đã biết trong kỳ đích cho danh mục này. */
  commitment: Yen;
  /** D25b (#11): đã chi trong kỳ đích tới hôm nay (kỳ đang chạy). Đề xuất không thấp hơn. */
  spentSoFar?: Yen;
}

/** D25b §3: khoản đặc biệt của kỳ (số tối đa người dùng nhập). */
export interface PlanSpecialInput {
  id: string;
  name: string;
  amount: Yen;
  /** Danh mục gắn (có trong `categories`); null = danh mục "Khoản đặc biệt tháng này". */
  categoryId: string | null;
}

export interface PlanGoalInput {
  id: string;
  name: string;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  held: Yen;
  /** Số kỳ từ kỳ đích tới kỳ chứa hạn (gồm cả hai, ≥ 1); null khi không có hạn. */
  periodsLeft: number | null;
  /**
   * D25b: phần đã nạp ròng TRONG kỳ đích (gồm trong `held`). Số cần/kỳ tính theo số giữ đầu kỳ
   * (`held − heldThisPeriod`) để áp dụng lại không làm đổi mục tiêu của chính kỳ đó.
   */
  heldThisPeriod?: Yen;
}

export interface PlanInput {
  variant: AdvisorVariant;
  currency: Currency;
  income: Yen;
  /**
   * Số kỳ lịch sử đầy đủ. Dưới `TRUSTED_HISTORY_PERIODS` ⇒ không hạ hạn mức cố định/thiết yếu
   * dưới hạn mức hiện tại (chỉ điều chỉnh nhóm linh hoạt).
   */
  fullPeriods: number;
  /** Chi định kỳ không gắn danh mục trong kỳ đích. */
  otherCommitments: Yen;
  categories: readonly PlanCategoryInput[];
  goals: readonly PlanGoalInput[];
  /** Tiền thanh khoản chưa giữ cho quỹ (coi là quỹ dự phòng hiện có). */
  liquidUnreserved: Yen;
  emergencyMonths?: number;
  /**
   * Số tiết kiệm/kỳ người dùng tự nhập: biến thể `target` dùng thẳng; `aggressive` lấy
   * max(30 % thu nhập, số này). Có giá trị ở hai biến thể này thì được vượt giới hạn ổn định.
   */
  desiredSavings?: Yen;
  priorityGoalIds?: readonly string[];
  /** D25b §3: khoản đặc biệt — lấy trước từ sở thích, rồi tiết kiệm; không bao giờ từ nhu cầu. */
  specialItems?: readonly PlanSpecialInput[];
  /**
   * D25b: tiền thừa kỳ trước, cộng vào xô tiết kiệm, đứng ngoài tỷ lệ 20 % và ngoài
   * `achievedSavings`/tổng thu nhập; không bao giờ thành hạn mức tiêu.
   */
  carryoverSavings?: Yen;
  /**
   * D25b: trả nợ đến hạn trong kỳ đích (D27). 50/30/20: tính trước trong xô 20 %, vượt thì lấy tiếp
   * từ sở thích (không bao giờ từ nhu cầu). Biến thể khác: trừ khỏi thu nhập như khoản cam kết.
   */
  debtRepayments?: readonly PlanDebtInput[];
}

export interface PlanDebtInput {
  id: string;
  loanId: string;
  label: string;
  counterpartyName: string;
  date: LocalDate;
  amount: Yen;
  overdue: boolean;
}

export interface PlanCategoryLine {
  id: string;
  categoryId: string;
  name: string;
  bucket: CategoryBucket;
  baseline: Yen;
  floor: Yen;
  currentLimit: Yen | null;
  proposed: Yen;
  deltaVsCurrent: Yen;
  cut: Yen;
  /** Vì sao hạn mức được giữ/giới hạn (giới hạn ổn định, dữ liệu ít…); null nếu không có. */
  reason: string | null;
  /** Đã chi trong kỳ đích tới hôm nay (#11). */
  spentSoFar: Yen;
  /** Phần của khoản đặc biệt gắn danh mục này (đã gồm trong `proposed`). */
  special: Yen;
  /** Chênh với hạn mức hiện tại < 1 bước ⇒ giữ nguyên (#27). */
  unchanged: boolean;
}

export interface PlanSpecialLine {
  id: string;
  itemId: string;
  name: string;
  amount: Yen;
  categoryId: string | null;
  fromWants: Yen;
  fromSavings: Yen;
}

export interface PlanGoalLine {
  id: string;
  goalId: string;
  name: string;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  held: Yen;
  remaining: Yen;
  periodsLeft: number | null;
  neededPerPeriod: Yen;
  proposed: Yen;
  onTrack: boolean;
  prioritized: boolean;
}

export interface PlanEmergency {
  months: number;
  targetAmount: Yen;
  currentAmount: Yen;
  shortfall: Yen;
  proposed: Yen;
}

export interface PlanCut {
  refId: string;
  categoryName: string;
  amount: Yen;
  maxCut: Yen;
  /** Ghi chú khi phần cắt bị giới hạn hoặc vượt giới hạn ổn định; null nếu không có. */
  reason: string | null;
}

export interface AllocationPlan {
  variant: AdvisorVariant;
  roundingStep: Yen;
  income: Yen;
  categories: PlanCategoryLine[];
  goals: PlanGoalLine[];
  emergency: PlanEmergency;
  otherCommitments: Yen;
  savings: Yen;
  leftover: Yen;
  totalAllocated: Yen;
  desiredSavings: Yen;
  achievedSavings: Yen;
  feasible: boolean;
  maxFeasibleSavings: Yen;
  cuts: PlanCut[];
  buckets: { bucket: CategoryBucket | "savings" | "goals"; amount: Yen }[];
  notes: string[];
  /** Thu nhập > 0 và có ít nhất một dòng hạn mức/nạp quỹ. */
  applicable: boolean;
  /** Khoản đặc biệt (đã gồm trong hạn mức danh mục gắn, hoặc trong `uncategorizedSpecial`). */
  specialItems: PlanSpecialLine[];
  /** Σ khoản đặc biệt không gắn danh mục (hạn mức của danh mục "Khoản đặc biệt tháng này"). */
  uncategorizedSpecial: Yen;
  /** Tỷ lệ trên thu nhập (%, 1 chữ số); null khi thu nhập = 0. */
  ratios: {
    needsPct: number;
    wantsPct: number;
    /** 50/30/20: tiết kiệm + trả nợ; biến thể khác: chỉ tiết kiệm. */
    savingsPct: number;
    carryoverPct: number;
    debtPct: number;
  } | null;
  /** Trả nợ đến hạn trong kỳ đích (gồm trong `totalAllocated` và xô `savings` của `buckets`). */
  debtRepayments: PlanDebtInput[];
  debtTotal: Yen;
  /** Tiền thừa kỳ trước (đứng ngoài 20 %). */
  carryoverSavings: Yen;
}

const cmpStr = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Thứ tự quỹ: ưu tiên (theo thứ tự chọn) → có hạn (gần trước) → không hạn → tên → id. */
function orderGoals(goals: readonly PlanGoalInput[], priority: readonly string[]) {
  const rank = new Map(priority.map((id, i) => [id, i]));
  return [...goals].sort((a, b) => {
    const ra = rank.get(a.id) ?? Infinity;
    const rb = rank.get(b.id) ?? Infinity;
    if (ra !== rb) return ra - rb;
    if (a.targetDate !== b.targetDate) {
      if (a.targetDate === null) return 1;
      if (b.targetDate === null) return -1;
      return cmpStr(a.targetDate, b.targetDate);
    }
    return a.name.localeCompare(b.name, "vi") || cmpStr(a.id, b.id);
  });
}

function neededPerPeriod(g: PlanGoalInput, step: number): { remaining: Yen; needed: Yen } {
  if (g.targetAmount === null) return { remaining: yen(0), needed: yen(0) };
  const remaining = Math.max(0, g.targetAmount - g.held);
  const atStart = Math.max(0, g.targetAmount - (g.held - Math.max(0, g.heldThisPeriod ?? 0)));
  const periods = g.periodsLeft ?? NO_DEADLINE_PERIODS;
  const raw = ceilDiv(atStart, Math.max(1, periods));
  // Làm tròn lên theo bước cho dễ nhớ, nhưng không vượt số còn thiếu đầu kỳ.
  return { remaining: yen(remaining), needed: yen(Math.min(atStart, ceilToStep(raw, step))) };
}

/**
 * Cắt `need` từ các dòng theo trọng số, mỗi dòng không quá `cap`. Lặp tới khi đủ hoặc hết dư địa.
 * Trả về phần còn thiếu.
 */
function waterFill(
  lines: { cap: number; weight: number; cut: number; key: string }[],
  need: number,
): number {
  let rest = need;
  for (let guard = 0; guard < lines.length + 1 && rest > 0; guard++) {
    const open = lines
      .filter((l) => l.cap - l.cut > 0 && l.weight > 0)
      .sort((a, b) => cmpStr(a.key, b.key));
    if (open.length === 0) break;
    const room = open.reduce((a, l) => a + (l.cap - l.cut), 0);
    if (room <= rest) {
      for (const l of open) l.cut = l.cap;
      rest -= room;
      break;
    }
    const shares = allocateByWeights(
      yen(rest),
      open.map((l) => l.weight),
    );
    let taken = 0;
    open.forEach((l, i) => {
      const take = Math.min(shares[i]!, l.cap - l.cut);
      l.cut += take;
      taken += take;
    });
    rest -= taken;
  }
  return rest;
}

/** Mục tiêu tiết kiệm của biến thể trước khi xét khả thi. */
function desiredSavingsFor(
  input: PlanInput,
  goalNeeds: number,
  emergencyContribution: number,
  step: number,
): number {
  if (input.variant === "target") {
    return input.desiredSavings ?? goalNeeds;
  }
  if (input.variant === "rule_50_30_20") {
    // §2: xô 20 % (nạp quỹ + dự phòng + tự do + trả nợ) giữ trước, không phình theo quỹ.
    return ceilToStep(Math.floor((Math.max(0, input.income) * 20) / 100), step);
  }
  const rule = VARIANT_RULES[input.variant];
  const byRate = ceilToStep(
    Math.floor((Math.max(0, input.income) * rule.minSavingsPct) / 100),
    step,
  );
  const asked = input.variant === "aggressive" ? (input.desiredSavings ?? 0) : 0;
  return Math.max(goalNeeds + emergencyContribution, byRate, asked);
}

export function buildAllocationPlan(input: PlanInput): AllocationPlan {
  const { currency, variant } = input;
  const step = roundingStepFor(currency);
  const rule = VARIANT_RULES[variant];
  const income = Math.max(0, input.income);
  const other = Math.max(0, input.otherCommitments);
  const debts = [...(input.debtRepayments ?? [])]
    .filter((d) => d.amount > 0)
    .sort((a, b) => cmpStr(a.date, b.date) || cmpStr(a.id, b.id));
  const debt = debts.reduce((acc, d) => acc + d.amount, 0);
  /** Dòng ra cố định trước khi chia: khoản cam kết khác + trả nợ. */
  const otherAll = other + debt;
  const notes: string[] = [];
  const money = (n: number) => formatMoney(yen(n), currency);

  // 1. Điểm khởi đầu + sàn (sàn là bội số bước, ≤ điểm khởi đầu), rồi giới hạn ổn định.
  const trusted = input.fullPeriods >= TRUSTED_HISTORY_PERIODS;
  const userAsked =
    input.desiredSavings !== undefined && (variant === "aggressive" || variant === "target");
  const cats = [...input.categories].sort((a, b) => cmpStr(a.id, b.id));
  const rows = cats.map((c) => {
    const source = c.periods > 0 ? c.median : (c.currentLimit ?? 0);
    const spent = Math.max(0, c.spentSoFar ?? 0);
    /** #11: không đề xuất thấp hơn số đã chi trong kỳ đích (theo bước, để làm tròn không hạ dưới). */
    const spentFloor = c.bucket === "fixed" ? spent : ceilToStep(spent, step);
    let baseline = Math.max(source, c.commitment);
    if (c.bucket === "fixed") baseline = ceilToStep(baseline, step);
    const pct =
      c.bucket === "fixed"
        ? 100
        : c.bucket === "essential"
          ? ESSENTIAL_FLOOR_PCT
          : rule.flexibleFloorPct;
    let floor =
      c.bucket === "fixed" ? baseline : Math.max(c.commitment, Math.ceil((baseline * pct) / 100));
    floor = Math.min(baseline, ceilToStep(floor, step));
    if (c.bucket !== "fixed" && baseline > 0 && floor > baseline) floor = baseline;
    /** Sàn khi được vượt giới hạn ổn định (người dùng tự nhập số tiết kiệm). */
    let relaxedFloor = floor;
    /** Dòng giữ nguyên số (không làm tròn) vì bị khóa ở hạn mức hiện tại. */
    let locked = false;
    let reason: string | null = null;
    let guard: "thin_data" | "max_drop" | null = null;
    /** Sàn bị nâng bởi giới hạn ổn định (đủ dữ liệu). */
    let capped = false;
    const cur = c.currentLimit;
    if (cur !== null && c.bucket !== "flexible") {
      if (!trusted) {
        // Dữ liệu mỏng: giữ đúng hạn mức hiện tại (chỉ tăng khi khoản định kỳ đã biết lớn hơn).
        const keep = Math.max(cur, c.commitment, spentFloor);
        if (keep !== baseline) {
          reason = `Mới có ${input.fullPeriods} kỳ dữ liệu đầy đủ: giữ hạn mức hiện tại, chưa điều chỉnh nhóm ${c.bucket === "fixed" ? "cố định" : "thiết yếu"}.`;
          guard = "thin_data";
        }
        baseline = keep;
        floor = keep;
        relaxedFloor = keep;
        locked = true;
      } else {
        const minAllowed = Math.min(
          cur,
          ceilToStep(Math.ceil((cur * (100 - ESSENTIAL_MAX_DROP_PCT)) / 100), step),
        );
        if (minAllowed > floor) {
          if (baseline < minAllowed) {
            reason = `Giới hạn ổn định: mỗi kỳ chỉ hạ tối đa ${ESSENTIAL_MAX_DROP_PCT} % so với hạn mức hiện tại.`;
            guard = "max_drop";
            relaxedFloor = floor;
            baseline = minAllowed;
          } else if (userAsked) {
            relaxedFloor = floor;
          }
          floor = minAllowed;
          capped = true;
        }
        if (!userAsked) relaxedFloor = floor;
      }
    }
    if (spentFloor > floor) {
      if (spentFloor > baseline) {
        baseline = spentFloor;
        if (!locked || reason === null)
          reason = `Kỳ này đã chi ${formatMoney(yen(spent), currency)}: không đề xuất thấp hơn số đã chi.`;
      }
      floor = Math.min(baseline, spentFloor);
      relaxedFloor = Math.max(relaxedFloor, floor);
    }
    // Điểm ưu tiên cắt: biến động + mức vượt trung vị của kỳ gần nhất.
    const over = c.median > 0 ? Math.max(0, Math.round(((c.last - c.median) * 100) / c.median)) : 0;
    const score = 100 + Math.min(200, c.volatilityPct ?? 0) + Math.min(200, over);
    return {
      c,
      spent,
      baseline,
      floor,
      relaxedFloor,
      locked,
      capped,
      reason,
      guard,
      score,
      cut: 0,
      beyond: 0,
    };
  });

  // 2. Quỹ mục tiêu + dự phòng.
  const priority = variant === "target" ? (input.priorityGoalIds ?? []) : [];
  const ordered = orderGoals(input.goals, priority);
  const goalCalc = ordered.map((g) => ({ g, ...neededPerPeriod(g, step) }));
  const fundedGoals =
    variant === "target" && priority.length > 0
      ? goalCalc.filter((x) => priority.includes(x.g.id))
      : goalCalc;
  const goalNeeds = fundedGoals.reduce((a, x) => a + x.needed, 0);

  const months = input.emergencyMonths ?? DEFAULT_EMERGENCY_MONTHS;
  const essentialMonthly = rows
    .filter((r) => r.c.bucket !== "flexible")
    .reduce((a, r) => a + r.baseline, 0);
  const emergencyTarget = essentialMonthly * months;
  const emergencyCurrent = Math.max(0, input.liquidUnreserved);
  const emergencyShortfall = Math.max(0, emergencyTarget - emergencyCurrent);
  const emergencyWanted =
    rule.emergencyFillPeriods > 0
      ? Math.min(
          emergencyShortfall,
          ceilToStep(ceilDiv(emergencyShortfall, rule.emergencyFillPeriods), step),
        )
      : 0;

  // 50/30/20: trả nợ nằm trong xô 20 %, phần còn lại của xô mới cho quỹ/dự phòng/tiết kiệm.
  const bucket20 = desiredSavingsFor(input, goalNeeds, emergencyWanted, step);
  const desired = variant === "rule_50_30_20" ? Math.max(0, bucket20 - debt) : bucket20;

  // 2a. Khoản đặc biệt (§3): không cắt, không làm tròn; chiếm chỗ của sở thích trước.
  const knownCats = new Set(rows.map((r) => r.c.id));
  const specials = (input.specialItems ?? [])
    .filter((x) => x.amount > 0)
    .map((x) => ({
      ...x,
      categoryId: x.categoryId !== null && knownCats.has(x.categoryId) ? x.categoryId : null,
      funded: x.amount as number,
    }));
  const specialTotal = specials.reduce((a, x) => a + x.amount, 0);

  // 3. Cắt nếu thiếu (chỉ khi có thu nhập). 50/30/20 chỉ cắt sở thích, không bao giờ cắt nhu cầu.
  const isRule = variant === "rule_50_30_20";
  const baselineTotal = rows.reduce((a, r) => a + r.baseline, 0);
  const floorTotal = rows.reduce((a, r) => a + r.floor, 0);
  const relaxedFloorTotal = rows.reduce((a, r) => a + r.relaxedFloor, 0);
  const maxFeasibleSavings = Math.max(0, income - otherAll - relaxedFloorTotal - specialTotal);
  if (income > 0) {
    let need = baselineTotal + specialTotal - Math.max(0, income - otherAll - desired);
    if (need > 0) {
      for (const bucket of isRule
        ? (["flexible"] as const)
        : (["flexible", "essential"] as const)) {
        if (need <= 0) break;
        const tier = rows
          .filter((r) => r.c.bucket === bucket)
          .map((r) => ({ r, cap: r.baseline - r.floor, weight: 0, cut: 0, key: r.c.id }));
        for (const t of tier) t.weight = t.cap > 0 ? t.cap * t.r.score : 0;
        need = waterFill(tier, need);
        for (const t of tier) t.r.cut += t.cut;
      }
      // Người dùng tự nhập số tiết kiệm mà vẫn thiếu: được hạ cố định/thiết yếu vượt giới hạn ổn
      // định, tới mức sàn 95 % (thiết yếu trước).
      if (need > 0 && userAsked) {
        for (const bucket of ["essential", "fixed"] as const) {
          if (need <= 0) break;
          const tier = rows
            .filter((r) => r.c.bucket === bucket && r.floor > r.relaxedFloor)
            .map((r) => {
              const cap = r.floor - r.relaxedFloor;
              return { r, cap, weight: cap, cut: 0, key: r.c.id };
            });
          need = waterFill(tier, need);
          for (const t of tier) {
            t.r.cut += t.cut;
            t.r.beyond += t.cut;
          }
        }
      }
    }
    // Tiết kiệm mạnh: luôn hạ danh mục linh hoạt về sàn, phần chênh dồn vào tiết kiệm.
    if (variant === "aggressive") {
      for (const r of rows) {
        if (r.c.bucket === "flexible") r.cut = Math.max(r.cut, r.baseline - r.floor);
      }
    }
    {
      // Vẫn thiếu: chỉ cắt dưới sàn khi thu nhập không đủ cả mức sàn (giữ tổng ≤ thu nhập).
      const overSpend =
        baselineTotal + specialTotal - rows.reduce((a, r) => a + r.cut, 0) - (income - otherAll);
      if (overSpend > 0) {
        let rest = overSpend;
        for (const bucket of ["flexible", "essential", "fixed"] as const) {
          if (rest <= 0) break;
          const tier = rows
            .filter((r) => r.c.bucket === bucket)
            .map((r) => {
              const cap = r.baseline - r.cut;
              return { r, cap, weight: cap, cut: 0, key: r.c.id };
            });
          rest = waterFill(tier, rest);
          for (const t of tier) t.r.cut += t.cut;
        }
        // Cắt hết vẫn thiếu: giảm khoản đặc biệt từ cuối danh sách.
        for (let k = specials.length - 1; k >= 0 && rest > 0; k--) {
          const take = Math.min(specials[k]!.funded, rest);
          specials[k]!.funded -= take;
          rest -= take;
        }
        notes.push(
          `Thu nhập dự kiến ${money(income)} không đủ cho mức chi tối thiểu ${money(floorTotal + otherAll)}: phải cắt dưới mức sàn.`,
        );
      }
    }
  }

  // 4. Làm tròn hạn mức không cố định bằng largest-remainder.
  const flexIdx = rows
    .map((r, i) => ({ r, i }))
    .filter((x) => x.r.c.bucket !== "fixed" && !(x.r.locked && x.r.cut === 0));
  const proposed = rows.map((r) => r.baseline - r.cut);
  const { rounded } = roundLargestRemainder(
    flexIdx.map((x) => proposed[x.i]!),
    flexIdx.map((x) => x.r.c.id),
    step,
    flexIdx.map((x) => x.r.floor),
  );
  flexIdx.forEach((x, k) => {
    proposed[x.i] = rounded[k]!;
  });
  const specialFunded = specials.reduce((a, x) => a + x.funded, 0);
  let spare = income - otherAll - proposed.reduce((a, b) => a + b, 0) - specialFunded;
  // 4a. #27: chênh với hạn mức hiện tại nhỏ hơn một bước ⇒ giữ nguyên hạn mức hiện tại.
  const unchanged = rows.map(() => false);
  if (income > 0) {
    rows.forEach((r, i) => {
      const cur = r.c.currentLimit;
      const p = proposed[i]!;
      if (cur === null) return;
      if (p === cur) {
        unchanged[i] = true;
        return;
      }
      if (Math.abs(p - cur) >= step) return;
      if (cur < p && cur < r.floor) return;
      if (cur > p && spare < cur - p) return;
      spare -= cur - p;
      proposed[i] = cur;
      unchanged[i] = true;
    });
  }
  // 4b. Danh mục có chi thật trong lịch sử (trung vị > 0) không bị làm tròn về 0: tối thiểu một
  // bước. Phần thêm lấy từ phần dư/tiết kiệm (bước 5); chỉ khi còn chỗ trong thu nhập.
  for (const x of [...flexIdx].sort((a, b) => cmpStr(a.r.c.id, b.r.c.id))) {
    const c = x.r.c;
    if (proposed[x.i]! > 0 || c.periods === 0 || c.median <= 0) continue;
    if (income > 0 && spare < step) continue;
    proposed[x.i] = step;
    spare -= step;
  }
  if (income <= 0) {
    for (let i = 0; i < rows.length; i++) proposed[i] = rows[i]!.baseline;
  }
  const limitsTotal = proposed.reduce((a, b) => a + b, 0) + specialFunded;

  // 5. Tiết kiệm đạt được và chia cho quỹ → dự phòng → tự do.
  const room = Math.max(0, income - otherAll - limitsTotal);
  let achieved = Math.min(desired, room);
  if (income > 0 && rule.surplusTo === "savings") achieved = room;
  let rest = achieved;
  const goalLines: PlanGoalLine[] = goalCalc.map(({ g, remaining, needed }) => {
    const funded = fundedGoals.some((x) => x.g.id === g.id);
    const give = funded ? Math.min(needed, rest) : 0;
    rest -= give;
    return {
      id: `goal:${g.id}`,
      goalId: g.id,
      name: g.name,
      targetAmount: g.targetAmount,
      targetDate: g.targetDate,
      held: g.held,
      remaining,
      periodsLeft: g.periodsLeft,
      neededPerPeriod: needed,
      proposed: yen(give),
      onTrack: give >= needed,
      prioritized: priority.includes(g.id),
    };
  });
  const emergencyGive = Math.min(emergencyWanted, rest);
  rest -= emergencyGive;
  const goalsTotal = goalLines.reduce((a, l) => a + l.proposed, 0);
  const savings = achieved - goalsTotal;
  const totalAllocated = limitsTotal + goalsTotal + savings + otherAll;
  const leftover = income - totalAllocated;

  const specialByCat = new Map<string, number>();
  for (const x of specials) {
    if (x.categoryId !== null)
      specialByCat.set(x.categoryId, (specialByCat.get(x.categoryId) ?? 0) + x.funded);
  }
  const uncategorizedSpecial = specials
    .filter((x) => x.categoryId === null)
    .reduce((a, x) => a + x.funded, 0);
  const categories: PlanCategoryLine[] = rows.map((r, i) => {
    const own = proposed[i]!;
    const sp = specialByCat.get(r.c.id) ?? 0;
    const p = own + sp;
    return {
      id: `cat:${r.c.id}`,
      categoryId: r.c.id,
      name: r.c.name,
      bucket: r.c.bucket,
      baseline: yen(r.baseline),
      floor: yen(r.floor),
      currentLimit: r.c.currentLimit,
      proposed: yen(p),
      deltaVsCurrent: yen(p - (r.c.currentLimit ?? 0)),
      // Chỉ phần cắt có chủ đích (không tính chênh do làm tròn).
      cut: yen(r.cut > 0 ? Math.max(0, r.baseline - own) : 0),
      reason:
        r.beyond > 0
          ? `Hạ quá giới hạn ổn định ${ESSENTIAL_MAX_DROP_PCT} %/kỳ vì số tiết kiệm bạn yêu cầu.`
          : r.reason,
      spentSoFar: yen(r.spent),
      special: yen(sp),
      unchanged: unchanged[i]! && sp === 0,
    };
  });
  const bucketRank = { fixed: 0, essential: 1, flexible: 2 } as const;
  categories.sort(
    (a, b) =>
      bucketRank[a.bucket] - bucketRank[b.bucket] ||
      b.proposed - a.proposed ||
      a.name.localeCompare(b.name, "vi") ||
      cmpStr(a.categoryId, b.categoryId),
  );
  const rowById = new Map(rows.map((r) => [r.c.id, r]));
  const cuts: PlanCut[] = categories
    .filter((l) => l.cut > 0)
    .map((l) => {
      const r = rowById.get(l.categoryId)!;
      return {
        refId: l.id,
        categoryName: l.name,
        amount: l.cut,
        maxCut: yen(Math.max(0, l.baseline - r.relaxedFloor)),
        reason:
          r.beyond > 0
            ? `Vượt giới hạn hạ ${ESSENTIAL_MAX_DROP_PCT} %/kỳ theo số tiết kiệm bạn yêu cầu.`
            : r.capped && l.proposed <= r.floor
              ? `Đã hạ tối đa ${ESSENTIAL_MAX_DROP_PCT} %/kỳ so với hạn mức hiện tại (giới hạn ổn định).`
              : null,
      };
    })
    .sort((a, b) => b.amount - a.amount || cmpStr(a.refId, b.refId));

  const feasible = income > 0 && achieved >= desired;
  if (income <= 0) {
    notes.push("Chưa có thu nhập dự kiến cho kỳ này: hạn mức đề xuất chỉ theo chi tiêu lịch sử.");
  } else if (!feasible) {
    notes.push(
      `Không đủ để tiết kiệm ${money(desired)}: tối đa khả thi ${money(maxFeasibleSavings)} khi cắt mọi danh mục về mức sàn.`,
    );
    const held = rows.filter((r) => r.guard !== null || (r.capped && r.cut === 0));
    if (held.length > 0) {
      const names = held
        .map((r) => r.c.name)
        .sort((a, b) => a.localeCompare(b, "vi"))
        .join(", ");
      notes.push(
        trusted
          ? `Không hạ thêm ${names} quá ${ESSENTIAL_MAX_DROP_PCT} %/kỳ so với hạn mức hiện tại (giới hạn ổn định); tự nhập số tiết kiệm ở "Theo mục tiêu" nếu muốn cắt sâu hơn.`
          : `Mới có ${input.fullPeriods} kỳ dữ liệu đầy đủ: giữ nguyên hạn mức ${names}, chỉ điều chỉnh nhóm linh hoạt.`,
      );
    }
  }
  for (const l of goalLines) {
    if (!l.onTrack && l.neededPerPeriod > 0 && fundedGoals.some((x) => x.g.id === l.goalId))
      notes.push(
        `Quỹ "${l.name}" cần ${money(l.neededPerPeriod)}/kỳ để kịp hạn, phương án này chỉ nạp ${money(l.proposed)}.`,
      );
  }

  // Khoản đặc biệt: phần lấy từ sở thích (chỗ còn sau nhu cầu và tiết kiệm mong muốn) rồi tiết kiệm.
  const needsTotal = categories
    .filter((l) => l.bucket !== "flexible")
    .reduce((a, l) => a + l.proposed - l.special, 0);
  let wantsRoomForSpecial = Math.max(0, income - otherAll - needsTotal - desired);
  const specialLines: PlanSpecialLine[] = specials.map((x) => {
    const fromWants = Math.min(x.funded, wantsRoomForSpecial);
    wantsRoomForSpecial -= fromWants;
    return {
      id: `special:${x.id}`,
      itemId: x.id,
      name: x.name,
      amount: yen(x.funded),
      categoryId: x.categoryId,
      fromWants: yen(fromWants),
      fromSavings: yen(x.funded - fromWants),
    };
  });
  const specialFromSavings = specialLines.reduce((a, x) => a + x.fromSavings, 0);
  const carryover = Math.max(0, input.carryoverSavings ?? 0);
  const wantsTotal =
    categories.filter((l) => l.bucket === "flexible").reduce((a, l) => a + l.proposed, 0) +
    categories.filter((l) => l.bucket !== "flexible").reduce((a, l) => a + l.special, 0) +
    uncategorizedSpecial;
  const ratios =
    income > 0
      ? {
          needsPct: Math.round((needsTotal * 1000) / income) / 10,
          wantsPct: Math.round((wantsTotal * 1000) / income) / 10,
          savingsPct:
            Math.round(((achieved + (isRule ? debt : 0)) * 1000) / income) / 10,
          carryoverPct: Math.round((carryover * 1000) / income) / 10,
          debtPct: Math.round((debt * 1000) / income) / 10,
        }
      : null;
  if (ratios && specialFromSavings > 0) {
    notes.push(
      `Khoản đặc biệt lấy ${money(specialFromSavings)} từ tiết kiệm (sở thích không đủ); tiết kiệm còn ${String(ratios.savingsPct).replace(".", ",")} % thu nhập.`,
    );
  }
  if (ratios && specials.some((x) => x.funded < x.amount)) {
    notes.push("Thu nhập không đủ cho toàn bộ khoản đặc biệt: đã giảm khoản cuối danh sách.");
  }
  if (ratios && isRule) {
    const pct = (n: number) => `${String(n).replace(".", ",")} %`;
    notes.unshift(
      `Nhu cầu ${pct(ratios.needsPct)} · sở thích ${pct(ratios.wantsPct)} · ${debt > 0 ? "tiết kiệm/trả nợ" : "tiết kiệm"} ${pct(ratios.savingsPct)} thu nhập.` +
        (ratios.needsPct > 50 ? " Nhu cầu vượt 50 %: phần vượt lấy từ xô sở thích." : ""),
    );
    if (debt > 0) {
      notes.splice(
        1,
        0,
        debt > bucket20
          ? `Trả nợ đến hạn ${money(debt)} vượt xô 20 % (${money(bucket20)}): phần vượt ${money(debt - bucket20)} lấy từ xô sở thích, không lấy từ nhu cầu.`
          : `Trả nợ đến hạn ${money(debt)} tính trước trong xô 20 %; còn ${money(bucket20 - debt)} cho quỹ và tiết kiệm.`,
      );
    }
  } else if (ratios && debt > 0) {
    notes.push(`Trả nợ đến hạn ${money(debt)} được trừ khỏi thu nhập trước khi chia.`);
  }
  if (carryover > 0) {
    notes.push(
      `Tiền thừa kỳ trước ${money(carryover)} được cộng vào tiết kiệm (ngoài tỷ lệ trên thu nhập), không thành hạn mức tiêu.`,
    );
  }

  const sumBucket = (b: CategoryBucket) =>
    yen(
      categories.filter((l) => l.bucket === b).reduce((a, l) => a + l.proposed, 0) +
        (b === "flexible" ? uncategorizedSpecial : 0),
    );
  return {
    variant,
    roundingStep: step,
    income: yen(income),
    categories,
    goals: goalLines,
    emergency: {
      months,
      targetAmount: yen(emergencyTarget),
      currentAmount: yen(emergencyCurrent),
      shortfall: yen(emergencyShortfall),
      proposed: yen(emergencyGive),
    },
    otherCommitments: yen(other),
    savings: yen(savings),
    leftover: yen(leftover),
    totalAllocated: yen(totalAllocated),
    desiredSavings: yen(desired),
    achievedSavings: yen(achieved),
    feasible,
    maxFeasibleSavings: yen(maxFeasibleSavings),
    cuts,
    buckets: [
      { bucket: "fixed", amount: sumBucket("fixed") },
      { bucket: "essential", amount: sumBucket("essential") },
      { bucket: "flexible", amount: sumBucket("flexible") },
      { bucket: "savings", amount: yen(savings + debt) },
      { bucket: "goals", amount: yen(goalsTotal) },
    ],
    notes,
    applicable: income > 0 && (categories.length > 0 || goalsTotal > 0),
    specialItems: specialLines,
    uncategorizedSpecial: yen(uncategorizedSpecial),
    ratios,
    carryoverSavings: yen(carryover),
    debtRepayments: debts,
    debtTotal: yen(debt),
  };
}

/** "Muốn có T sau H kỳ → mỗi kỳ cần ⌈(T − đã có) ÷ H⌉" (so với mức tiết kiệm tối đa khả thi). */
export function goalWhatIf(input: {
  targetAmount: Yen;
  periods: number;
  alreadyHeld: Yen;
  maxFeasibleSavings: Yen;
}): { perPeriod: Yen; feasible: boolean } {
  const perPeriod = yen(
    ceilDiv(Math.max(0, input.targetAmount - input.alreadyHeld), Math.max(1, input.periods)),
  );
  return { perPeriod, feasible: perPeriod <= input.maxFeasibleSavings };
}
