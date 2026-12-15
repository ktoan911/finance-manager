/**
 * D25b §4: "AI tự phân bổ và tự bù" — mọi quyết định do bộ tính tất định, không phải LLM.
 *
 * Ngoại lệ có chủ đích của D24 (ghi không cần xác nhận) CHỈ cho movement ngân sách, hạn mức cơ bản
 * và giữ/nhả quỹ; không bao giờ tạo giao dịch tiền thật. Mỗi việc ghi vào `advisor_actions` (nhật
 * ký "AI đã làm") kèm dữ liệu hoàn tác một chạm.
 *
 * Không `server-only` để test dùng được. Gọi trong transaction ghi do action mở.
 */
import { and, eq } from "drizzle-orm";
import { ADVISOR_DEFAULT_VARIANT, ADVISOR_VARIANT_LABELS } from "@/contracts/advisor";
import * as a from "@/db/advisor-schema";
import * as s from "@/db/schema";
import { bucketOf, decideRebalance } from "@/domain/advisor";
import { diffDays, formatRangeVi, maxDate, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney } from "@/domain/money";
import {
  assessmentOf,
  carryoverFromComputation,
  carryoverKey,
  loadAdvisorData,
  pastHalf,
  planHashOf,
  planOf,
  previewApply,
} from "./advisor";
import { applyPlanCore, recordAutoApplication, settlePendingGoals } from "./advisor-apply";
import {
  ADVISOR_KEY_PREFIX,
  autoApplyOn,
  insertAction,
  loadAdvisorSettings,
  markAutoApplied,
  markUndone,
  undoDataOf,
  writePeriodPlan,
} from "./advisor-store";
import { setAllocation } from "./allocations";
import { loadIncomeBasis } from "./budget-methods";
import {
  computePeriodBudget,
  createBudgetAdjustment,
  createBudgetTransfer,
  reverseMovement,
  reversedByOf,
} from "./budget";
import type { Executor } from "./executor";
import { readServerValue, SERVER_KEYS } from "./server-kv";
import { findPeriodContainingDate, getPeriod } from "./periods";
import { loadCore, resolvePeriod } from "./views";

// ---------------------------------------------------------------------------
// Tự phân bổ (§4)
// ---------------------------------------------------------------------------

/**
 * Tự áp dụng phương án mặc định (50/30/20, hoặc biến thể người dùng đã áp dụng thủ công cho kỳ)
 * cho kỳ chứa hôm nay, khi tự động bật và: người dùng vừa trả lời câu hỏi đầu kỳ (`force`), hoặc
 * đã qua 3 ngày từ đầu kỳ mà chưa trả lời (coi như không có khoản đặc biệt). Mỗi kỳ tự chạy một
 * lần (trừ `force`). Trả id việc đã ghi (null nếu không làm gì).
 */
export async function runAutoAllocate(
  ex: Executor,
  today: LocalDate,
  /** `targetStart`: kỳ của kế hoạch tháng vừa trả lời (kỳ hiện tại hoặc kỳ kế, chỉ khi `force`). */
  opts: { force?: boolean; targetStart?: LocalDate } = {},
): Promise<string | null> {
  const settings = await loadAdvisorSettings(ex);
  if (!settings.autoEnabled) return null;
  const core = await loadCore(ex, today);
  const current =
    opts.force && opts.targetStart
      ? resolvePeriod(core, opts.targetStart)
      : resolvePeriod(core, today);
  const data = await loadAdvisorData(ex, today, { targetStart: current.shape.start });
  const planRow = data.periodPlan.row;
  const status = planRow?.status ?? "unanswered";
  if (!opts.force) {
    if (planRow?.autoAppliedAt) return null;
    if (status === "unanswered" && today < autoApplyOn(current.shape.start)) return null;
    // #11: kỳ đã qua quá nửa mà chưa từng tự phân bổ (mở app muộn) ⇒ không đổi hạn mức kỳ gần
    // hết; kỳ kế tự phân bổ ở đầu kỳ. Người dùng trả lời câu hỏi (`force`) thì vẫn áp dụng.
    if (pastHalf(current, today)) return null;
  }
  if (status === "unanswered" && !opts.force) {
    // Quá 3 ngày chưa trả lời: coi như không có khoản đặc biệt.
    await writePeriodPlan(ex, current.shape.start, "auto_skipped", []);
  }
  if (data.target.row?.status === "closed") return null;
  const variant = data.lastApplication?.variant ?? ADVISOR_DEFAULT_VARIANT;
  const plan = planOf(data, assessmentOf(data), { variant });
  const now = Date.now();
  if (!plan.applicable) {
    await markAutoApplied(ex, current.shape.start, now);
    return null;
  }
  const preview = previewApply(data, plan);
  const nothing =
    data.target.row !== null &&
    preview.allocationsToChange === 0 &&
    preview.goals.every((g) => g.holdNow === 0 && g.pendingAfter === 0);
  if (nothing) {
    await markAutoApplied(ex, current.shape.start, now);
    return null;
  }
  const out = await applyPlanCore(ex, data, plan, `auto:${crypto.randomUUID()}`);
  await recordAutoApplication(ex, {
    periodId: out.periodId,
    variant,
    planHash: planHashOf(data.target.shape.start, data.currency, plan),
    result: {
      periodStart: out.periodStart,
      periodId: out.periodId,
      periodCreated: out.periodCreated,
      variant,
      allocationsChanged: out.allocationsChanged,
      goalHolds: out.goalHolds,
      goalReleases: out.goalReleases,
      goalPending: out.goalPending,
    },
  });
  await markAutoApplied(ex, current.shape.start, now);
  const money = (n: number) => formatMoney(n, data.currency);
  const held = out.goalHolds.reduce((acc, g) => acc + g.amount, 0);
  const pending = (out.goalPending ?? []).reduce((acc, g) => acc + g.amount, 0);
  const range = formatRangeVi(data.target.shape);
  const parts = [`đặt ${out.allocationsChanged} hạn mức`];
  if (held > 0) parts.push(`nạp ${money(held)} vào quỹ`);
  if (pending > 0) parts.push(`${money(pending)} chờ nạp khi có tiền`);
  const why =
    status === "unanswered"
      ? "Đã qua 3 ngày đầu kỳ chưa có trả lời về khoản đặc biệt, coi như không có."
      : "Bạn vừa cập nhật kế hoạch tháng.";
  const row = await insertAction(ex, {
    kind: "auto_allocate",
    periodId: out.periodId,
    title: `AI đã tự phân bổ kỳ ${range} (${ADVISOR_VARIANT_LABELS[variant]}): ${parts.join(", ")}`,
    reason: `${why} ${plan.notes[0] ?? ""}`.trim(),
    amount: held,
    data: out.undo,
    moneyEpoch: core.settings.moneyEpoch,
  });
  return row.id;
}

/**
 * Việc tự động chạy lười khi mở app (không cron): tự phân bổ nếu tới hạn, rồi "nạp khi có tiền"
 * cho kỳ hiện tại. Tắt tự động ⇒ không làm gì.
 */
export async function runAutomation(ex: Executor, today: LocalDate): Promise<string[]> {
  const settings = await loadAdvisorSettings(ex);
  if (!settings.autoEnabled) return [];
  const ids: string[] = [];
  const allocated = await runAutoAllocate(ex, today);
  if (allocated) ids.push(allocated);
  const period = await findPeriodContainingDate(ex, today);
  if (period) {
    const settled = await settlePendingGoals(ex, today, period.id);
    if (settled) ids.push(settled);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Tự bù khi chi lố (§4)
// ---------------------------------------------------------------------------

/**
 * Sau khi ghi/sửa khoản chi: xét các danh mục của khoản chi trong kỳ (đã lưu, đang mở) chứa
 * `date`. Bù bằng movement `transfer` lý do "AI tự bù"; không bao giờ lấy từ Chưa phân bổ (tiết
 * kiệm, gồm tiền thừa kỳ trước) hay quỹ. Trả id các việc đã ghi.
 */
export async function runAutoRebalance(
  ex: Executor,
  today: LocalDate,
  w: { date: LocalDate; categoryIds: readonly string[]; sourceRef: string | null },
): Promise<string[]> {
  const settings = await loadAdvisorSettings(ex);
  if (!settings.autoEnabled || w.categoryIds.length === 0) return [];
  // D41: chủ dự án muốn trong kỳ cứ để âm (xử lý khi Nhận lương); chỉ chạy khi bật rõ ràng.
  if ((await readServerValue<boolean>(ex, SERVER_KEYS.autoRebalance)) !== true) return [];
  const period = await findPeriodContainingDate(ex, w.date);
  if (!period || period.status === "closed") return [];
  const comp = await computePeriodBudget(ex, period);
  const cats = await ex.select().from(s.categories).where(eq(s.categories.kind, "expense"));
  const catById = new Map(cats.map((c) => [c.id, c]));
  const currency = (await ex.select().from(s.settings).get())?.currency ?? "JPY";
  const epoch = (await ex.select().from(s.settings).get())?.moneyEpoch ?? 0;
  const lines = comp.lines.flatMap((l) => {
    const c = l.categoryId ? catById.get(l.categoryId) : undefined;
    if (!c || c.archivedAt !== null) return [];
    return [
      {
        categoryId: c.id,
        name: c.name,
        bucket: bucketOf(c.spendingGroup),
        adjustedLimit: l.adjustedLimit,
        remaining: l.remaining,
      },
    ];
  });
  const start = period.start as LocalDate;
  const end = period.endExclusive as LocalDate;
  const decisions = decideRebalance({
    currency,
    lines,
    categoryIds: w.categoryIds,
    daysLeft: Math.max(0, diffDays(maxDate(today, start), end)),
    periodDays: diffDays(start, end),
  });
  const money = (n: number) => formatMoney(n, currency);
  const ids: string[] = [];
  for (const d of decisions) {
    if (d.transfers.length === 0) {
      const reason =
        d.outcome === "small"
          ? `Vượt nhỏ (dưới max(1 bước, 5 % hạn mức)) nên không bù.`
          : d.outcome === "end_of_period"
            ? `Còn ≤ 2 ngày tới cuối kỳ và vượt dưới 10 % nên không bù.`
            : `Không còn danh mục nào dư để bù (không lấy từ tiết kiệm hay quỹ).`;
      const row = await insertAction(ex, {
        kind: "rebalance_skipped",
        periodId: period.id,
        title: `${d.name} vượt ${money(d.over)}: AI không bù`,
        reason,
        amount: d.over,
        data: { movementIds: [], allocations: [], goalTargets: [] },
        sourceRef: w.sourceRef,
        moneyEpoch: epoch,
      });
      ids.push(row.id);
      continue;
    }
    const opKey = crypto.randomUUID();
    const movementIds: string[] = [];
    for (const [i, t] of d.transfers.entries()) {
      const res = await createBudgetTransfer(ex, {
        periodId: period.id,
        period,
        fromCategoryId: t.fromCategoryId,
        toCategoryId: d.categoryId,
        amount: t.amount,
        reason: "AI tự bù",
        idempotencyKey: `${ADVISOR_KEY_PREFIX}rebalance:${opKey}:${i}`,
      });
      movementIds.push(res.movement.id);
    }
    const covered = d.transfers.reduce((acc, t) => acc + t.amount, 0);
    const from = d.transfers.map((t) => `${money(t.amount)} từ ${t.fromName}`).join(", ");
    const row = await insertAction(ex, {
      kind: "auto_rebalance",
      periodId: period.id,
      title: `AI đã chuyển ${from} sang ${d.name} để bù vượt`,
      reason:
        d.uncovered > 0
          ? `${d.name} vượt ${money(d.over)}; đã bù ${money(covered)}, còn vượt ${money(d.uncovered)} (không lấy từ tiết kiệm hay quỹ).`
          : `${d.name} vượt ${money(d.over)}; bù từ danh mục còn dư nhiều nhất (cùng nhóm, rồi sở thích).`,
      amount: covered,
      data: { movementIds, allocations: [], goalTargets: [] },
      sourceRef: w.sourceRef,
      moneyEpoch: epoch,
    });
    ids.push(row.id);
  }
  return ids;
}

// ---------------------------------------------------------------------------
// Hoàn tác một chạm
// ---------------------------------------------------------------------------

/** Đảo movement của việc (D6 reversal) và khôi phục hạn mức/số muốn nạp cũ nếu chưa bị sửa tiếp. */
export async function undoAction(ex: Executor, id: string): Promise<a.AdvisorActionRow> {
  const row = await ex.select().from(a.advisorActions).where(eq(a.advisorActions.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy việc cần hoàn tác");
  if (row.kind === "rebalance_skipped")
    throw new DomainError("VALIDATION", "Việc này chỉ là thông báo, không có gì để hoàn tác");
  if (row.undoneAt !== null) throw new DomainError("CONFLICT", "Việc này đã được hoàn tác");
  const settings = await ex.select().from(s.settings).get();
  if ((settings?.moneyEpoch ?? 0) !== row.moneyEpoch)
    throw new DomainError(
      "CONFLICT",
      "Đơn vị tiền hoặc dữ liệu sổ đã đổi từ sau việc này nên không hoàn tác được.",
    );
  const now = Date.now();
  if (!(await markUndone(ex, id, now)))
    throw new DomainError("CONFLICT", "Việc này đã được hoàn tác");
  const data = undoDataOf(row);
  for (const mid of [...data.movementIds].reverse()) {
    if (await reversedByOf(ex, mid)) continue;
    await reverseMovement(ex, {
      movementId: mid,
      reason: "Hoàn tác việc AI đã làm",
      idempotencyKey: `${ADVISOR_KEY_PREFIX}undo:${id}:${mid}`,
    });
  }
  for (const al of data.allocations) {
    const cur = await ex
      .select()
      .from(s.budgetAllocations)
      .where(
        and(
          eq(s.budgetAllocations.periodId, al.periodId),
          eq(s.budgetAllocations.categoryId, al.categoryId),
        ),
      )
      .get();
    if (!cur || cur.amount !== al.after) continue; // đã bị sửa tiếp: giữ số người dùng
    const period = await getPeriod(ex, al.periodId);
    if (period.status === "closed") continue;
    if (al.before === null) {
      await ex.delete(s.budgetAllocations).where(eq(s.budgetAllocations.id, cur.id));
    } else {
      await setAllocation(ex, {
        periodId: al.periodId,
        categoryId: al.categoryId,
        amount: al.before,
      });
    }
  }
  for (const gt of data.goalTargets) {
    const cur = await ex
      .select()
      .from(a.advisorGoalTargets)
      .where(
        and(
          eq(a.advisorGoalTargets.periodId, gt.periodId),
          eq(a.advisorGoalTargets.goalId, gt.goalId),
        ),
      )
      .get();
    if (!cur || cur.targetAmount !== gt.after) continue;
    if (gt.before === null) {
      await ex.delete(a.advisorGoalTargets).where(eq(a.advisorGoalTargets.id, cur.id));
    } else {
      await ex
        .update(a.advisorGoalTargets)
        .set({ targetAmount: gt.before, updatedAt: now })
        .where(eq(a.advisorGoalTargets.id, cur.id));
    }
  }
  return (await ex.select().from(a.advisorActions).where(eq(a.advisorActions.id, id)).get())!;
}

// ---------------------------------------------------------------------------
// Chốt kỳ: tiền thừa kỳ này là tiết kiệm kỳ sau
// ---------------------------------------------------------------------------

/**
 * Sau `closePeriod` (cùng transaction): tự động bật ⇒ ghi phần "thu nhập thực nhận chưa phân bổ
 * − chi vượt" thành movement điều chỉnh vào Chưa phân bổ kỳ kế (= tiết kiệm). Idempotent theo khóa
 * `advisor:carryover:<kỳ>`. Hạn mức dư theo chính sách hiệu lực đã đi theo chuyển dư (D6).
 */
export async function recordCloseCarryover(
  ex: Executor,
  today: LocalDate,
  periodId: string,
  nextPeriodId: string,
): Promise<number> {
  const settings = await loadAdvisorSettings(ex);
  if (!settings.autoEnabled) return 0;
  const period = await getPeriod(ex, periodId);
  const next = await getPeriod(ex, nextPeriodId);
  if (next.status === "closed") return 0;
  const comp = await computePeriodBudget(ex, period);
  const income = await loadIncomeBasis(ex, {
    start: period.start as LocalDate,
    endExclusive: period.endExclusive as LocalDate,
  });
  const core = await loadCore(ex, today);
  const co = carryoverFromComputation(core, comp, income.amount, settings);
  if (co.fromIncome <= 0) return 0;
  const range = formatRangeVi({
    start: period.start as LocalDate,
    endExclusive: period.endExclusive as LocalDate,
  });
  await createBudgetAdjustment(ex, {
    periodId: next.id,
    period: next,
    categoryId: null,
    amount: co.fromIncome,
    reason: `Tiền thừa kỳ ${range}: thu nhập chưa phân bổ chuyển thành tiết kiệm`,
    idempotencyKey: carryoverKey(period.id),
  });
  return co.fromIncome;
}
