/**
 * "Nếu mua món này?": dựng baseline từ dòng tiền + ngân sách hiện có rồi gọi `simulatePurchase`
 * thuần (không ghi gì). `savePlannedPurchase` dùng lại phép tính để kiểm `simulationHash` trước khi
 * ghi khoản mua dự kiến.
 */
import { purchaseDateAdvice } from "@/domain/automation";
import { readAutomationSettings } from "./automation";
import { createHash } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import type { BalancePointVM } from "@/contracts";
import type { PurchaseSimulationVM, SimulatePurchaseData } from "@/contracts/wave2";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen } from "@/domain/money";
import {
  simulatePurchase,
  type BudgetPeriodSnapshot,
  type PurchaseBaseline,
  type PurchaseSimulation,
} from "@/domain/planning";
import type { Executor } from "./executor";
import { domainGuard } from "./recurring";
import {
  budgetPeriodRefVM,
  cashflowCore,
  categoryRef,
  computeBudget,
  forecastSeries,
  rangeOf,
  resolveNextPeriod,
  resolvePeriod,
  cashflowSpan,
  coverRanges,
  loadDataSet,
  type DataSet,
} from "./views";

export interface SimulationRun {
  baseline: PurchaseBaseline;
  result: PurchaseSimulation;
  vm: PurchaseSimulationVM;
}

/** Kỳ ngân sách chứa ngày mua (và kỳ hiện tại, để baseline đủ). */
function budgetSnapshots(ds: DataSet, today: LocalDate, purchaseDate: LocalDate) {
  const periods = [resolvePeriod(ds, today)];
  while (periods.at(-1)!.shape.endExclusive <= purchaseDate && periods.length < 40) {
    periods.push(resolveNextPeriod(ds, periods.at(-1)!));
  }
  return periods.map((period) => {
    const comp = computeBudget(ds, period);
    const snapshot: BudgetPeriodSnapshot = {
      range: rangeOf(period),
      source: period.row ? "stored" : "default_preview",
      lines: [...comp.lines, comp.unassigned],
    };
    return { period, snapshot };
  });
}

/**
 * BE-3: dữ liệu cho mô phỏng chỉ gồm giao dịch từ đầu kỳ chứa hôm nay tới hết kỳ chứa ngày mua,
 * cộng khoảng dòng tiền (hôm nay → hết tầm dự báo).
 */
export async function loadSimulationData(
  ex: Executor,
  today: LocalDate,
  purchaseDate: LocalDate,
): Promise<DataSet> {
  return loadDataSet(ex, today, (c) => {
    const first = resolvePeriod(c, today).shape;
    const last = resolvePeriod(c, purchaseDate > today ? purchaseDate : today).shape;
    return coverRanges(
      [{ start: first.start, endExclusive: last.endExclusive }],
      cashflowSpan(c, today),
    );
  });
}

export async function runSimulation(
  ex: Executor,
  ds: DataSet,
  d: SimulatePurchaseData,
  today: LocalDate,
): Promise<SimulationRun> {
  if (d.date < today)
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      date: ["Ngày mua phải từ hôm nay trở đi"],
    });
  const category = ds.categoryById.get(d.categoryId);
  if (!category || category.kind !== "expense")
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      categoryId: ["Chọn danh mục chi"],
    });

  let schedule:
    | {
        closingDay: number;
        paymentDay: number;
        paymentMonth: "same_month" | "next_month";
        effectiveFrom: LocalDate;
      }[]
    | null = null;
  if (d.method.kind === "cash") {
    const acc = ds.accountById.get(d.method.accountId);
    if (!acc || !acc.includeInCashflow || acc.archivedAt !== null)
      throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
        "method.accountId": ["Chọn tài khoản thanh khoản đang dùng"],
      });
  } else {
    const card = ds.accountById.get(d.method.cardAccountId);
    if (!card || card.type !== "credit_card")
      throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
        "method.cardAccountId": ["Chọn thẻ tín dụng"],
      });
    const rows = await ex
      .select()
      .from(p.cardSchedules)
      .where(eq(p.cardSchedules.cardAccountId, card.id))
      .orderBy(asc(p.cardSchedules.effectiveFrom));
    schedule = rows.length
      ? rows.map((r) => ({
          closingDay: r.closingDay,
          paymentDay: r.paymentDay,
          paymentMonth: r.paymentMonth,
          effectiveFrom: r.effectiveFrom,
        }))
      : null;
  }

  const core = cashflowCore(ds, today);
  const budgets = budgetSnapshots(ds, today, d.date);
  const baseline: PurchaseBaseline = {
    today,
    nextPayday: core.nextPayday,
    forecast: core.forecast.points.map((x) => ({ date: x.date, balance: x.balance })),
    availableUntilPayday: core.available.amount,
    budgetPeriods: budgets.map((b) => b.snapshot),
  };
  const result = domainGuard(() =>
    simulatePurchase(baseline, {
      label: d.label,
      amount: d.amount,
      date: d.date,
      categoryId: d.categoryId,
      method:
        d.method.kind === "cash"
          ? { kind: "cash", accountId: d.method.accountId }
          : {
              kind: "card",
              cardAccountId: d.method.cardAccountId,
              schedule,
              paymentDate: d.method.paymentDate ?? null,
            },
    }),
  );

  const seriesBefore = forecastSeries(core);
  const outflow = result.outflowDate;
  const seriesAfter: BalancePointVM[] = result.afterForecast.map((x, i) => {
    const base = seriesBefore[i];
    const hit = outflow !== null && x.date === outflow;
    return {
      date: x.date,
      balance: x.balance,
      kind: "forecast",
      inflow: base?.inflow ?? yen(0),
      outflow: yen((base?.outflow ?? 0) + (hit ? d.amount : 0)),
      events: [
        ...(base?.events ?? []),
        ...(hit
          ? [{ label: d.label, amount: yen(-d.amount), plannedItemId: null, overdue: false }]
          : []),
      ],
    };
  });

  let budget: PurchaseSimulationVM["budget"] = null;
  if (result.budget.status === "ok") {
    const effect = result.budget;
    const match = budgets.find((b) => b.snapshot.range.start === effect.period.start)!;
    budget = {
      period: budgetPeriodRefVM(ds, match.period, today),
      isPreview: effect.source === "default_preview",
      category: categoryRef(category),
      adjustedLimit: effect.before.adjustedLimit,
      spentBefore: effect.before.spent,
      spentAfter: effect.after.spent,
      remainingBefore: effect.before.remaining,
      remainingAfter: effect.after.remaining,
      overBudgetAfter: effect.overBudgetAfter,
    };
  }
  const lowestAfter = result.lowest?.after ?? null;
  const firstNegativeAfter = result.firstNegative?.after ?? null;
  const vmWithoutHash: Omit<PurchaseSimulationVM, "simulationHash"> = {
    budget,
    outflowDate: result.outflowDate,
    cardStatementKey: result.statement?.key ?? null,
    availableBefore: result.availableUntilPayday.before,
    availableAfter: result.availableUntilPayday.after,
    lowestBefore: result.lowest?.before ?? null,
    lowestAfter,
    firstNegative: result.firstNegative,
    shortfallAfter:
      lowestAfter && lowestAfter.balance < 0 && firstNegativeAfter
        ? { amount: yen(-lowestAfter.balance), date: firstNegativeAfter }
        : null,
    outsideHorizon: result.outsideHorizon,
    gaps: result.gaps,
    seriesBefore,
    seriesAfter,
    dateAdvice:
      d.method.kind === "cash" && (await readAutomationSettings(ex)).enabled.purchaseAdvice
        ? purchaseDateAdvice(
            core.forecast.points.map((x) => ({ date: x.date, balance: x.balance })),
            d.amount,
            ds.settings.reserveAmount,
            d.date,
          )
        : null,
  };
  const simulationHash = createHash("sha256")
    .update(
      JSON.stringify([
        d,
        baseline.availableUntilPayday,
        baseline.forecast,
        budget && [budget.adjustedLimit, budget.spentBefore],
      ]),
    )
    .digest("hex");
  return { baseline, result, vm: { ...vmWithoutHash, simulationHash } };
}

/** Ghi khoản mua dự kiến: tiền mặt → kế hoạch chi ở ngày mua; thẻ → kế hoạch trên tài khoản thẻ. */
export async function insertPlannedPurchase(
  ex: Executor,
  d: SimulatePurchaseData & { idempotencyKey: string; note?: string | null | undefined },
): Promise<{ id: string; replayed: boolean; cardId: string | null }> {
  const accountId = d.method.kind === "cash" ? d.method.accountId : d.method.cardAccountId;
  const inserted = await ex
    .insert(s.plannedItems)
    .values({
      date: d.date,
      direction: "out",
      amount: d.amount,
      accountId,
      categoryId: d.categoryId,
      label: d.label,
      note: d.note ?? null,
      idempotencyKey: d.idempotencyKey,
    })
    .onConflictDoNothing({ target: s.plannedItems.idempotencyKey })
    .returning();
  if (inserted[0]) {
    return {
      id: inserted[0].id,
      replayed: false,
      cardId: d.method.kind === "card" ? d.method.cardAccountId : null,
    };
  }
  const original = await ex
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.idempotencyKey, d.idempotencyKey))
    .get();
  return { id: original!.id, replayed: true, cardId: null };
}

/** Gửi lại cùng khóa: trả id khoản đã lưu (D5). */
export async function findPlannedByKey(
  ex: Executor,
  idempotencyKey: string,
): Promise<string | null> {
  const row = await ex
    .select({ id: s.plannedItems.id })
    .from(s.plannedItems)
    .where(eq(s.plannedItems.idempotencyKey, idempotencyKey))
    .get();
  return row?.id ?? null;
}
