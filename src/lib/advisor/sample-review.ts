/**
 * Dữ liệu MẪU cho giao diện tư vấn (D26) khi phần server D25 chưa merge. Chỉ dùng cho xem trước
 * khi phát triển (`ADVISOR_PREVIEW` ở môi trường không phải production), ảnh chụp tài liệu và test
 * giao diện; không bao giờ hiện cho người dùng thật. Số khớp fixture seed (danh mục, quỹ du lịch,
 * lương ¥282.000) và tự nhất quán: tổng phân bổ ≤ thu nhập, các xô cộng đúng.
 */
import type {
  GoalWhatIfVM,
  AdvisorNarrativeVM,
  AdvisorVariant,
  AllocationPlanVM,
  CategoryAssessmentVM,
  MonthlyReviewVM,
  PlanCategoryLineVM,
} from "@/contracts/advisor";
import type { CategoryRef, DateRangeVM } from "@/contracts/view-models/common";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";

/** Kiểu mẫu: như VM nhưng tiền là `number` thường (cấu trúc vẫn được kiểm), ép về VM khi xuất. */
type Loose<T> = T extends Yen
  ? number
  : T extends readonly (infer U)[]
    ? Loose<U>[]
    : T extends object
      ? { [K in keyof T]: Loose<T[K]> }
      : T;

const range = (start: LocalDate, endExclusive: LocalDate, label: string, lastDay: LocalDate) =>
  ({ start, endExclusive, lastDay, label }) satisfies DateRangeVM;

const cat = (
  id: string,
  name: string,
  spendingGroup: CategoryRef["spendingGroup"],
): CategoryRef => ({ id, name, kind: "expense", spendingGroup, archived: false });

const CATS = {
  rent: cat("sample-rent", "Tiền nhà", "fixed"),
  utilities: cat("sample-utilities", "Tiện ích", "fixed"),
  groceries: cat("sample-groceries", "Siêu thị", "essential"),
  train: cat("sample-train", "Tàu điện", "essential"),
  dining: cat("sample-dining", "Ăn ngoài", "flexible"),
  shopping: cat("sample-shopping", "Mua sắm", "flexible"),
  fees: cat("sample-fees", "Phí giao dịch", "one_off"),
};

type Bucket = PlanCategoryLineVM["bucket"];
/** [danh mục, xô, trung vị, hạn mức hiện tại, sàn, đề xuất cân bằng, đề xuất tiết kiệm mạnh]. */
const LINES: [CategoryRef, Bucket, number, number | null, number, number, number][] = [
  [CATS.rent, "fixed", 85_000, 85_000, 85_000, 85_000, 85_000],
  [CATS.utilities, "fixed", 11_800, 12_000, 11_800, 12_000, 12_000],
  [CATS.groceries, "essential", 41_200, 40_000, 39_140, 41_000, 39_500],
  [CATS.train, "essential", 7_600, 8_000, 7_220, 8_000, 7_500],
  [CATS.dining, "flexible", 34_800, 30_000, 17_400, 30_000, 24_000],
  [CATS.shopping, "flexible", 16_400, 15_000, 8_200, 14_000, 10_000],
  [CATS.fees, "flexible", 600, 1_000, 300, 500, 500],
];

const INCOME = 282_000;
const OTHER = 12_200;

export const SAMPLE_TARGET_PERIOD = {
  ...range("2026-11-25", "2026-12-25", "25/11–24/12", "2026-12-24"),
  exists: true,
  closed: false,
  nextPeriodStart: "2026-12-25" as LocalDate,
};

function planLines(variant: "balanced" | "aggressive"): Loose<PlanCategoryLineVM>[] {
  return LINES.map(([category, bucket, baseline, currentLimit, floor, bal, agg]) => {
    const proposed = variant === "balanced" ? bal : agg;
    return {
      id: `cat:${category.id}`,
      category,
      bucket,
      baseline,
      currentLimit,
      proposed,
      deltaVsCurrent: proposed - (currentLimit ?? 0),
      cut: Math.max(0, baseline - proposed),
      floor,
    };
  });
}

/**
 * Phương án mẫu. `target` nhận số muốn tiết kiệm/kỳ: lấy phần cắt từ Ăn ngoài rồi Mua sắm (dư địa
 * lớn nhất) cho tới mức sàn; không đủ thì báo mức tối đa khả thi.
 */
export function samplePlan(variant: AdvisorVariant, desiredSavings?: number): AllocationPlanVM {
  return loosePlan(variant, desiredSavings) as unknown as AllocationPlanVM;
}

function loosePlan(variant: AdvisorVariant, desiredSavings?: number): Loose<AllocationPlanVM> {
  const base = variant === "aggressive" ? "aggressive" : "balanced";
  const categories = planLines(base);
  const goalProposed = variant === "aggressive" ? 25_000 : 17_000;
  const emergencyProposed = variant === "aggressive" ? 40_000 : 30_000;
  const floors = LINES.reduce((s, l) => s + l[4], 0);
  const maxFeasibleSavings = INCOME - OTHER - floors;

  if (variant === "target") {
    const want = desiredSavings ?? 0;
    const limitsBase = categories.reduce((s, l) => s + l.proposed, 0);
    let needCut = Math.max(0, want - (INCOME - OTHER - limitsBase));
    for (const id of ["cat:sample-dining", "cat:sample-shopping"]) {
      const line = categories.find((l) => l.id === id)!;
      const room = line.proposed - Math.ceil(line.floor / 500) * 500;
      const cut = Math.min(room, Math.ceil(needCut / 500) * 500);
      if (cut > 0) {
        line.proposed -= cut;
        line.deltaVsCurrent = line.proposed - (line.currentLimit ?? 0);
        line.cut = Math.max(0, line.baseline - line.proposed);
        needCut -= cut;
      }
    }
  }

  const limits = categories.reduce((s, l) => s + l.proposed, 0);
  const free = INCOME - OTHER - limits - goalProposed;
  const savingsRoom = Math.max(0, free);
  const desired =
    variant === "target" ? (desiredSavings ?? 0) : variant === "aggressive" ? 89_000 : 75_000;
  const savings =
    variant === "target"
      ? Math.max(0, Math.min(savingsRoom, desired - goalProposed))
      : Math.floor((savingsRoom - (variant === "aggressive" ? 2_300 : 4_300)) / 1000) * 1000;
  const achieved = goalProposed + savings;
  const leftover = INCOME - OTHER - limits - goalProposed - savings;
  const sumBucket = (b: Bucket) =>
    categories.filter((l) => l.bucket === b).reduce((s, l) => s + l.proposed, 0);
  const feasible = achieved >= desired;
  const cuts = categories
    .filter((l) => l.cut > 0)
    .sort((a, b) => b.cut - a.cut)
    .map((l) => ({
      refId: l.id,
      categoryName: l.category.name,
      amount: l.cut,
      maxCut: l.baseline - l.floor,
    }));
  const label =
    variant === "balanced"
      ? "Cân bằng"
      : variant === "aggressive"
        ? "Tiết kiệm mạnh"
        : "Theo mục tiêu";
  return {
    id: `plan:${variant}`,
    variant,
    label,
    currency: "JPY",
    targetPeriod: SAMPLE_TARGET_PERIOD,
    income: { amount: INCOME, source: "actual", label: "Theo lương đã nhận" },
    dataStatus: "ok",
    roundingStep: 500,
    buckets: [
      { bucket: "fixed", label: "Cố định", amount: sumBucket("fixed") },
      { bucket: "essential", label: "Thiết yếu", amount: sumBucket("essential") },
      { bucket: "flexible", label: "Linh hoạt", amount: sumBucket("flexible") },
      { bucket: "savings", label: "Tiết kiệm", amount: savings },
      { bucket: "goals", label: "Quỹ mục tiêu", amount: goalProposed },
    ],
    categories,
    goals: [
      {
        id: "goal:sample-travel",
        goal: { id: "sample-travel", name: "Quỹ du lịch" },
        targetAmount: 200_000,
        targetDate: null,
        held: 0,
        remaining: 200_000,
        periodsLeft: null,
        neededPerPeriod: 16_667,
        proposed: goalProposed,
        onTrack: true,
        prioritized: false,
      },
    ],
    emergency: {
      id: "emergency",
      months: 3,
      targetAmount: 438_000,
      currentAmount: 310_000,
      shortfall: 128_000,
      proposed: Math.min(emergencyProposed, savings),
    },
    otherCommitments: OTHER,
    savings,
    leftover,
    totalAllocated: limits + goalProposed + savings + OTHER,
    desiredSavings: desired,
    achievedSavings: achieved,
    feasible,
    maxFeasibleSavings,
    cuts,
    notes: feasible
      ? variant === "aggressive"
        ? ["Cắt Ăn ngoài và Mua sắm về gần mức sàn; thiết yếu giữ ≥ 95 % trung vị."]
        : []
      : [
          `Không đủ để tiết kiệm ¥${desired.toLocaleString("vi-VN")}: tối đa ¥${maxFeasibleSavings.toLocaleString("vi-VN")} khi cắt mọi danh mục về mức sàn.`,
        ],
    canApply: true,
    planHash: `sample-${variant}-${desired}-0000000000000000`,
  };
}

const ASSESS: [CategoryRef, CategoryAssessmentVM["bucket"], number[], number | null][] = [
  [CATS.dining, "flexible", [31_200, 34_800, 38_600], 30_000],
  [CATS.groceries, "essential", [40_100, 41_200, 42_900], 40_000],
  [CATS.rent, "fixed", [85_000, 85_000, 85_000], 85_000],
  [CATS.shopping, "flexible", [12_800, 16_400, 19_900], 15_000],
  [CATS.utilities, "fixed", [11_200, 11_800, 12_400], 12_000],
  [CATS.train, "essential", [7_400, 7_600, 7_900], 8_000],
  [CATS.fees, "flexible", [400, 600, 220], 1_000],
];

function assessment(): Loose<MonthlyReviewVM["assessment"]> {
  const categories: Loose<CategoryAssessmentVM>[] = ASSESS.map(
    ([category, bucket, series, limit]) => {
      const sorted = [...series].sort((a, b) => a - b);
      const median = sorted[1]!;
      const mean = Math.floor(series.reduce((s, v) => s + v, 0) / series.length);
      const last = series.at(-1)!;
      const delta = last - median;
      const flags: CategoryAssessmentVM["flags"] = [];
      if (limit && last >= limit * 1.2) flags.push("over_limit_strong");
      if (series[0]! < series[1]! && series[1]! < series[2]! && delta > 1_000) flags.push("rising");
      return {
        id: `cat:${category.id}`,
        category,
        bucket,
        periods: 3,
        series,
        median,
        mean,
        last,
        deltaVsMedian: delta,
        deltaPct: median ? Math.round((delta / median) * 1000) / 10 : null,
        trend: delta > 1_000 ? "up" : delta < -1_000 ? "down" : "stable",
        overLimitCount: series.filter((v) => limit !== null && v > limit).length,
        volatilityPct: 8,
        lastLimit: limit,
        flags,
      };
    },
  );
  const totalSpent = categories.reduce((s, c) => s + c.last, 0);
  return {
    period: range("2026-10-25", "2026-11-25", "25/10–24/11", "2026-11-24"),
    historyPeriods: [
      range("2026-08-25", "2026-09-25", "25/08–24/09", "2026-09-24"),
      range("2026-09-25", "2026-10-25", "25/09–24/10", "2026-10-24"),
      range("2026-10-25", "2026-11-25", "25/10–24/11", "2026-11-24"),
    ],
    dataStatus: "ok",
    dataNote: null,
    income: { amount: INCOME, source: "actual", label: "Theo lương đã nhận" },
    totalSpent,
    medianTotalSpent: 197_400,
    saved: INCOME - totalSpent,
    savingsRatePct: Math.round(((INCOME - totalSpent) / INCOME) * 1000) / 10,
    categories,
    flags: [
      {
        code: "over_limit_strong",
        refId: "cat:sample-dining",
        message: "Ăn ngoài vượt hạn mức 28,7 %",
      },
      {
        code: "rising",
        refId: "cat:sample-shopping",
        message: "Mua sắm tăng đều 3 kỳ liền",
      },
    ],
  };
}

const NARRATIVE_AI: AdvisorNarrativeVM = {
  source: "ai",
  model: "llama-3.3-70b-versatile",
  title: "Tiết kiệm được 26,6 % thu nhập, Ăn ngoài là chỗ hở lớn nhất",
  highlights: [
    "Kỳ 25/10–24/11 chi ¥206.920, cao hơn trung vị 3 kỳ ¥9.520.",
    "Ăn ngoài ¥38.600, vượt hạn mức ¥30.000 khoảng 29 %.",
    "Mua sắm tăng đều ba kỳ liền, từ ¥12.800 lên ¥19.900.",
  ],
  recommendations: [
    { text: "Giữ hạn mức Ăn ngoài ¥30.000 và đặt nhắc khi dùng 80 %.", refId: "cat:sample-dining" },
    { text: "Hạ Mua sắm xuống ¥14.000 theo phương án Cân bằng.", refId: "cat:sample-shopping" },
    {
      text: "Nạp Quỹ du lịch ¥17.000 mỗi kỳ để đủ ¥200.000 trong 12 kỳ.",
      refId: "goal:sample-travel",
    },
  ],
  fallbackReason: null,
};

const NARRATIVE_RULES: AdvisorNarrativeVM = {
  ...NARRATIVE_AI,
  source: "rules",
  model: null,
  title: "Kỳ 25/10–24/11: chi cao hơn trung vị ¥9.520",
  fallbackReason: "Groq đang giới hạn số lượt gọi.",
};

export function sampleReview(opts: { narrative?: "ai" | "rules" } = {}): MonthlyReviewVM {
  const a = assessment();
  const review: Loose<MonthlyReviewVM> = {
    id: "sample-review",
    period: a.period,
    status: "pending",
    generatedOn: "2026-12-13",
    createdAt: Date.UTC(2026, 11, 13, 3),
    updatedAt: Date.UTC(2026, 11, 13, 3),
    assessment: a,
    plans: [loosePlan("balanced"), loosePlan("aggressive")],
    narrative: opts.narrative === "rules" ? NARRATIVE_RULES : NARRATIVE_AI,
    appliedVariant: null,
    appliedAt: null,
    canRegenerate: true,
    regenerateAvailableAt: null,
  };
  return review as unknown as MonthlyReviewVM;
}

/** "Muốn có T sau H kỳ" theo phương án mẫu. */
export function sampleGoalWhatIf(targetAmount: number, periods: number): GoalWhatIfVM {
  const plan = loosePlan("balanced");
  const perPeriod = Math.ceil(targetAmount / periods);
  const vm: Loose<GoalWhatIfVM> = {
    targetAmount,
    periods,
    alreadyHeld: 0,
    perPeriod,
    feasible: perPeriod <= plan.maxFeasibleSavings,
    maxFeasibleSavings: plan.maxFeasibleSavings,
    calculatorHref: "/tiet-kiem/tinh-nguoc",
  };
  return vm as unknown as GoalWhatIfVM;
}
