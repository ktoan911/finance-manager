/**
 * D25b §4: tự bù khi chi lố — bộ tính tất định quyết định (không phải LLM). Hàm thuần.
 *
 * Với mỗi danh mục vượt (còn lại < 0), số vượt `over`:
 * - Không làm gì khi vượt nhỏ: over < max(1 bước làm tròn, 5 % hạn mức điều chỉnh);
 *   hoặc sát cuối kỳ: còn ≤ 2 ngày (tính cả hôm nay) và over < 10 % hạn mức.
 * - Ngược lại bù bằng chuyển hạn mức, lấy lần lượt từ: danh mục cùng nhóm còn dư nhiều nhất →
 *   nhóm sở thích còn dư → (chỉ khi danh mục vượt thuộc nhu cầu) phần dư của nhu cầu khác.
 *   "Còn dư" = còn lại − phần dự kiến cần cho số ngày còn lại (hạn mức × ngày còn lại ÷ số ngày kỳ).
 *   Không bao giờ lấy từ Chưa phân bổ (tiết kiệm, gồm tiền thừa kỳ trước) hay quỹ mục tiêu.
 * - Không đủ thì bù phần có thể và báo phần còn vượt.
 */
import { roundingStepFor } from "./stats";
import { yen, type Currency, type Yen } from "../money";
import type { CategoryBucket } from "./assess";

export const REBALANCE_SMALL_PCT = 5;
export const REBALANCE_END_DAYS = 2;
export const REBALANCE_END_PCT = 10;

export interface RebalanceLine {
  categoryId: string;
  name: string;
  bucket: CategoryBucket;
  adjustedLimit: number;
  remaining: number;
}

export interface RebalanceInput {
  currency: Currency;
  lines: readonly RebalanceLine[];
  /** Danh mục cần xét (danh mục của khoản chi vừa ghi/sửa). */
  categoryIds: readonly string[];
  /** Số ngày còn lại của kỳ, tính cả hôm nay (≥ 0). */
  daysLeft: number;
  periodDays: number;
}

export type RebalanceOutcome = "small" | "end_of_period" | "covered" | "partial" | "no_source";

export interface RebalanceDecision {
  categoryId: string;
  name: string;
  over: Yen;
  outcome: RebalanceOutcome;
  transfers: { fromCategoryId: string; fromName: string; amount: Yen }[];
  uncovered: Yen;
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function decideRebalance(input: RebalanceInput): RebalanceDecision[] {
  const step = roundingStepFor(input.currency);
  const remaining = new Map(input.lines.map((l) => [l.categoryId, l.remaining]));
  const byId = new Map(input.lines.map((l) => [l.categoryId, l]));
  const days = Math.max(1, input.periodDays);
  const left = Math.max(0, Math.min(days, input.daysLeft));
  const surplus = (l: RebalanceLine) => {
    const need = Math.ceil((Math.max(0, l.adjustedLimit) * left) / days);
    return Math.max(0, (remaining.get(l.categoryId) ?? 0) - need);
  };
  const out: RebalanceDecision[] = [];
  const ids = [...new Set(input.categoryIds)].filter((id) => byId.has(id)).sort(cmp);
  for (const id of ids) {
    const line = byId.get(id)!;
    const over = -(remaining.get(id) ?? 0);
    if (over <= 0) continue;
    const limit = Math.max(0, line.adjustedLimit);
    const base = { categoryId: id, name: line.name, over: yen(over) };
    if (over < Math.max(step, Math.ceil((limit * REBALANCE_SMALL_PCT) / 100))) {
      out.push({ ...base, outcome: "small", transfers: [], uncovered: yen(over) });
      continue;
    }
    if (left <= REBALANCE_END_DAYS && over * 100 < limit * REBALANCE_END_PCT) {
      out.push({ ...base, outcome: "end_of_period", transfers: [], uncovered: yen(over) });
      continue;
    }
    const isNeed = line.bucket !== "flexible";
    const tiers: ((l: RebalanceLine) => boolean)[] = [
      (l) => l.bucket === line.bucket,
      (l) => l.bucket === "flexible",
      ...(isNeed ? [(l: RebalanceLine) => l.bucket !== "flexible"] : []),
    ];
    let rest = over;
    const transfers: RebalanceDecision["transfers"] = [];
    const used = new Set<string>();
    for (const inTier of tiers) {
      if (rest <= 0) break;
      const sources = input.lines
        .filter((l) => l.categoryId !== id && !used.has(l.categoryId) && inTier(l))
        .map((l) => ({ l, s: surplus(l) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || cmp(a.l.categoryId, b.l.categoryId));
      for (const { l, s } of sources) {
        if (rest <= 0) break;
        const take = Math.min(s, rest);
        transfers.push({ fromCategoryId: l.categoryId, fromName: l.name, amount: yen(take) });
        remaining.set(l.categoryId, (remaining.get(l.categoryId) ?? 0) - take);
        used.add(l.categoryId);
        rest -= take;
      }
    }
    remaining.set(id, (remaining.get(id) ?? 0) + (over - rest));
    out.push({
      ...base,
      outcome: transfers.length === 0 ? "no_source" : rest > 0 ? "partial" : "covered",
      transfers,
      uncovered: yen(rest),
    });
  }
  return out;
}
