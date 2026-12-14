/**
 * Hàm thuần cho giao diện tư vấn (D26): danh sách thay đổi trong hộp xác nhận, tỷ lệ thanh xô,
 * câu thời gian chờ "Đánh giá lại". Không tính số tiền mới: chỉ đọc số từ phương án của server.
 */
import type { AdvisorBucket, AllocationPlanVM } from "@/contracts/advisor";

export const BUCKET_LABELS: Record<AdvisorBucket, string> = {
  fixed: "Cố định",
  essential: "Thiết yếu",
  flexible: "Linh hoạt",
  savings: "Tiết kiệm",
  goals: "Quỹ mục tiêu",
};

/** Màu xô theo token biểu đồ (charts.md); luôn đi kèm nhãn và số. */
export const BUCKET_COLORS: Record<AdvisorBucket | "other", string> = {
  fixed: "var(--chart-2)",
  essential: "var(--chart-1)",
  flexible: "var(--chart-3)",
  savings: "var(--chart-4)",
  goals: "var(--chart-5)",
  // Nhạt hơn "Cố định" để hai đoạn xám không lẫn nhau; chú giải luôn có chữ và số.
  other: "color-mix(in oklch, var(--chart-2) 40%, var(--card))",
};

export interface PlanChanges {
  limits: { id: string; name: string; from: number | null; to: number }[];
  goals: { id: string; name: string; amount: number }[];
  /** Số danh mục giữ nguyên hạn mức. */
  unchanged: number;
  /** Tiết kiệm tự do để lại "Chưa phân bổ" (không ghi movement). */
  savings: number;
}

/** Những gì "Áp dụng" sẽ ghi: hạn mức đổi (kể cả đặt mới) và các lần nạp quỹ > 0. */
export function planChanges(plan: AllocationPlanVM): PlanChanges {
  const limits = plan.categories
    .filter((l) => l.currentLimit === null || l.proposed !== l.currentLimit)
    .map((l) => ({ id: l.id, name: l.category.name, from: l.currentLimit, to: l.proposed }));
  return {
    limits,
    goals: plan.goals
      .filter((g) => g.proposed > 0)
      .map((g) => ({ id: g.id, name: g.goal.name, amount: g.proposed })),
    unchanged: plan.categories.length - limits.length,
    savings: plan.savings,
  };
}

export interface BucketSegment {
  key: AdvisorBucket | "other" | "leftover";
  label: string;
  amount: number;
  /** Phần trăm bề rộng (nguyên, tổng = 100 khi thu nhập > 0). */
  pct: number;
}

/**
 * Các đoạn thanh phân bổ trên nền thu nhập: các xô, khoản định kỳ khác, phần dư. Phần trăm làm tròn
 * theo largest-remainder để tổng đúng 100; đoạn 0 bị bỏ.
 */
export function bucketSegments(plan: AllocationPlanVM): BucketSegment[] {
  const raw: Omit<BucketSegment, "pct">[] = [
    ...plan.buckets.map((b) => ({
      key: b.bucket,
      label: b.label || BUCKET_LABELS[b.bucket],
      amount: b.amount,
    })),
    { key: "other" as const, label: "Định kỳ khác", amount: plan.otherCommitments },
    { key: "leftover" as const, label: "Chưa giao", amount: plan.leftover },
  ].filter((s) => s.amount > 0);
  const total = raw.reduce((s, x) => s + x.amount, 0);
  if (total <= 0) return [];
  const exact = raw.map((s) => (s.amount / total) * 100);
  const floors = exact.map(Math.floor);
  let rest = 100 - floors.reduce((s, x) => s + x, 0);
  const order = exact
    .map((v, i) => ({ i, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    floors[i]! += 1;
    rest -= 1;
  }
  return raw.map((s, i) => ({ ...s, pct: floors[i]! }));
}

export interface SavingsBreakdown {
  /** Tổng để dành kỳ tới = nạp quỹ + tiết kiệm + chưa giao. */
  total: number;
  goals: number;
  savings: number;
  /** Phần dư chưa gán hạn mức hay quỹ (`leftover`), cũng nằm lại trong Chưa phân bổ. */
  unassigned: number;
}

/**
 * UX #12: một con số "để dành kỳ tới" thay cho "Tiết kiệm được", "Phần dư", xô tiết kiệm và dòng
 * "Tiết kiệm (để lại Chưa phân bổ)" hiện cùng lúc. Chỉ cộng số của phương án, không tính số mới.
 */
export function savingsBreakdown(plan: AllocationPlanVM): SavingsBreakdown {
  const goals = plan.goals.reduce((s, g) => s + g.proposed, 0);
  const savings = Math.max(0, plan.savings);
  const unassigned = Math.max(0, plan.leftover);
  return { total: goals + savings + unassigned, goals, savings, unassigned };
}

/** "Thử lại sau 5 phút" / "Thử lại sau chưa đầy 1 phút". */
export function retryAfterText(ms: number): string {
  const minutes = Math.ceil(ms / 60_000);
  return minutes <= 1 ? "Thử lại sau khoảng 1 phút." : `Thử lại sau khoảng ${minutes} phút.`;
}

export interface RatioRow {
  key: "needs" | "wants" | "savings";
  label: string;
  /** Tỷ lệ mục tiêu của quy tắc 50/30/20. */
  target: number;
  /** Tỷ lệ thực tế của phương án (%). */
  actual: number;
  /** Lệch so với mục tiêu quá 0,5 điểm % (để làm nổi bật). */
  off: boolean;
}

/** D25b §2: ba dòng nhu cầu · sở thích · tiết kiệm, mục tiêu 50/30/20 và thực tế. */
export function ratioRows(plan: AllocationPlanVM): RatioRow[] {
  const r = plan.ratios;
  if (!r) return [];
  const row = (key: RatioRow["key"], label: string, target: number, actual: number) => ({
    key,
    label,
    target,
    actual,
    off: Math.abs(actual - target) > 0.5,
  });
  return [
    row("needs", "Nhu cầu thiết yếu", 50, r.needsPct),
    row("wants", "Sở thích", 30, r.wantsPct),
    row(
      "savings",
      r.debtPct ? `Tiết kiệm / trả nợ (trả nợ ${pct(r.debtPct)})` : "Tiết kiệm / trả nợ",
      20,
      r.savingsPct,
    ),
  ];
}

/** Định dạng phần trăm 1 chữ số kiểu Việt: 52,3 %. */
export function pct(n: number): string {
  return `${n.toLocaleString("vi-VN", { maximumFractionDigits: 1 })} %`;
}
