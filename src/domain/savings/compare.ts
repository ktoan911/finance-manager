import { type LocalDate } from "../dates";
import { yen, type Yen } from "../money";
import { depositSchedule, simulateStrategy } from "./engine";
import {
  assertSavingsInput,
  STRATEGY_KEYS,
  STRATEGY_LABELS,
  type SavingsInput,
  type StrategyKey,
  type StrategyResult,
  type Valuation,
} from "./types";

/** Cách định giá cuối kỳ (D15a-C). */
export type ValuationMode = "at_end" | "hold_to_maturity";

export function valuationOf(result: StrategyResult, mode: ValuationMode): Valuation | null {
  return mode === "at_end" ? result.atEnd : result.holdToMaturity;
}

export interface RankedStrategy {
  rank: number;
  strategy: StrategyKey;
  label: string;
  result: StrategyResult;
  finalTotal: Yen;
  /** ≤ 0: kém phương án dẫn đầu bao nhiêu yên. */
  diffFromBest: Yen;
  /** So với "Không kỳ hạn" (đường cơ sở); `null` nếu đường cơ sở không xếp hạng được. */
  diffFromOrdinary: Yen | null;
}

export interface ReferenceStrategy {
  strategy: StrategyKey;
  label: string;
  result: StrategyResult;
  finalTotal: Yen | null;
  reason: "different_principal";
}

export interface ExcludedStrategy {
  strategy: StrategyKey;
  label: string;
  result: StrategyResult;
  reason: "not_computable" | "ordinary_rate_missing";
}

export interface StrategyComparison {
  valuation: ValuationMode;
  endDate: LocalDate;
  /** Tổng tiền góp của nhóm xếp hạng. */
  totalPrincipal: Yen;
  ranked: readonly RankedStrategy[];
  /** "Gửi một lần" khi có góp hằng tháng: mốc tham chiếu, không xếp hạng (D15a-G). */
  references: readonly ReferenceStrategy[];
  excluded: readonly ExcludedStrategy[];
  best: StrategyKey | null;
  results: Readonly<Record<StrategyKey, StrategyResult>>;
}

/**
 * Chạy cả bốn chiến lược trên cùng dòng tiền, xếp theo tổng cuối sau thuế (giảm dần; hòa thì theo
 * thứ tự `STRATEGY_KEYS`). Loại khỏi xếp hạng hàng không tính được ở cách định giá đã chọn, và
 * hàng có tiền ở không kỳ hạn khi chưa nhập lãi không kỳ hạn.
 */
export function compareStrategies(
  input: SavingsInput,
  options: { valuation?: ValuationMode } = {},
): StrategyComparison {
  assertSavingsInput(input);
  const valuation = options.valuation ?? "at_end";
  const results = Object.fromEntries(
    STRATEGY_KEYS.map((k) => [k, simulateStrategy(k, input)]),
  ) as Record<StrategyKey, StrategyResult>;
  const groupPrincipal = yen(depositSchedule(input).reduce((s, d) => s + d.amount, 0));

  const candidates: { strategy: StrategyKey; result: StrategyResult; finalTotal: Yen }[] = [];
  const references: ReferenceStrategy[] = [];
  const excluded: ExcludedStrategy[] = [];
  for (const strategy of STRATEGY_KEYS) {
    const result = results[strategy];
    const v = valuationOf(result, valuation);
    const label = STRATEGY_LABELS[strategy];
    if (result.totalPrincipal !== groupPrincipal) {
      references.push({
        strategy,
        label,
        result,
        finalTotal: v?.finalTotal ?? null,
        reason: "different_principal",
      });
    } else if (v === null) {
      excluded.push({ strategy, label, result, reason: "not_computable" });
    } else if (result.issues.some((i) => i.code === "ordinary_rate_missing")) {
      excluded.push({ strategy, label, result, reason: "ordinary_rate_missing" });
    } else {
      candidates.push({ strategy, result, finalTotal: v.finalTotal });
    }
  }
  const order = (k: StrategyKey) => STRATEGY_KEYS.indexOf(k);
  candidates.sort((a, b) => b.finalTotal - a.finalTotal || order(a.strategy) - order(b.strategy));
  const top = candidates[0]?.finalTotal ?? 0;
  const ordinary = candidates.find((c) => c.strategy === "ordinary_only");
  const ranked: RankedStrategy[] = candidates.map((c, i) => ({
    rank: i + 1,
    strategy: c.strategy,
    label: STRATEGY_LABELS[c.strategy],
    result: c.result,
    finalTotal: c.finalTotal,
    diffFromBest: yen(c.finalTotal - top),
    diffFromOrdinary: ordinary ? yen(c.finalTotal - ordinary.finalTotal) : null,
  }));
  return {
    valuation,
    endDate: results.ordinary_only.endDate,
    totalPrincipal: groupPrincipal,
    ranked,
    references,
    excluded,
    best: ranked[0]?.strategy ?? null,
    results,
  };
}
