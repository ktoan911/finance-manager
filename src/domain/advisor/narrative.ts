/**
 * Diễn giải theo luật (khi Groq lỗi/chưa cấu hình) và kiểm số trong lời AI (D25 §5).
 * Mọi con số trong văn bản lấy từ kết quả bộ tính; AI không được tạo số mới.
 */
import { formatRangeVi } from "../dates";
import { formatMoney, yen, type Currency } from "../money";
import type { SpendingAssessment } from "./assess";
import type { AllocationPlan } from "./plan";

export interface Narrative {
  title: string;
  highlights: string[];
  recommendations: { text: string; refId: string | null }[];
}

const pctText = (p: number) => `${String(p).replace(".", ",")} %`;

/** Văn bản theo luật: tiêu đề, 3 điểm chính, tối đa 3 khuyến nghị gắn id. Tất định. */
export function rulesNarrative(
  assessment: SpendingAssessment,
  plans: readonly AllocationPlan[],
  currency: Currency,
): Narrative {
  const money = (n: number) => formatMoney(yen(n), currency);
  const range = formatRangeVi(assessment.period);
  const a = assessment;
  const title =
    a.income.amount > 0 && a.savingsRatePct !== null
      ? a.saved >= 0
        ? `Kỳ ${range}: để dành được ${money(a.saved)} (${pctText(a.savingsRatePct)} thu nhập)`
        : `Kỳ ${range}: chi vượt thu ${money(-a.saved)}`
      : `Kỳ ${range}: tổng chi ${money(a.totalSpent)}`;

  const highlights: string[] = [];
  const diff = a.totalSpent - a.medianTotalSpent;
  if (a.usedPeriods.length >= 2 && diff !== 0) {
    highlights.push(
      `Tổng chi ${money(a.totalSpent)}, ${diff > 0 ? "cao hơn" : "thấp hơn"} trung vị ${a.usedPeriods.length} kỳ ${money(Math.abs(diff))}.`,
    );
  } else {
    highlights.push(`Tổng chi ${money(a.totalSpent)}.`);
  }
  for (const f of a.flags.slice(0, 2)) highlights.push(`${f.message}.`);
  const top = a.categories[0];
  if (highlights.length < 3 && top && top.last > 0) {
    highlights.push(`Chi nhiều nhất: ${top.name} ${money(top.last)}.`);
  }
  if (highlights.length < 3 && a.dataNote) highlights.push(a.dataNote);

  const recommendations: Narrative["recommendations"] = [];
  const balanced = plans.find((p) => p.variant === "balanced") ?? plans[0];
  if (balanced) {
    const cut = balanced.cuts[0];
    if (cut) {
      const line = balanced.categories.find((c) => c.id === cut.refId);
      recommendations.push({
        text: `Giảm hạn mức ${cut.categoryName} xuống ${money(line?.proposed ?? 0)} (bớt ${money(cut.amount)} so với mức thường chi).`,
        refId: cut.refId,
      });
    } else {
      const flagged = a.flags[0];
      const line = flagged && balanced.categories.find((c) => c.id === flagged.refId);
      if (line) {
        recommendations.push({
          text: `Đặt hạn mức ${line.name} ${money(line.proposed)} để chi sát mức thường ngày.`,
          refId: line.id,
        });
      }
    }
    const goal =
      balanced.goals.find((g) => !g.onTrack && g.neededPerPeriod > 0) ??
      balanced.goals.find((g) => g.proposed > 0);
    if (goal) {
      recommendations.push({
        text: goal.onTrack
          ? `Nạp quỹ "${goal.name}" ${money(goal.proposed)} kỳ này để giữ đúng tiến độ.`
          : `Quỹ "${goal.name}" cần ${money(goal.neededPerPeriod)}/kỳ để kịp hạn; cân nhắc phương án Tiết kiệm mạnh.`,
        refId: goal.id,
      });
    } else if (balanced.emergency.proposed > 0) {
      recommendations.push({
        text: `Dành ${money(balanced.emergency.proposed)} cho quỹ dự phòng (mục tiêu ${money(balanced.emergency.targetAmount)}).`,
        refId: "emergency",
      });
    }
    if (balanced.applicable) {
      recommendations.push({
        text: balanced.feasible
          ? `Áp dụng phương án Cân bằng: tiết kiệm ${money(balanced.achievedSavings)} kỳ tới.`
          : `Mục tiêu tiết kiệm ${money(balanced.desiredSavings)} chưa khả thi; tối đa ${money(balanced.maxFeasibleSavings)}.`,
        refId: `plan:${balanced.variant}`,
      });
    }
  }
  return {
    title,
    highlights: highlights.slice(0, 3),
    recommendations: recommendations.slice(0, 3),
  };
}

/** Lấy các "số" trong văn bản (bỏ dấu nhóm nghìn/thập phân): "¥36.000" → "36000", "18,5 %" → "185". */
export function numberTokens(text: string): string[] {
  return (text.match(/\d[\d.,]*/g) ?? [])
    .map((t) => t.replace(/[.,]+$/, "").replace(/[.,]/g, ""))
    .filter((t) => t.length > 0)
    .map((t) => t.replace(/^0+(?=\d)/, ""));
}

/** Số nhỏ (đếm kỳ, "3 điểm"…) luôn được phép. */
const SMALL_NUMBER_MAX = 12;

/**
 * Câu của AI chỉ được dùng số có trong bản tóm tắt đã gửi (hoặc số nhỏ ≤ 12). Có số lạ → false.
 */
export function usesOnlyKnownNumbers(text: string, allowed: ReadonlySet<string>): boolean {
  return numberTokens(text).every((t) => allowed.has(t) || Number(t) <= SMALL_NUMBER_MAX);
}
