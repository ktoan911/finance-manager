/**
 * Tiền đang giữ cho quỹ mục tiêu (D7, D14.1): phần dự phòng của "Còn tiêu được".
 *
 * Số giữ của một quỹ = Σ vào quỹ (`goal_hold`, `rollover` sang quỹ) − Σ ra quỹ (`goal_release`)
 * ± reversal của chúng − Σ `goal_spendings` (tiền quỹ đã chi bằng giao dịch thật: khoản chi đó đã
 * làm giảm số dư thanh khoản nên không trừ dự phòng thêm lần nữa). Âm được kẹp về 0 theo từng quỹ.
 */
import { yen, type Yen } from "../money";

export interface GoalMovementLike {
  kind: string;
  amount: number;
  toGoalId: string | null;
  fromGoalId?: string | null;
  /** Với `reversal`: loại của bản gốc. */
  reversedKind?: string | null;
}

export interface GoalSpendingLike {
  goalId: string;
  amount: number;
}

export interface GoalReserve {
  total: Yen;
  byGoal: Map<string, Yen>;
}

export function computeGoalReserve(
  movements: readonly GoalMovementLike[],
  spendings: readonly GoalSpendingLike[] = [],
  /** Quỹ đã lưu trữ vẫn tính nếu còn giữ tiền; truyền danh sách để giới hạn (mặc định: mọi quỹ). */
  goalIds?: ReadonlySet<string>,
): GoalReserve {
  const held = new Map<string, number>();
  const add = (goalId: string | null | undefined, amount: number) => {
    if (!goalId) return;
    held.set(goalId, (held.get(goalId) ?? 0) + amount);
  };
  for (const m of movements) {
    const sign = m.kind === "reversal" ? -1 : 1;
    const kind = m.kind === "reversal" ? m.reversedKind : m.kind;
    if (kind === "goal_hold" || kind === "rollover") add(m.toGoalId, sign * m.amount);
    else if (kind === "goal_release") add(m.fromGoalId, -sign * m.amount);
  }
  for (const s of spendings) add(s.goalId, -s.amount);
  const byGoal = new Map<string, Yen>();
  let total = 0;
  for (const [goalId, amount] of held) {
    if (goalIds && !goalIds.has(goalId)) continue;
    const v = Math.max(0, amount);
    byGoal.set(goalId, yen(v));
    total += v;
  }
  return { total: yen(total), byGoal };
}
