/**
 * D39: "Nhận lương" — dồn tiền về Tiết kiệm tự do, lập và áp dụng phân bổ kỳ mới bằng bộ tính tư
 * vấn (biến thể "Theo mục tiêu") với câu trả lời của người dùng. Không gọi mạng.
 */
import type {
  ApplyPaydayResult,
  PaydayAnswersData,
  PaydayPeriodVM,
  PaydayPlanVM,
  PaydaySweepResult,
  PaydayVM,
} from "@/contracts/payday";
import { PAYDAY_LOOSEN_FACTOR, PAYDAY_TIGHTEN_FACTOR } from "@/contracts/payday";
import { goalBalances } from "@/domain/budget";
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Yen } from "@/domain/money";
import type { AllocationPlan } from "@/domain/advisor";
import { assessmentOf, loadAdvisorData, planOf, type AdvisorData } from "./advisor";
import { applyPlanCore } from "./advisor-apply";
import { recordCloseCarryover } from "./advisor-auto";
import { markAutoApplied, writePeriodPlan } from "./advisor-store";
import { closePeriod, computePeriodBudget, createBudgetAdjustment } from "./budget";
import type { Executor } from "./executor";
import { insertGoalMovement, listGoals, loadGoalMovements, loadGoalSpendings } from "./goals";
import { ensurePeriodContaining, findPeriodContainingDate, findPreviousPeriod } from "./periods";
import { readServerValue, SERVER_KEYS, writeServerValue } from "./server-kv";
import { loadCore, resolvePeriod } from "./views";

/** Bấm "Nhận lương" khi kỳ hiện tại còn ≤ 3 ngày ⇒ coi là lương kỳ kế (về sớm vì cuối tuần). */
export const PAYDAY_EARLY_DAYS = 3;

interface PaydayRecord {
  sweeps: number;
  sweptAt: number | null;
  appliedAt: number | null;
  savings: number | null;
  /** D41: chi lố kỳ trước chọn "trừ vào tháng này". */
  deductions?: { categoryId: string; name: string; amount: number }[];
  /** D41: đã ghi điều chỉnh trừ (một lần mỗi kỳ). */
  deductionsAppliedAt?: number | null;
  /** D58: ngày bấm Nhận lương lần đầu cho kỳ này (khung gửi về nhà tính từ đây). */
  receivedOn?: LocalDate;
}
type PaydayStore = Record<string, PaydayRecord>;

async function readStore(ex: Executor): Promise<PaydayStore> {
  const v = await readServerValue<PaydayStore>(ex, SERVER_KEYS.payday);
  return v && typeof v === "object" ? v : {};
}

async function patchRecord(ex: Executor, start: LocalDate, patch: Partial<PaydayRecord>) {
  const store = await readStore(ex);
  const cur: PaydayRecord = store[start] ?? {
    sweeps: 0,
    sweptAt: null,
    appliedAt: null,
    savings: null,
  };
  store[start] = { ...cur, ...patch };
  const keys = Object.keys(store).sort().slice(-24);
  await writeServerValue(
    ex,
    SERVER_KEYS.payday,
    Object.fromEntries(keys.map((k) => [k, store[k]])),
  );
}

export async function paydayTarget(ex: Executor, today: LocalDate): Promise<PaydayPeriodVM> {
  const core = await loadCore(ex, today);
  const cur = resolvePeriod(core, today);
  if (diffDays(today, cur.shape.endExclusive) <= PAYDAY_EARLY_DAYS) {
    const next = resolvePeriod(core, cur.shape.endExclusive);
    return { start: next.shape.start, endExclusive: next.shape.endExclusive, isNext: true };
  }
  return { start: cur.shape.start, endExclusive: cur.shape.endExclusive, isNext: false };
}

async function goalHoldings(ex: Executor) {
  const [goals, movements, spendings] = await Promise.all([
    listGoals(ex),
    loadGoalMovements(ex),
    loadGoalSpendings(ex),
  ]);
  const balances = goalBalances(movements, spendings);
  return goals
    .filter((g) => g.archivedAt === null)
    .map((g) => ({ goalId: g.id, name: g.name, held: yen(balances.get(g.id)?.held ?? 0) }))
    .filter((g) => g.held > 0);
}

async function previousInfo(ex: Executor, today: LocalDate, targetStart: LocalDate) {
  const prev = await findPreviousPeriod(ex, { start: targetStart });
  if (!prev) return null;
  const closed = prev.status === "closed";
  const canClose = !closed && today >= (prev.endExclusive as LocalDate);
  let leftovers: { categoryId: string; name: string; amount: Yen }[] = [];
  const comp = await computePeriodBudget(ex, prev);
  const core = await loadCore(ex, today);
  const nameOf = (id: string) => core.categoryById.get(id)?.name ?? "Danh mục";
  if (!closed) {
    leftovers = comp.lines
      .filter((l) => l.categoryId !== null && l.remaining > 0)
      .map((l) => ({
        categoryId: l.categoryId!,
        name: nameOf(l.categoryId!),
        amount: yen(l.remaining),
      }));
  }
  // D41: trong kỳ để âm; tới kỳ lương mới hỏi bù từ đâu.
  const overspent = comp.lines
    .filter((l) => l.categoryId !== null && l.remaining < 0)
    .map((l) => ({
      categoryId: l.categoryId!,
      name: nameOf(l.categoryId!),
      amount: yen(-l.remaining),
    }));
  return {
    row: prev,
    vm: {
      start: prev.start as LocalDate,
      endExclusive: prev.endExclusive as LocalDate,
      closed,
      canClose,
      leftovers,
      leftoverTotal: yen(leftovers.reduce((t, l) => t + l.amount, 0)),
      overspent,
    },
  };
}

export async function buildPaydayVM(
  ex: Executor,
  today: LocalDate,
  poolNow: Yen,
): Promise<PaydayVM> {
  const target = await paydayTarget(ex, today);
  const [prev, goals, store, data] = await Promise.all([
    previousInfo(ex, today, target.start),
    goalHoldings(ex),
    readStore(ex),
    loadAdvisorData(ex, today, { targetStart: target.start }),
  ]);
  const assessment = assessmentOf(data);
  const stats = new Map(assessment?.categories.map((c) => [c.categoryId, c]) ?? []);
  const goalsTotal = goals.reduce((t, g) => t + g.held, 0);
  const rec = store[target.start];
  const income = data.targetIncome.amount;
  const step = data.currency === "VND" ? 50_000 : 500;
  const suggested = rec?.savings ?? Math.ceil((income * 0.2) / step) * step;
  return {
    today,
    target,
    sweep: {
      doneAt: rec?.sweptAt ?? null,
      previous: prev?.vm ?? null,
      goals,
      goalsTotal: yen(goalsTotal),
      poolNow,
      poolAfter: yen(poolNow + goalsTotal),
      deductions: (rec?.deductions ?? []).map((d) => ({ ...d, amount: yen(d.amount) })),
    },
    prefill: {
      income,
      incomeSource: data.targetIncome.source,
      savings: yen(Math.max(0, suggested)),
    },
    categories: data.core.categories
      .filter((c) => c.kind === "expense" && c.archivedAt === null)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => {
        const st = stats.get(c.id);
        const g = c.spendingGroup;
        return {
          id: c.id,
          name: c.name,
          bucket: g === "fixed" ? "fixed" : g === "essential" ? "essential" : "flexible",
          last: st?.last ?? yen(0),
          median: st?.median ?? yen(0),
        } as const;
      }),
    goals: data.goals.map((g) => ({
      id: g.id,
      name: g.name,
      targetAmount: g.targetAmount,
      targetDate: g.targetDate,
    })),
    appliedAt: rec?.appliedAt ?? null,
    currency: data.currency,
  };
}

// ---------------------------------------------------------------------------
// 1. Dồn về Tiết kiệm tự do
// ---------------------------------------------------------------------------

export async function sweepToSavings(
  ex: Executor,
  today: LocalDate,
  input: {
    targetPeriodStart: LocalDate;
    includeGoals: boolean;
    overspent?: { categoryId: string; mode: "savings" | "next" }[];
  },
): Promise<Omit<PaydaySweepResult, "poolBefore" | "poolAfter">> {
  const target = await paydayTarget(ex, today);
  if (target.start !== input.targetPeriodStart)
    throw new DomainError("CONFLICT", "Kỳ lương vừa đổi. Mở lại trang Nhận lương.");
  const { period } = await ensurePeriodContaining(ex, target.start);
  if (period.start !== target.start)
    throw new DomainError("CONFLICT", "Lịch kỳ vừa thay đổi, vui lòng thử lại");

  // Chốt kỳ trước: mọi phần dư hạn mức về "Chưa phân bổ" kỳ mới (bỏ qua chính sách chuyển dư
  // của từng danh mục, theo ý người dùng "dồn hết về tiết kiệm").
  const prev = await previousInfo(ex, today, target.start);
  let closedPrevious = false;
  if (prev && prev.vm.canClose) {
    const res = await closePeriod(ex, prev.row.id, today, () => "return_unassigned");
    await recordCloseCarryover(ex, today, res.period.id, res.nextPeriod.id);
    closedPrevious = !res.replayed;
  }

  const store = await readStore(ex);
  const rec = store[target.start];
  const n = (rec?.sweeps ?? 0) + 1;
  // D41: chi lố kỳ trước chọn "trừ vào tháng này" — lưu lại, trừ khi Áp dụng (sau khi chia).
  const wantNext = new Set(
    (input.overspent ?? []).filter((o) => o.mode === "next").map((o) => o.categoryId),
  );
  const deductions = rec?.deductionsAppliedAt
    ? (rec.deductions ?? [])
    : (prev?.vm.overspent ?? [])
        .filter((o) => wantNext.has(o.categoryId))
        .map((o) => ({ categoryId: o.categoryId, name: o.name, amount: o.amount as number }));
  const goalsReleased: PaydaySweepResult["goalsReleased"] = [];
  if (input.includeGoals) {
    for (const g of await goalHoldings(ex)) {
      // Khóa `advisor:` để phần nạp tư vấn của kỳ này tính ròng (áp dụng sau nạp lại đúng số).
      await insertGoalMovement(ex, {
        kind: "goal_release",
        goalId: g.goalId,
        periodId: period.id,
        amount: g.held,
        reason: "Nhận lương: dồn quỹ về Tiết kiệm tự do",
        idempotencyKey: `advisor:payday:${target.start}:${n}:${g.goalId}`,
      });
      goalsReleased.push({ goalId: g.goalId, name: g.name, amount: g.held });
    }
  }
  await patchRecord(ex, target.start, {
    sweeps: n,
    sweptAt: Date.now(),
    deductions,
    receivedOn: rec?.receivedOn ?? today,
  });
  return {
    closedPrevious,
    deductions: deductions.map((d) => ({ ...d, amount: yen(d.amount) })),
    leftoverTotal: prev?.vm.leftoverTotal ?? yen(0),
    goalsReleased,
  };
}

// ---------------------------------------------------------------------------
// 2. Phương án theo câu trả lời
// ---------------------------------------------------------------------------

export function savingsAmountOf(a: PaydayAnswersData, step: number): Yen {
  if (a.savings.mode === "amount") return yen(a.savings.amount);
  return yen(Math.round((a.income * a.savings.percent) / 100 / step) * step);
}

export interface PaydayComputation {
  data: AdvisorData;
  plan: AllocationPlan;
  vm: PaydayPlanVM;
}

export async function computePaydayPlan(
  ex: Executor,
  today: LocalDate,
  a: PaydayAnswersData,
): Promise<PaydayComputation> {
  const target = await paydayTarget(ex, today);
  if (target.start !== a.targetPeriodStart)
    throw new DomainError("CONFLICT", "Kỳ lương vừa đổi. Mở lại trang Nhận lương.");
  const data = await loadAdvisorData(ex, today, { targetStart: target.start });
  if (data.target.row?.status === "closed")
    throw new DomainError("PERIOD_CLOSED", "Kỳ này đã chốt. Mở Ngân sách để tạo điều chỉnh.");
  const step = data.currency === "VND" ? 50_000 : 500;
  const desiredSavings = savingsAmountOf(a, step);
  const factors = new Map(
    a.adjustments.map((x) => [
      x.categoryId,
      x.direction === "tighten" ? PAYDAY_TIGHTEN_FACTOR : PAYDAY_LOOSEN_FACTOR,
    ]),
  );
  const assessment = assessmentOf(data);
  const plan = planOf(
    data,
    assessment,
    { variant: "target", desiredSavings, priorityGoalIds: [] },
    {
      income: yen(a.income),
      specialItems: a.specialItems.map((x, i) => ({
        id: `payday:${i}`,
        name: x.name,
        amount: yen(x.amount),
        categoryId: x.categoryId,
      })),
      baselineFactor: factors,
    },
  );
  const stats = new Map(assessment?.categories.map((c) => [c.categoryId, c]) ?? []);
  const adj = new Map(a.adjustments.map((x) => [x.categoryId, x.direction]));
  // D40: phần tháng trước đã ứng của kỳ đích ("tháng này tiêu, tháng sau nhịn").
  const advancedOut = new Map<string, number>();
  if (data.target.row) {
    const comp = await computePeriodBudget(ex, data.target.row);
    for (const l of comp.lines) {
      if (l.categoryId && l.advanceOut > 0) advancedOut.set(l.categoryId, l.advanceOut);
    }
  }
  const deductions = new Map(
    ((await readStore(ex))[target.start]?.deductions ?? []).map((d) => [d.categoryId, d.amount]),
  );
  const vm = paydayPlanVM(target, plan, desiredSavings, stats, adj, advancedOut, deductions);
  const missing = [...deductions.keys()].filter(
    (id) => !plan.categories.some((c) => c.categoryId === id),
  );
  if (missing.length > 0) {
    vm.notes.push(
      `Chi lố tháng trước của ${missing.length} danh mục không có hạn mức tháng này vẫn sẽ được trừ (danh mục sẽ âm).`,
    );
  }
  return { data, plan, vm };
}

function paydayPlanVM(
  target: PaydayPeriodVM,
  plan: AllocationPlan,
  desiredSavings: Yen,
  stats: Map<string, { last: Yen; median: Yen }>,
  adj: Map<string, "tighten" | "loosen">,
  advancedOut: Map<string, number>,
  deductions: Map<string, number>,
): PaydayPlanVM {
  const categories = plan.categories.map((c) => ({
    categoryId: c.categoryId,
    name: c.name,
    bucket: c.bucket,
    last: stats.get(c.categoryId)?.last ?? yen(0),
    median: stats.get(c.categoryId)?.median ?? yen(0),
    proposed: c.proposed,
    special: c.special,
    adjustment: adj.get(c.categoryId) ?? null,
    reason: c.reason,
    advancedOut: yen(advancedOut.get(c.categoryId) ?? 0),
    overspendDeduct: yen(deductions.get(c.categoryId) ?? 0),
  }));
  const goals = plan.goals
    .filter((g) => g.proposed > 0 || g.neededPerPeriod > 0)
    .map((g) => ({
      goalId: g.goalId,
      name: g.name,
      proposed: g.proposed,
      neededPerPeriod: g.neededPerPeriod,
    }));
  return finishPlanVM({
    target,
    income: plan.income,
    desiredSavings,
    categories,
    goals,
    uncategorizedSpecial: plan.uncategorizedSpecial,
    debtTotal: plan.debtTotal,
    feasible: plan.feasible,
    notes: [...plan.notes],
  });
}

/** Tính các tổng (dùng lại sau khi người dùng sửa số). */
export function finishPlanVM(
  p: Omit<PaydayPlanVM, "limitsTotal" | "goalsTotal" | "toFreeSavings">,
): PaydayPlanVM {
  const limitsTotal = p.categories.reduce((t, c) => t + c.proposed, 0) + p.uncategorizedSpecial;
  const goalsTotal = p.goals.reduce((t, g) => t + g.proposed, 0);
  return {
    ...p,
    limitsTotal: yen(limitsTotal),
    goalsTotal: yen(goalsTotal),
    toFreeSavings: yen(p.income - limitsTotal - goalsTotal - p.debtTotal),
  };
}

// ---------------------------------------------------------------------------
// 3. Áp dụng
// ---------------------------------------------------------------------------

export async function applyPaydayPlan(
  ex: Executor,
  today: LocalDate,
  a: PaydayAnswersData,
  edits: {
    categories: { categoryId: string; amount: number }[];
    goals: { goalId: string; amount: number }[];
    uncategorizedSpecial?: number;
  },
  opKey: string,
): Promise<Omit<ApplyPaydayResult, "poolAfter">> {
  const { data, plan, vm } = await computePaydayPlan(ex, today, a);
  const catEdit = new Map(edits.categories.map((e) => [e.categoryId, e.amount]));
  const goalEdit = new Map(edits.goals.map((e) => [e.goalId, e.amount]));
  for (const id of catEdit.keys())
    if (!plan.categories.some((c) => c.categoryId === id))
      throw new DomainError("VALIDATION", "Danh mục không có trong phương án", {
        "edits.categories": ["Danh mục không có trong phương án"],
      });
  const edited: AllocationPlan = {
    ...plan,
    categories: plan.categories.map((c) =>
      catEdit.has(c.categoryId) ? { ...c, proposed: yen(catEdit.get(c.categoryId)!) } : c,
    ),
    goals: plan.goals.map((g) =>
      goalEdit.has(g.goalId) ? { ...g, proposed: yen(goalEdit.get(g.goalId)!) } : g,
    ),
    uncategorizedSpecial:
      edits.uncategorizedSpecial !== undefined
        ? yen(edits.uncategorizedSpecial)
        : plan.uncategorizedSpecial,
  };
  const out = await applyPlanCore(ex, data, { ...edited, applicable: true }, `payday:${opKey}`);
  // Đã trả lời câu hỏi kỳ này + đánh dấu đã phân bổ ⇒ tự động không ghi đè hạn mức vừa đặt.
  await writePeriodPlan(
    ex,
    out.periodStart,
    a.specialItems.length > 0 ? "answered" : "none",
    a.specialItems.map((x) => ({ name: x.name, maxAmount: x.amount, categoryId: x.categoryId })),
  );
  await markAutoApplied(ex, out.periodStart, Date.now());
  // D41: trừ chi lố tháng trước vào hạn mức tháng này (một lần mỗi kỳ; áp dụng lại không trừ lặp).
  const rec = (await readStore(ex))[out.periodStart];
  let overspendDeducted = 0;
  if (rec?.deductions?.length && !rec.deductionsAppliedAt) {
    for (const d of rec.deductions) {
      if (d.amount <= 0) continue;
      await createBudgetAdjustment(ex, {
        periodId: out.periodId,
        categoryId: d.categoryId,
        amount: -d.amount,
        reason: "Trừ chi lố tháng trước (tháng này nhịn)",
        idempotencyKey: `payday:${out.periodStart}:deduct:${d.categoryId}`,
      });
      overspendDeducted += d.amount;
    }
    await patchRecord(ex, out.periodStart, { deductionsAppliedAt: Date.now() });
  }
  const final = finishPlanVM({
    ...vm,
    categories: vm.categories.map((c) =>
      catEdit.has(c.categoryId) ? { ...c, proposed: yen(catEdit.get(c.categoryId)!) } : c,
    ),
    goals: vm.goals.map((g) =>
      goalEdit.has(g.goalId) ? { ...g, proposed: yen(goalEdit.get(g.goalId)!) } : g,
    ),
    uncategorizedSpecial: edited.uncategorizedSpecial,
  });
  await patchRecord(ex, out.periodStart, {
    appliedAt: Date.now(),
    savings: vm.desiredSavings,
    receivedOn: (await readStore(ex))[out.periodStart]?.receivedOn ?? today,
  });
  return {
    periodStart: out.periodStart,
    overspendDeducted: yen(overspendDeducted),
    allocationsChanged: out.allocationsChanged,
    goalsHeld: yen(out.goalHolds.reduce((t, g) => t + g.amount, 0)),
    goalsPending: yen((out.goalPending ?? []).reduce((t, g) => t + g.amount, 0)),
    toFreeSavings: final.toFreeSavings,
  };
}

/** Kỳ chứa hôm nay đã có bản ghi Nhận lương chưa (thẻ nhắc ở Trang chủ). */
export async function paydayStatus(ex: Executor, today: LocalDate) {
  const target = await paydayTarget(ex, today);
  const store = await readStore(ex);
  const rec = store[target.start];
  const stored = await findPeriodContainingDate(ex, target.start);
  return {
    target,
    done: Boolean(rec?.appliedAt),
    /** Gợi ý bấm: 3 ngày đầu kỳ (hoặc ≤ 3 ngày trước kỳ kế) và chưa làm. */
    due:
      !rec?.appliedAt &&
      (target.isNext || today < addDays(target.start, PAYDAY_EARLY_DAYS + 1)) &&
      stored?.status !== "closed",
  };
}
