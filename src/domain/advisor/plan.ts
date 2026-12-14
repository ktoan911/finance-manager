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
 * 5. Chia tiết kiệm: quỹ (ưu tiên → hạn gần → tên) theo số cần/kỳ, rồi dự phòng, còn lại tự do.
 * Bất biến khi thu nhập > 0: Σ hạn mức + Σ nạp quỹ + tiết kiệm + khoản cam kết khác ≤ thu nhập.
 */
import type { LocalDate } from "../dates";
import { formatMoney, yen, type Currency, type Yen } from "../money";
import { allocateByWeights } from "../money";
import type { CategoryBucket } from "./assess";
import { ceilDiv, ceilToStep, roundingStepFor, roundLargestRemainder } from "./stats";

export type AdvisorVariant = "balanced" | "aggressive" | "target";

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
}

export interface PlanGoalInput {
  id: string;
  name: string;
  targetAmount: Yen | null;
  targetDate: LocalDate | null;
  held: Yen;
  /** Số kỳ từ kỳ đích tới kỳ chứa hạn (gồm cả hai, ≥ 1); null khi không có hạn. */
  periodsLeft: number | null;
}

export interface PlanInput {
  variant: AdvisorVariant;
  currency: Currency;
  income: Yen;
  /** Chi định kỳ không gắn danh mục trong kỳ đích. */
  otherCommitments: Yen;
  categories: readonly PlanCategoryInput[];
  goals: readonly PlanGoalInput[];
  /** Tiền thanh khoản chưa giữ cho quỹ (coi là quỹ dự phòng hiện có). */
  liquidUnreserved: Yen;
  emergencyMonths?: number;
  /** Biến thể `target`. */
  desiredSavings?: Yen;
  priorityGoalIds?: readonly string[];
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
  const periods = g.periodsLeft ?? NO_DEADLINE_PERIODS;
  const raw = ceilDiv(remaining, Math.max(1, periods));
  // Làm tròn lên theo bước cho dễ nhớ, nhưng không vượt số còn thiếu.
  return { remaining: yen(remaining), needed: yen(Math.min(remaining, ceilToStep(raw, step))) };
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
  const rule = VARIANT_RULES[input.variant];
  const byRate = ceilToStep(
    Math.floor((Math.max(0, input.income) * rule.minSavingsPct) / 100),
    step,
  );
  return Math.max(goalNeeds + emergencyContribution, byRate);
}

export function buildAllocationPlan(input: PlanInput): AllocationPlan {
  const { currency, variant } = input;
  const step = roundingStepFor(currency);
  const rule = VARIANT_RULES[variant];
  const income = Math.max(0, input.income);
  const other = Math.max(0, input.otherCommitments);
  const notes: string[] = [];
  const money = (n: number) => formatMoney(yen(n), currency);

  // 1. Điểm khởi đầu + sàn (sàn là bội số bước, ≤ điểm khởi đầu).
  const cats = [...input.categories].sort((a, b) => cmpStr(a.id, b.id));
  const rows = cats.map((c) => {
    const source = c.periods > 0 ? c.median : (c.currentLimit ?? 0);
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
    // Điểm ưu tiên cắt: biến động + mức vượt trung vị của kỳ gần nhất.
    const over = c.median > 0 ? Math.max(0, Math.round(((c.last - c.median) * 100) / c.median)) : 0;
    const score = 100 + Math.min(200, c.volatilityPct ?? 0) + Math.min(200, over);
    return { c, baseline, floor, score, cut: 0 };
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

  const desired = desiredSavingsFor(input, goalNeeds, emergencyWanted, step);

  // 3. Cắt nếu thiếu (chỉ khi có thu nhập).
  const baselineTotal = rows.reduce((a, r) => a + r.baseline, 0);
  const floorTotal = rows.reduce((a, r) => a + r.floor, 0);
  const maxFeasibleSavings = Math.max(0, income - other - floorTotal);
  if (income > 0) {
    let need = baselineTotal - Math.max(0, income - other - desired);
    if (need > 0) {
      for (const bucket of ["flexible", "essential"] as const) {
        if (need <= 0) break;
        const tier = rows
          .filter((r) => r.c.bucket === bucket)
          .map((r) => ({ r, cap: r.baseline - r.floor, weight: 0, cut: 0, key: r.c.id }));
        for (const t of tier) t.weight = t.cap > 0 ? t.cap * t.r.score : 0;
        need = waterFill(tier, need);
        for (const t of tier) t.r.cut += t.cut;
      }
    }
    // Tiết kiệm mạnh: luôn hạ danh mục linh hoạt về sàn, phần chênh dồn vào tiết kiệm.
    if (rule.surplusTo === "savings") {
      for (const r of rows) {
        if (r.c.bucket === "flexible") r.cut = Math.max(r.cut, r.baseline - r.floor);
      }
    }
    {
      // Vẫn thiếu: chỉ cắt dưới sàn khi thu nhập không đủ cả mức sàn (giữ tổng ≤ thu nhập).
      const overSpend = baselineTotal - rows.reduce((a, r) => a + r.cut, 0) - (income - other);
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
        notes.push(
          `Thu nhập dự kiến ${money(income)} không đủ cho mức chi tối thiểu ${money(floorTotal + other)}: phải cắt dưới mức sàn.`,
        );
      }
    }
  }

  // 4. Làm tròn hạn mức không cố định bằng largest-remainder.
  const flexIdx = rows.map((r, i) => ({ r, i })).filter((x) => x.r.c.bucket !== "fixed");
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
  if (income <= 0) {
    for (let i = 0; i < rows.length; i++) proposed[i] = rows[i]!.baseline;
  }
  const limitsTotal = proposed.reduce((a, b) => a + b, 0);

  // 5. Tiết kiệm đạt được và chia cho quỹ → dự phòng → tự do.
  const room = Math.max(0, income - other - limitsTotal);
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
  const totalAllocated = limitsTotal + goalsTotal + savings + other;
  const leftover = income - totalAllocated;

  const categories: PlanCategoryLine[] = rows.map((r, i) => {
    const p = proposed[i]!;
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
      cut: yen(r.cut > 0 ? Math.max(0, r.baseline - p) : 0),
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
  const cuts: PlanCut[] = categories
    .filter((l) => l.cut > 0)
    .map((l) => ({
      refId: l.id,
      categoryName: l.name,
      amount: l.cut,
      maxCut: yen(Math.max(0, l.baseline - l.floor)),
    }))
    .sort((a, b) => b.amount - a.amount || cmpStr(a.refId, b.refId));

  const feasible = income > 0 && achieved >= desired;
  if (income <= 0) {
    notes.push("Chưa có thu nhập dự kiến cho kỳ này: hạn mức đề xuất chỉ theo chi tiêu lịch sử.");
  } else if (!feasible) {
    notes.push(
      `Không đủ để tiết kiệm ${money(desired)}: tối đa khả thi ${money(maxFeasibleSavings)} khi cắt mọi danh mục về mức sàn.`,
    );
  }
  for (const l of goalLines) {
    if (!l.onTrack && l.neededPerPeriod > 0 && fundedGoals.some((x) => x.g.id === l.goalId))
      notes.push(
        `Quỹ "${l.name}" cần ${money(l.neededPerPeriod)}/kỳ để kịp hạn, phương án này chỉ nạp ${money(l.proposed)}.`,
      );
  }

  const sumBucket = (b: CategoryBucket) =>
    yen(categories.filter((l) => l.bucket === b).reduce((a, l) => a + l.proposed, 0));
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
      { bucket: "savings", amount: yen(savings) },
      { bucket: "goals", amount: yen(goalsTotal) },
    ],
    notes,
    applicable: income > 0 && (categories.length > 0 || goalsTotal > 0),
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
