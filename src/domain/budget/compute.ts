/**
 * Ngân sách = sổ cái (D6). `computeBudgetPeriod` là nguồn tính DUY NHẤT cho dashboard,
 * trang ngân sách, cảnh báo ứng, chốt kỳ và snapshot.
 *
 * adjustedLimit = base + adjustments + transferIn − transferOut + advanceIn − advanceOut
 *                 + rolloverIn − rolloverOut
 * remaining     = adjustedLimit − spent
 */
import type { MovementKind, RolloverPolicy } from "@/contracts/enums";
import { yen, type Yen } from "../money";
import type { LocalDate } from "../dates";

export type BaseMovementKind = Exclude<MovementKind, "reversal">;

export interface BudgetMovement {
  id: string;
  kind: MovementKind;
  fromPeriodId: string | null;
  fromCategoryId: string | null;
  toPeriodId: string | null;
  toCategoryId: string | null;
  toGoalId: string | null;
  /** Chỉ `goal_release` (và reversal của nó): quỹ nguồn. */
  fromGoalId?: string | null;
  amount: Yen;
  reason: string;
  reversesMovementId: string | null;
  /** Với `reversal`: loại của movement gốc (repo điền). */
  reversedKind?: BaseMovementKind | null;
  createdAt: number;
}

export interface BudgetCategory {
  id: string;
  name: string;
  archived: boolean;
  sortOrder: number;
  rolloverPolicy: RolloverPolicy;
  rolloverGoalId: string | null;
}

export interface BudgetPeriodInfo {
  id: string;
  start: LocalDate;
  endExclusive: LocalDate;
}

export interface BudgetPeriodData {
  /** Danh mục chi (kind = expense). */
  categories: readonly BudgetCategory[];
  /** Hạn mức cơ bản của kỳ này. */
  allocations: readonly { categoryId: string; amount: Yen }[];
  /** Mọi movement có `fromPeriodId` hoặc `toPeriodId` là kỳ này (gồm reversal). */
  movements: readonly BudgetMovement[];
  /** Chi tiêu ròng theo danh mục trong kỳ (xem `spendingByCategory`). */
  spending: ReadonlyMap<string, Yen>;
}

export interface BudgetLineValues {
  base: Yen;
  adjustments: Yen;
  transferIn: Yen;
  transferOut: Yen;
  advanceIn: Yen;
  advanceOut: Yen;
  rolloverIn: Yen;
  rolloverOut: Yen;
  adjustedLimit: Yen;
  spent: Yen;
  remaining: Yen;
}

export interface BudgetLine extends BudgetLineValues {
  /** `null` = quỹ "Chưa phân bổ" của kỳ. */
  categoryId: string | null;
}

export interface BudgetPeriodComputation {
  period: BudgetPeriodInfo;
  /** Các danh mục chi (đang dùng, hoặc đã lưu trữ nhưng có số liệu trong kỳ), theo `sortOrder`. */
  lines: BudgetLine[];
  /** Quỹ "Chưa phân bổ" (category NULL). */
  unassigned: BudgetLine;
  /** Tổng các dòng danh mục (không gồm Chưa phân bổ). */
  totals: BudgetLineValues;
}

type MutableValues = { -readonly [K in keyof BudgetLineValues]: number };

const emptyValues = (): MutableValues => ({
  base: 0,
  adjustments: 0,
  transferIn: 0,
  transferOut: 0,
  advanceIn: 0,
  advanceOut: 0,
  rolloverIn: 0,
  rolloverOut: 0,
  adjustedLimit: 0,
  spent: 0,
  remaining: 0,
});

const IN_FIELD: Record<BaseMovementKind, keyof MutableValues> = {
  adjustment: "adjustments",
  transfer: "transferIn",
  advance: "advanceIn",
  rollover: "rolloverIn",
  // D14.1: tiền quỹ hiện ở cột Chuyển vào/ra (có nhãn quỹ).
  goal_hold: "transferIn",
  goal_release: "transferIn",
};
const OUT_FIELD: Record<BaseMovementKind, keyof MutableValues> = {
  adjustment: "adjustments",
  transfer: "transferOut",
  advance: "advanceOut",
  rollover: "rolloverOut",
  goal_hold: "transferOut",
  goal_release: "transferOut",
};

/** Loại tác động và dấu của movement: reversal trừ đi đúng cột của bản gốc. */
export function movementEffectKind(m: BudgetMovement): { kind: BaseMovementKind; sign: 1 | -1 } {
  if (m.kind !== "reversal") return { kind: m.kind, sign: 1 };
  if (!m.reversedKind) throw new Error(`reversal ${m.id} thiếu reversedKind`);
  return { kind: m.reversedKind, sign: -1 };
}

const UNASSIGNED = "\u0000unassigned";

function finalize(v: MutableValues): BudgetLineValues {
  const adjustedLimit =
    v.base +
    v.adjustments +
    v.transferIn -
    v.transferOut +
    v.advanceIn -
    v.advanceOut +
    v.rolloverIn -
    v.rolloverOut;
  return {
    base: yen(v.base),
    adjustments: yen(v.adjustments),
    transferIn: yen(v.transferIn),
    transferOut: yen(v.transferOut),
    advanceIn: yen(v.advanceIn),
    advanceOut: yen(v.advanceOut),
    rolloverIn: yen(v.rolloverIn),
    rolloverOut: yen(v.rolloverOut),
    adjustedLimit: yen(adjustedLimit),
    spent: yen(v.spent),
    remaining: yen(adjustedLimit - v.spent),
  };
}

const isNonZero = (v: MutableValues) => Object.values(v).some((x) => x !== 0);

export function computeBudgetPeriod(
  period: BudgetPeriodInfo,
  data: BudgetPeriodData,
): BudgetPeriodComputation {
  const acc = new Map<string, MutableValues>();
  const get = (categoryId: string | null) => {
    const key = categoryId ?? UNASSIGNED;
    let v = acc.get(key);
    if (!v) acc.set(key, (v = emptyValues()));
    return v;
  };

  for (const a of data.allocations) get(a.categoryId).base += a.amount;

  for (const m of data.movements) {
    const { kind, sign } = movementEffectKind(m);
    // Phía "đích" (tăng hạn mức) thuộc kỳ này.
    if (m.toPeriodId === period.id) {
      get(m.toCategoryId)[IN_FIELD[kind]] += sign * m.amount;
    }
    // Phía "nguồn" (giảm hạn mức) thuộc kỳ này.
    if (m.fromPeriodId === period.id) {
      const field = OUT_FIELD[kind];
      // adjustment phía nguồn là điều chỉnh âm; các loại khác ghi vào cột "Out" dương.
      get(m.fromCategoryId)[field] += kind === "adjustment" ? -sign * m.amount : sign * m.amount;
    }
  }

  for (const [categoryId, amount] of data.spending) get(categoryId).spent += amount;

  const byId = new Map(data.categories.map((c) => [c.id, c]));
  const ordered = [...data.categories].sort(
    (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "vi"),
  );
  const lines: BudgetLine[] = [];
  for (const c of ordered) {
    const v = acc.get(c.id);
    if (c.archived && (!v || !isNonZero(v))) continue;
    lines.push({ categoryId: c.id, ...finalize(v ?? emptyValues()) });
  }
  // Số liệu trỏ tới danh mục không có trong danh sách (không nên xảy ra) vẫn được giữ, xếp cuối.
  for (const [key, v] of acc) {
    if (key === UNASSIGNED || byId.has(key)) continue;
    lines.push({ categoryId: key, ...finalize(v) });
  }

  const totalsRaw = emptyValues();
  for (const l of lines) {
    for (const k of Object.keys(totalsRaw) as (keyof MutableValues)[]) {
      if (k === "adjustedLimit" || k === "remaining") continue;
      totalsRaw[k] += l[k];
    }
  }

  return {
    period,
    lines,
    unassigned: { categoryId: null, ...finalize(acc.get(UNASSIGNED) ?? emptyValues()) },
    totals: finalize(totalsRaw),
  };
}

/** Dòng của một danh mục (`null` = Chưa phân bổ); trả dòng 0 nếu không có. */
export function lineFor(
  computation: BudgetPeriodComputation,
  categoryId: string | null,
): BudgetLine {
  if (categoryId === null) return computation.unassigned;
  return (
    computation.lines.find((l) => l.categoryId === categoryId) ?? {
      categoryId,
      ...finalize(emptyValues()),
    }
  );
}
