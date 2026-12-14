/**
 * Quỹ mục tiêu trên sổ cái ngân sách (D6, D14.1). Hàm thuần.
 *
 * Số đang giữ của một quỹ (một nguồn duy nhất, không tính hai lần):
 *   held = Σ vào quỹ − Σ ra quỹ − Σ goal_spendings
 * - Vào quỹ: `goal_hold` (`to_goal_id`) và `rollover` chính sách `to_goal` (`to_goal_id`).
 * - Ra quỹ: `goal_release` (`from_goal_id`).
 * - `reversal` trừ đúng tác động của bản gốc.
 * - `goal_spendings`: khoản chi trực tiếp bằng tiền quỹ (tiền đã rời phạm vi thanh khoản).
 *
 * D7: "tiền giữ cho quỹ" trong `availableUntilPayday` = Σ held (đã trừ goal_spendings; không trừ
 * thêm lần nữa).
 */
import type { LocalDate } from "../dates";
import { DomainError } from "../errors";
import { formatMoney, yen, type Currency, type Yen } from "../money";
import { movementEffectKind, type BudgetMovement } from "./compute";

export interface GoalSpending {
  id: string;
  goalId: string;
  transactionId: string;
  amount: Yen;
  createdAt: number;
}

/** Tác động có dấu của một movement lên quỹ `goalId` (+ vào, − ra, 0 không liên quan). */
export function goalEffect(m: BudgetMovement, goalId: string): number {
  const { kind, sign } = movementEffectKind(m);
  if ((kind === "goal_hold" || kind === "rollover") && m.toGoalId === goalId)
    return sign * m.amount;
  if (kind === "goal_release" && m.fromGoalId === goalId) return -sign * m.amount;
  return 0;
}

export interface GoalBalance {
  goalId: string;
  /** Σ vào quỹ (hold + rollover, sau đảo). */
  inflow: Yen;
  /** Σ rút về Chưa phân bổ (release, sau đảo). */
  released: Yen;
  /** Σ chi trực tiếp bằng tiền quỹ. */
  spent: Yen;
  held: Yen;
}

/** Số đang giữ của từng quỹ (quỹ không có tác động nào không xuất hiện). */
export function goalBalances(
  movements: readonly BudgetMovement[],
  spendings: readonly GoalSpending[],
): Map<string, GoalBalance> {
  const acc = new Map<string, { inflow: number; released: number; spent: number }>();
  const get = (id: string) => {
    let v = acc.get(id);
    if (!v) acc.set(id, (v = { inflow: 0, released: 0, spent: 0 }));
    return v;
  };
  for (const m of movements) {
    // Đảo một lần nạp làm giảm "vào quỹ"; đảo một lần rút làm giảm "đã rút".
    const { kind, sign } = movementEffectKind(m);
    if ((kind === "goal_hold" || kind === "rollover") && m.toGoalId) {
      get(m.toGoalId).inflow += sign * m.amount;
    } else if (kind === "goal_release" && m.fromGoalId) {
      get(m.fromGoalId).released += sign * m.amount;
    }
  }
  for (const sp of spendings) get(sp.goalId).spent += sp.amount;
  const out = new Map<string, GoalBalance>();
  for (const [goalId, v] of acc) {
    out.set(goalId, {
      goalId,
      inflow: yen(v.inflow),
      released: yen(v.released),
      spent: yen(v.spent),
      held: yen(v.inflow - v.released - v.spent),
    });
  }
  return out;
}

/** Số đang giữ của một quỹ (0 nếu chưa có tác động). */
export function goalHeld(
  goalId: string,
  movements: readonly BudgetMovement[],
  spendings: readonly GoalSpending[],
): Yen {
  return goalBalances(movements, spendings).get(goalId)?.held ?? yen(0);
}

/** Σ số đang giữ của mọi quỹ (D7: khoản "tiền giữ cho quỹ" trong dự phòng). */
export function totalGoalHeld(
  movements: readonly BudgetMovement[],
  spendings: readonly GoalSpending[],
): Yen {
  let total = 0;
  for (const b of goalBalances(movements, spendings).values()) total += b.held;
  return yen(total);
}

/**
 * Giữ cho quỹ **trong kỳ** `periodId` (ròng): goal_hold có phía nguồn ở kỳ này + rollover từ kỳ
 * này vào quỹ − goal_release về kỳ này (đều sau đảo). Có thể âm khi kỳ này rút nhiều hơn nạp.
 */
export function goalNetForPeriod(
  periodId: string,
  movements: readonly BudgetMovement[],
): Map<string, Yen> {
  const acc = new Map<string, number>();
  for (const m of movements) {
    const { kind, sign } = movementEffectKind(m);
    if (
      (kind === "goal_hold" || kind === "rollover") &&
      m.toGoalId &&
      m.fromPeriodId === periodId
    ) {
      acc.set(m.toGoalId, (acc.get(m.toGoalId) ?? 0) + sign * m.amount);
    } else if (kind === "goal_release" && m.fromGoalId && m.toPeriodId === periodId) {
      acc.set(m.fromGoalId, (acc.get(m.fromGoalId) ?? 0) - sign * m.amount);
    }
  }
  return new Map([...acc].map(([k, v]) => [k, yen(v)]));
}

/**
 * D14.1: nhãn quỹ cho cột Chuyển vào/ra của các dòng kỳ `periodId`. Khóa dòng là `categoryId`
 * (`null` = Chưa phân bổ). `in` là tiền vào dòng (nhả quỹ), `out` là tiền ra khỏi dòng (giữ quỹ,
 * chuyển dư vào quỹ không tính vì nằm ở cột Chuyển dư).
 */
export function goalTransfersByLine(
  periodId: string,
  movements: readonly BudgetMovement[],
): Map<string | null, { goalId: string; in: Yen; out: Yen }[]> {
  const acc = new Map<string | null, Map<string, { in: number; out: number }>>();
  const bucket = (line: string | null, goalId: string) => {
    let byGoal = acc.get(line);
    if (!byGoal) acc.set(line, (byGoal = new Map()));
    let v = byGoal.get(goalId);
    if (!v) byGoal.set(goalId, (v = { in: 0, out: 0 }));
    return v;
  };
  for (const m of movements) {
    const { kind, sign } = movementEffectKind(m);
    if (kind === "goal_hold" && m.toGoalId && m.fromPeriodId === periodId) {
      bucket(m.fromCategoryId, m.toGoalId).out += sign * m.amount;
    } else if (kind === "goal_release" && m.fromGoalId && m.toPeriodId === periodId) {
      bucket(m.toCategoryId, m.fromGoalId).in += sign * m.amount;
    }
  }
  const out = new Map<string | null, { goalId: string; in: Yen; out: Yen }[]>();
  for (const [line, byGoal] of acc) {
    const list = [...byGoal]
      .filter(([, v]) => v.in !== 0 || v.out !== 0)
      .map(([goalId, v]) => ({ goalId, in: yen(v.in), out: yen(v.out) }));
    if (list.length > 0) out.set(line, list);
  }
  return out;
}

/** Rút/chi không được vượt số đang giữ. Ném VALIDATION kèm số tối đa ở trường `amount`. */
export function assertWithinHeld(
  held: Yen,
  amount: number,
  currency: Currency,
  what = "Số rút",
): void {
  if (amount > held) {
    throw new DomainError("VALIDATION", `${what} vượt số quỹ đang giữ`, {
      amount: [`Tối đa ${formatMoney(Math.max(0, held), currency)}`],
    });
  }
}

export type GoalLedgerEntryKind =
  "hold" | "release" | "rollover" | "spending" | "reversal" | "template";

export interface GoalLedgerEntry {
  id: string;
  kind: GoalLedgerEntryKind;
  /** + vào quỹ, − ra quỹ. */
  amount: Yen;
  heldAfter: Yen;
  movement: BudgetMovement | null;
  spending: GoalSpending | null;
  createdAt: number;
}

/**
 * Lịch sử quỹ theo thời gian (cũ → mới) với số giữ sau mỗi bước. `templateMovementIds`: movement
 * sinh từ "Áp dụng mẫu" (hiện nhãn "template").
 */
export function goalLedger(
  goalId: string,
  movements: readonly BudgetMovement[],
  spendings: readonly GoalSpending[],
  templateMovementIds: ReadonlySet<string> = new Set(),
): GoalLedgerEntry[] {
  const items: Omit<GoalLedgerEntry, "heldAfter">[] = [];
  for (const m of movements) {
    const amount = goalEffect(m, goalId);
    if (amount === 0) continue;
    const kind: GoalLedgerEntryKind =
      m.kind === "reversal"
        ? "reversal"
        : templateMovementIds.has(m.id)
          ? "template"
          : m.kind === "goal_hold"
            ? "hold"
            : m.kind === "goal_release"
              ? "release"
              : "rollover";
    items.push({
      id: m.id,
      kind,
      amount: yen(amount),
      movement: m,
      spending: null,
      createdAt: m.createdAt,
    });
  }
  for (const sp of spendings) {
    if (sp.goalId !== goalId) continue;
    items.push({
      id: sp.id,
      kind: "spending",
      amount: yen(-sp.amount),
      movement: null,
      spending: sp,
      createdAt: sp.createdAt,
    });
  }
  items.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let held = 0;
  return items.map((it) => {
    held += it.amount;
    return { ...it, heldAfter: yen(held) };
  });
}

export interface GoalProgress {
  held: Yen;
  progressPct: number | null;
  remainingToTarget: Yen;
  achieved: boolean;
  /** Đã qua hạn (hôm nay > hạn) mà còn thiếu. */
  overdueShortfall: Yen | null;
}

/** Tiến độ quỹ: phần trăm làm tròn xuống, còn cần, đã đạt, thiếu khi quá hạn. */
export function goalProgress(
  goal: { targetAmount: Yen | null; targetDate: LocalDate | null },
  held: Yen,
  today: LocalDate,
): GoalProgress {
  const target = goal.targetAmount;
  if (target === null || target <= 0) {
    return {
      held,
      progressPct: null,
      remainingToTarget: yen(0),
      achieved: false,
      overdueShortfall: null,
    };
  }
  const remaining = Math.max(0, target - held);
  return {
    held,
    progressPct: Math.floor((Math.max(0, held) * 100) / target),
    remainingToTarget: yen(remaining),
    achieved: held >= target,
    overdueShortfall:
      goal.targetDate !== null && today > goal.targetDate && remaining > 0 ? yen(remaining) : null,
  };
}
