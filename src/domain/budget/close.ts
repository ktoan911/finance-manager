/**
 * Chốt kỳ và chuyển dư (D6).
 *
 * - Snapshot = các dòng của `computeBudgetPeriod` tại lúc chốt, SAU khi đã tính phần chuyển dư
 *   (rolloverOut), để số liệu "sống" ngay sau khi chốt khớp với snapshot.
 * - Chuyển dư chỉ áp dụng cho `remaining > 0` theo chính sách danh mục:
 *   `carry` → cùng danh mục kỳ kế; `return_unassigned` → Chưa phân bổ kỳ kế; `to_goal` → quỹ mục tiêu.
 *   Quỹ Chưa phân bổ dư thì chuyển sang Chưa phân bổ kỳ kế.
 * - `remaining < 0` không tự chuyển: trả danh sách để người dùng bù bằng transfer/advance.
 * - Phần đã dùng để bù đã nằm trong `transferOut`/`advanceOut` nên không bị chuyển dư lần nữa.
 */
import type { RolloverPolicy } from "@/contracts/enums";
import { yen, type Yen } from "../money";
import type { BudgetCategory, BudgetLine, BudgetPeriodComputation } from "./compute";
import type { MovementSides } from "./movements";

export interface RolloverPlanItem extends MovementSides {
  policy: RolloverPolicy | "unassigned_carry";
  amount: Yen;
  idempotencyKey: string;
}

export interface ClosePlan {
  snapshot: BudgetLine[];
  rollovers: RolloverPlanItem[];
  overspent: BudgetLine[];
}

export function rolloverIdempotencyKey(periodId: string, categoryId: string | null): string {
  return `rollover:${periodId}:${categoryId ?? "unassigned"}`;
}

function rolloverFor(
  periodId: string,
  nextPeriodId: string,
  line: BudgetLine,
  category: BudgetCategory | undefined,
): RolloverPlanItem | null {
  if (line.remaining <= 0) return null;
  const base = {
    fromPeriodId: periodId,
    fromCategoryId: line.categoryId,
    amount: line.remaining,
    idempotencyKey: rolloverIdempotencyKey(periodId, line.categoryId),
  };
  if (line.categoryId === null) {
    return {
      ...base,
      policy: "unassigned_carry",
      toPeriodId: nextPeriodId,
      toCategoryId: null,
      toGoalId: null,
    };
  }
  const policy = category?.rolloverPolicy ?? "carry";
  switch (policy) {
    case "carry":
      return {
        ...base,
        policy,
        toPeriodId: nextPeriodId,
        toCategoryId: line.categoryId,
        toGoalId: null,
      };
    case "return_unassigned":
      return { ...base, policy, toPeriodId: nextPeriodId, toCategoryId: null, toGoalId: null };
    case "to_goal":
      if (!category?.rolloverGoalId) return null;
      return {
        ...base,
        policy,
        toPeriodId: null,
        toCategoryId: null,
        toGoalId: category.rolloverGoalId,
      };
  }
}

const withRolloverOut = (line: BudgetLine, amount: number): BudgetLine => ({
  ...line,
  rolloverOut: yen(line.rolloverOut + amount),
  adjustedLimit: yen(line.adjustedLimit - amount),
  remaining: yen(line.remaining - amount),
});

/** Lập kế hoạch chốt kỳ từ kết quả tính hiện tại (kỳ chưa có rollover ra). */
export function planClose(
  computation: BudgetPeriodComputation,
  categories: readonly BudgetCategory[],
  nextPeriodId: string,
): ClosePlan {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const periodId = computation.period.id;
  const rollovers: RolloverPlanItem[] = [];
  const snapshot: BudgetLine[] = [];
  const overspent: BudgetLine[] = [];
  for (const line of [...computation.lines, computation.unassigned]) {
    const r = rolloverFor(
      periodId,
      nextPeriodId,
      line,
      line.categoryId ? byId.get(line.categoryId) : undefined,
    );
    if (r) rollovers.push(r);
    if (line.remaining < 0) overspent.push(line);
    snapshot.push(r ? withRolloverOut(line, r.amount) : line);
  }
  return { snapshot, rollovers, overspent };
}

/**
 * Chạy lại chuyển dư từ snapshot đã lưu (idempotent): mỗi dòng snapshot có `rolloverOut > 0`
 * sinh lại đúng movement với cùng khóa; ràng buộc UNIQUE ở DB loại bản trùng.
 */
export function rolloversFromSnapshot(
  periodId: string,
  nextPeriodId: string,
  snapshot: readonly Pick<BudgetLine, "categoryId" | "rolloverOut">[],
  categories: readonly BudgetCategory[],
): RolloverPlanItem[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const out: RolloverPlanItem[] = [];
  for (const row of snapshot) {
    if (row.rolloverOut <= 0) continue;
    const fake: BudgetLine = {
      categoryId: row.categoryId,
      base: yen(0),
      adjustments: yen(0),
      transferIn: yen(0),
      transferOut: yen(0),
      advanceIn: yen(0),
      advanceOut: yen(0),
      rolloverIn: yen(0),
      rolloverOut: yen(0),
      adjustedLimit: row.rolloverOut,
      spent: yen(0),
      remaining: row.rolloverOut,
    };
    const r = rolloverFor(
      periodId,
      nextPeriodId,
      fake,
      row.categoryId ? byId.get(row.categoryId) : undefined,
    );
    if (r) out.push(r);
  }
  return out;
}

export interface SnapshotDiff {
  categoryId: string | null;
  field: keyof Omit<BudgetLine, "categoryId">;
  snapshot: Yen;
  live: Yen;
}

/** So sánh snapshot với số liệu sống để báo xung đột (không tự sửa snapshot). */
export function diffSnapshot(
  snapshot: readonly BudgetLine[],
  live: BudgetPeriodComputation,
): SnapshotDiff[] {
  const liveLines = new Map([...live.lines, live.unassigned].map((l) => [l.categoryId, l]));
  const fields = ["adjustedLimit", "spent", "remaining"] as const;
  const out: SnapshotDiff[] = [];
  for (const s of snapshot) {
    const l = liveLines.get(s.categoryId);
    for (const f of fields) {
      const lv = l ? l[f] : yen(0);
      if (lv !== s[f]) out.push({ categoryId: s.categoryId, field: f, snapshot: s[f], live: lv });
    }
  }
  return out;
}
