/**
 * D29 – Chuyển giữa các "hũ": đọc danh sách hũ + số khả dụng, ghi một lần chuyển (ghép từ movement
 * có sẵn: `transfer`, `goal_hold`, `goal_release`) và hoàn tác (đảo từng chân bằng `reversal`).
 * Chỉ gọi lại hàm repo có sẵn (`budgetRepo.createBudgetTransfer`, `goalsRepo.insertGoalMovement`,
 * `budgetRepo.reverseMovement`); không đổi `budget.ts`/`goals.ts`. Hàm ghi chạy trong transaction
 * của người gọi.
 */
import { inArray } from "drizzle-orm";
import {
  UNASSIGNED_JAR_LABEL,
  type JarListVM,
  type JarRef,
  type JarSideVM,
  type JarTransferResult,
  type JarVM,
} from "@/contracts/jars";
import * as s from "@/db/schema";
import type { BudgetMovement } from "@/domain/budget";
import {
  assertJarHasEnough,
  jarKey,
  jarLegKey,
  jarReason,
  jarUndoKey,
  MAX_JAR_LEGS,
  movementDestinationJar,
  movementSourceJar,
  planJarLegs,
  sameJar,
} from "@/domain/budget/jars";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { formatMoney, yen, type Yen } from "@/domain/money";
import { computeUnassigned } from "@/domain/planning";
import * as budgetRepo from "./budget";
import { loadTemplateContext, type TemplateContext } from "./budget-methods";
import type { Executor } from "./executor";
import * as goalsRepo from "./goals";
import { toBudgetMovement } from "./mappers";
import * as periodsRepo from "./periods";
import * as settingsRepo from "./settings";
import { computeBudget } from "./views";

type PeriodRow = typeof s.budgetPeriods.$inferSelect;

// ---------------------------------------------------------------------------
// Đọc
// ---------------------------------------------------------------------------

/** Ảnh chụp số khả dụng của mọi hũ trong kỳ chứa `anchor` (kỳ chưa tạo: xem trước D6a). */
interface JarState {
  ctx: TemplateContext;
  labels: Map<string, string>;
  available: Map<string, Yen>;
  jars: JarVM[];
}

async function loadJarState(ex: Executor, anchor: LocalDate): Promise<JarState> {
  const ctx = await loadTemplateContext(ex, anchor);
  const { ds, period, state } = ctx;
  const computation = computeBudget(ds, period);
  const jars: JarVM[] = [];
  const unassigned = computeUnassigned(state).amount;
  jars.push({
    ref: { kind: "unassigned" },
    key: "unassigned",
    kind: "unassigned",
    label: UNASSIGNED_JAR_LABEL,
    available: yen(unassigned),
  });
  for (const line of computation.lines) {
    if (line.categoryId === null) continue;
    const cat = ds.categoryById.get(line.categoryId);
    if (!cat || cat.archivedAt !== null || cat.kind !== "expense") continue;
    const ref: JarRef = { kind: "category", categoryId: cat.id };
    jars.push({
      ref,
      key: jarKey(ref),
      kind: "category",
      label: cat.name,
      available: line.remaining,
    });
  }
  const heldById = new Map(state.goals.map((g) => [g.goalId, g.totalHeld]));
  const goals = ds.goals
    .filter((g) => g.archivedAt === null)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "vi"));
  for (const g of goals) {
    const ref: JarRef = { kind: "goal", goalId: g.id };
    jars.push({
      ref,
      key: jarKey(ref),
      kind: "goal",
      label: g.name,
      available: heldById.get(g.id) ?? yen(0),
      targetAmount: g.targetAmount === null ? null : yen(g.targetAmount),
    });
  }
  return {
    ctx,
    jars,
    labels: new Map(jars.map((j) => [j.key, j.label])),
    available: new Map(jars.map((j) => [j.key, j.available])),
  };
}

export async function getJarList(ex: Executor, anchor: LocalDate): Promise<JarListVM> {
  const st = await loadJarState(ex, anchor);
  const row = st.ctx.period.row;
  return {
    periodStart: st.ctx.range.start,
    endExclusive: st.ctx.range.endExclusive,
    periodStatus: row ? (row.status === "closed" ? "closed" : "open") : "not_created",
    jars: st.jars,
  };
}

/** Nhãn của hũ, kể cả danh mục/quỹ đã lưu trữ (dựng lại lịch sử). */
function labelOf(st: JarState, ref: JarRef): string {
  const known = st.labels.get(jarKey(ref));
  if (known) return known;
  if (ref.kind === "category")
    return st.ctx.ds.categoryById.get(ref.categoryId)?.name ?? "Danh mục";
  if (ref.kind === "goal") return st.ctx.ds.goalById.get(ref.goalId)?.name ?? "Quỹ mục tiêu";
  return UNASSIGNED_JAR_LABEL;
}

const availableOf = (st: JarState, ref: JarRef): Yen => st.available.get(jarKey(ref)) ?? yen(0);

async function moneyFormatter(ex: Executor) {
  const { currency } = (await settingsRepo.readSettings(ex)) ?? settingsRepo.DEFAULT_SETTINGS;
  return (n: number) => formatMoney(n, currency);
}

/** Hũ phải tồn tại, đang dùng (danh mục chi chưa lưu trữ; quỹ chưa lưu trữ). */
function assertJarUsable(st: JarState, ref: JarRef, field: "from" | "to") {
  if (ref.kind === "unassigned") return;
  if (ref.kind === "category") {
    const cat = st.ctx.ds.categoryById.get(ref.categoryId);
    if (!cat)
      throw new DomainError("NOT_FOUND", "Không tìm thấy danh mục", {
        [field]: ["Danh mục không tồn tại"],
      });
    if (cat.kind !== "expense")
      throw new DomainError("VALIDATION", "Chỉ danh mục chi mới có hũ ngân sách", {
        [field]: ["Chỉ danh mục chi mới có hũ ngân sách"],
      });
    if (cat.archivedAt !== null)
      throw new DomainError("ARCHIVED", "Danh mục đã lưu trữ", {
        [field]: ["Danh mục đã lưu trữ"],
      });
    return;
  }
  const goal = st.ctx.ds.goalById.get(ref.goalId);
  if (!goal)
    throw new DomainError("NOT_FOUND", "Không tìm thấy quỹ mục tiêu", {
      [field]: ["Quỹ không tồn tại"],
    });
  if (goal.archivedAt !== null)
    throw new DomainError("ARCHIVED", "Quỹ đã lưu trữ", { [field]: ["Quỹ đã lưu trữ"] });
}

function assertPeriodOpen(period: PeriodRow) {
  if (period.status === "closed")
    throw new DomainError(
      "PERIOD_CLOSED",
      "Kỳ này đã chốt nên không chuyển giữa các hũ được. Chọn kỳ đang mở hoặc dùng điều chỉnh hạn mức.",
    );
}

/** Các chân đã ghi của một lần chuyển (theo thứ tự). */
async function loadLegs(ex: Executor, transferId: string): Promise<BudgetMovement[]> {
  const keys = Array.from({ length: MAX_JAR_LEGS }, (_, i) => jarLegKey(transferId, i));
  const rows = await ex
    .select()
    .from(s.budgetMovements)
    .where(inArray(s.budgetMovements.idempotencyKey, keys));
  return keys
    .map((k) => rows.find((r) => r.idempotencyKey === k))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => toBudgetMovement(r, null));
}

function sideVM(
  st: JarState,
  ref: JarRef,
  before: Yen,
  after: Yen,
  label = labelOf(st, ref),
): JarSideVM {
  return { ref, label, before, after };
}

// ---------------------------------------------------------------------------
// Ghi
// ---------------------------------------------------------------------------

export interface JarTransferWrite {
  transferId: string;
  /** Ngày neo của kỳ đích (mặc định hôm nay do action truyền). */
  anchor: LocalDate;
  from: JarRef;
  to: JarRef;
  amount: number;
  note: string;
}

/**
 * Ghi một lần chuyển hũ. Gửi lại cùng `transferId` → bản gốc (`replayed: true`, không kiểm số dư
 * lần nữa vì số đã đổi chính do lần ghi đó). Cùng khóa nhưng khác thao tác → CONFLICT.
 */
export async function transferBetweenJars(
  ex: Executor,
  w: JarTransferWrite,
): Promise<{ result: JarTransferResult; replayed: boolean }> {
  const legsPlan = planJarLegs(w.from, w.to);
  const existing = await loadLegs(ex, w.transferId);
  let period: PeriodRow;
  if (existing.length > 0) {
    const first = existing[0]!;
    const pid = first.fromPeriodId ?? first.toPeriodId;
    const row = pid ? await periodsRepo.getPeriod(ex, pid) : null;
    if (!row) throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
    period = row;
  } else {
    period = (await periodsRepo.ensurePeriodContaining(ex, w.anchor)).period;
  }

  const st = await loadJarState(ex, period.start as LocalDate);
  const fromLabel = labelOf(st, w.from);
  const toLabel = labelOf(st, w.to);
  const reason = jarReason(fromLabel, toLabel, w.note);
  const replay = existing.length > 0;
  if (!replay) {
    assertPeriodOpen(period);
    assertJarUsable(st, w.from, "from");
    assertJarUsable(st, w.to, "to");
    assertJarHasEnough(availableOf(st, w.from), w.amount, fromLabel, await moneyFormatter(ex));
  }

  const fromBefore = availableOf(st, w.from);
  const toBefore = availableOf(st, w.to);
  const movementIds: string[] = [];
  let replayed = replay;
  for (const [i, leg] of legsPlan.entries()) {
    const idempotencyKey = jarLegKey(w.transferId, i);
    if (leg.kind === "transfer") {
      const res = await budgetRepo.createBudgetTransfer(ex, {
        periodId: period.id,
        period,
        fromCategoryId: leg.fromCategoryId,
        toCategoryId: leg.toCategoryId,
        amount: w.amount,
        reason,
        idempotencyKey,
      });
      movementIds.push(res.movement.id);
      replayed &&= res.replayed;
    } else {
      const res = await goalsRepo.insertGoalMovement(ex, {
        kind: leg.kind,
        goalId: leg.goalId,
        periodId: period.id,
        fromCategoryId: leg.kind === "goal_hold" ? leg.fromCategoryId : null,
        amount: w.amount,
        reason,
        idempotencyKey,
      });
      movementIds.push(res.movementId);
      replayed &&= res.replayed;
    }
  }
  if (replay && !replayed)
    throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");

  const after = replayed ? st : await loadJarState(ex, period.start as LocalDate);
  return {
    result: {
      transferId: w.transferId,
      periodStart: period.start as LocalDate,
      amount: yen(w.amount),
      label: jarReason(fromLabel, toLabel),
      from: sideVM(
        st,
        w.from,
        replayed ? availableOf(after, w.from) : fromBefore,
        availableOf(after, w.from),
        fromLabel,
      ),
      to: sideVM(
        st,
        w.to,
        replayed ? availableOf(after, w.to) : toBefore,
        availableOf(after, w.to),
        toLabel,
      ),
      movementIds,
      undone: false,
    },
    replayed,
  };
}

/**
 * Hoàn tác một lần chuyển: đảo các chân theo thứ tự ngược (mỗi chân một lần, khóa
 * `jar:<id>:undo:<n>`). Hũ đích phải còn đủ số đã nhận (không làm âm). Mọi chân đã đảo → replayed.
 */
export async function undoJarTransfer(
  ex: Executor,
  input: { transferId: string; note: string },
): Promise<{ result: JarTransferResult; replayed: boolean }> {
  const legs = await loadLegs(ex, input.transferId);
  if (legs.length === 0) throw new DomainError("NOT_FOUND", "Không tìm thấy lần chuyển hũ này");
  const first = legs[0]!;
  const last = legs[legs.length - 1]!;
  const from = movementSourceJar(first);
  const to = movementDestinationJar(last);
  if (sameJar(from, to)) throw new DomainError("CONFLICT", "Lần chuyển hũ không hợp lệ");
  const amount = first.amount;
  const pid = first.fromPeriodId ?? first.toPeriodId;
  const period = pid ? await periodsRepo.getPeriod(ex, pid) : null;
  if (!period) throw new DomainError("NOT_FOUND", "Không tìm thấy kỳ của lần chuyển");

  const reversedBy = await Promise.all(legs.map((m) => budgetRepo.reversedByOf(ex, m.id)));
  const pending = legs.map((m, i) => ({ m, i })).filter(({ i }) => reversedBy[i] === null);
  const st = await loadJarState(ex, period.start as LocalDate);
  const fromLabel = labelOf(st, from);
  const toLabel = labelOf(st, to);
  const label = jarReason(fromLabel, toLabel);

  if (pending.length > 0) {
    assertPeriodOpen(period);
    // Hũ đang giữ số tiền = đích của chân cuối chưa đảo (chân sau đã bị đảo riêng thì là Chưa phân bổ).
    const holder = movementDestinationJar(pending.at(-1)!.m);
    assertJarHasEnough(
      availableOf(st, holder),
      amount,
      labelOf(st, holder),
      await moneyFormatter(ex),
    );
  }

  const movementIds: string[] = [];
  const reason = `Hoàn tác ${label.charAt(0).toLowerCase()}${label.slice(1)}${input.note.trim() ? ` · ${input.note.trim()}` : ""}`;
  for (const { m, i } of [...pending].reverse()) {
    const res = await budgetRepo.reverseMovement(ex, {
      movementId: m.id,
      reason,
      idempotencyKey: jarUndoKey(input.transferId, i),
    });
    movementIds.push(res.movement.id);
  }
  const replayed = pending.length === 0;
  const after = replayed ? st : await loadJarState(ex, period.start as LocalDate);
  return {
    result: {
      transferId: input.transferId,
      periodStart: period.start as LocalDate,
      amount,
      label,
      from: sideVM(st, from, availableOf(st, from), availableOf(after, from), fromLabel),
      to: sideVM(st, to, availableOf(st, to), availableOf(after, to), toLabel),
      movementIds: replayed
        ? (reversedBy.filter((x): x is string => x !== null) as string[])
        : movementIds,
      undone: true,
    },
    replayed,
  };
}
