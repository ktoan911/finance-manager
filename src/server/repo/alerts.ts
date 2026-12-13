/**
 * Cảnh báo theo ngưỡng do người dùng đặt (D6: số liệu luôn từ `computeBudgetPeriod`).
 *
 * Quy ước mức:
 * - `percent`: tỷ lệ = đã chi / hạn mức sau điều chỉnh. `reached` khi tỷ lệ ≥ ngưỡng; `exceeded` khi
 *   đã chi vượt cả hạn mức (chi > hạn mức) trong lúc đã đạt ngưỡng. Hạn mức ≤ 0 → không đủ cơ sở
 *   (`unsupportedReason: "limit_not_positive"`, mức `below`).
 * - `amount`: `reached` khi đã chi đúng bằng ngưỡng, `exceeded` khi vượt ngưỡng.
 * - `cashflow` (ngưỡng tiền): số dư thanh khoản thấp nhất dự kiến (D7) < ngưỡng → `exceeded`, = ngưỡng →
 *   `reached`. `spent` = số tiền thấp hơn ngưỡng.
 * - Chưa đạt → `below`.
 *
 * Tính cảnh báo là THUẦN (chỉ đọc): render trang không ghi gì. `alert_events` chỉ được ghi bởi action
 * `dismissAlert`/`restoreAlert` (UNIQUE ngưỡng × kỳ + on conflict ⇒ idempotent theo khóa tự nhiên).
 * Cảnh báo đã ẩn hiện lại khi mức thay đổi so với lúc ẩn.
 */
import { and, asc, eq } from "drizzle-orm";
import type { AlertThresholdInput, AlertThresholdVM, AlertVM } from "@/contracts/wave3/rules";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import type { LocalDate } from "@/domain/dates";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import { yen } from "@/domain/money";
import type { Executor } from "./executor";
import { isUniqueViolation } from "./executor";
import { ensurePeriodContaining } from "./periods";
import {
  budgetPeriodRefVM,
  cashflowCore,
  categoryRef,
  computeBudget,
  loadDataSet,
  loadCore,
  budgetSpan,
  cashflowSpan,
  coverRanges,
  resolvePeriod,
  type DataSet,
} from "./views";

export type ThresholdRow = w3.AlertThresholdRow;

export function thresholdVM(
  row: ThresholdRow,
  categories: ReadonlyMap<string, s.CategoryRow>,
): AlertThresholdVM {
  const cat = row.categoryId ? categories.get(row.categoryId) : undefined;
  return {
    id: row.id,
    scope: row.scope,
    category: cat ? categoryRef(cat) : null,
    thresholdType: row.thresholdType,
    value: row.value,
    enabled: row.enabled,
  };
}

export async function listThresholdRows(ex: Executor): Promise<ThresholdRow[]> {
  return ex.select().from(w3.alertThresholds).orderBy(asc(w3.alertThresholds.createdAt));
}

async function categoryMap(ex: Executor) {
  return new Map((await ex.select().from(s.categories)).map((c) => [c.id, c]));
}

async function validate(
  ex: Executor,
  input: Pick<AlertThresholdInput, "scope" | "categoryId"> & { thresholdType?: string },
  keepCategoryId?: string | null,
) {
  const errors = new FieldErrorCollector();
  if (input.scope === "cashflow" && "thresholdType" in input && input.thresholdType !== "amount") {
    errors.add("thresholdType", "Cảnh báo số dư thấp nhất chỉ dùng ngưỡng theo số tiền");
  }
  if (input.scope === "category" && input.categoryId) {
    const cat = await ex
      .select()
      .from(s.categories)
      .where(eq(s.categories.id, input.categoryId))
      .get();
    if (!cat) errors.add("categoryId", "Danh mục không tồn tại");
    else if (cat.kind !== "expense") errors.add("categoryId", "Chọn danh mục chi");
    else if (cat.archivedAt !== null && cat.id !== keepCategoryId)
      errors.addArchived("categoryId", "Danh mục đã lưu trữ");
  }
  errors.throwIfAny("Cảnh báo chưa hợp lệ");
}

export async function createThreshold(
  ex: Executor,
  input: AlertThresholdInput & { enabled?: boolean },
): Promise<AlertThresholdVM> {
  await validate(ex, input);
  try {
    const [row] = await ex
      .insert(w3.alertThresholds)
      .values({
        scope: input.scope,
        categoryId: input.scope === "category" ? (input.categoryId ?? null) : null,
        thresholdType: input.thresholdType,
        value: Number(input.value),
        enabled: input.enabled ?? true,
      })
      .returning();
    return thresholdVM(row!, await categoryMap(ex));
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new DomainError("CONFLICT", "Đã có cảnh báo cùng phạm vi và ngưỡng này");
    }
    throw error;
  }
}

export async function updateThreshold(
  ex: Executor,
  input: { id: string; value?: number | undefined; enabled?: boolean | undefined },
): Promise<AlertThresholdVM> {
  const current = await ex
    .select()
    .from(w3.alertThresholds)
    .where(eq(w3.alertThresholds.id, input.id))
    .get();
  if (!current) throw new DomainError("NOT_FOUND", "Không tìm thấy cảnh báo");
  const value = input.value ?? current.value;
  if (current.thresholdType === "percent" && !(value >= 1 && value <= 1000)) {
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      value: ["Tỷ lệ từ 1% đến 1000%"],
    });
  }
  try {
    const [row] = await ex
      .update(w3.alertThresholds)
      .set({ value, enabled: input.enabled ?? current.enabled })
      .where(eq(w3.alertThresholds.id, input.id))
      .returning();
    return thresholdVM(row!, await categoryMap(ex));
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new DomainError("CONFLICT", "Đã có cảnh báo cùng phạm vi và ngưỡng này");
    }
    throw error;
  }
}

export async function deleteThreshold(ex: Executor, id: string): Promise<void> {
  const row = await ex.select().from(w3.alertThresholds).where(eq(w3.alertThresholds.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy cảnh báo");
  await ex.delete(w3.alertThresholds).where(eq(w3.alertThresholds.id, id));
}

// ---------------------------------------------------------------------------
// Đánh giá
// ---------------------------------------------------------------------------

export type Level = AlertVM["level"];

export interface Evaluation {
  level: Level;
  usedPct: number | null;
  unsupportedReason: AlertVM["unsupportedReason"];
}

/** Hàm thuần: mức cảnh báo từ số đã chi và hạn mức. */
export function evaluateThreshold(
  type: "percent" | "amount",
  value: number,
  spent: number,
  adjustedLimit: number | null,
): Evaluation {
  if (type === "amount") {
    return {
      level: spent > value ? "exceeded" : spent === value ? "reached" : "below",
      usedPct:
        adjustedLimit && adjustedLimit > 0 ? Math.round((spent / adjustedLimit) * 1000) / 10 : null,
      unsupportedReason: null,
    };
  }
  if (adjustedLimit === null || adjustedLimit <= 0) {
    return { level: "below", usedPct: null, unsupportedReason: "limit_not_positive" };
  }
  const usedPct = Math.round((spent / adjustedLimit) * 1000) / 10;
  // So sánh bằng số nguyên: spent × 100 ≥ hạn mức × ngưỡng (tránh sai số số thực).
  const reached = spent * 100 >= adjustedLimit * value;
  return {
    level: reached ? (spent > adjustedLimit ? "exceeded" : "reached") : "below",
    usedPct,
    unsupportedReason: null,
  };
}

export interface AlertsSnapshot {
  alerts: AlertVM[];
  thresholds: AlertThresholdVM[];
}

/** Ngưỡng dòng tiền: số dư thấp nhất dự kiến so với ngưỡng (hàm thuần). */
export function evaluateCashflowThreshold(
  value: number,
  lowestBalance: number,
): Evaluation & { shortBy: number } {
  const level: Level =
    lowestBalance < value ? "exceeded" : lowestBalance === value ? "reached" : "below";
  return {
    level,
    usedPct: null,
    unsupportedReason: null,
    shortBy: Math.max(0, value - lowestBalance),
  };
}

export const alertKeyOf = (thresholdId: string, periodStart: string) =>
  `${thresholdId}:${periodStart}`;

export function parseAlertKey(key: string): { thresholdId: string; periodStart: LocalDate } {
  const i = key.lastIndexOf(":");
  return { thresholdId: key.slice(0, i), periodStart: key.slice(i + 1) as LocalDate };
}

/**
 * Cảnh báo hiện hành của kỳ ngân sách đang chạy. CHỈ ĐỌC: dùng được trong query/render. Kỳ chưa được tạo
 * vẫn tính (theo hạn mức mặc định) và trả `period.status = "not_created"`.
 */
export async function computeAlerts(
  ex: Executor,
  today: LocalDate,
  preloaded?: DataSet,
): Promise<AlertsSnapshot> {
  // BE-3: kỳ ngân sách hiện tại + từ hôm nay tới hết tầm dự báo.
  const ds =
    preloaded ??
    (await loadDataSet(ex, today, (c) =>
      coverRanges([budgetSpan(c, today)], cashflowSpan(c, today)),
    ));
  const cats = new Map(ds.categories.map((c) => [c.id, c]));
  const thresholds = await listThresholdRows(ex);
  const period = resolvePeriod(ds, today);
  const comp = computeBudget(ds, period);
  const lineByCat = new Map(comp.lines.map((l) => [l.categoryId, l]));
  const periodVM = budgetPeriodRefVM(ds, period, today);
  const periodId = period.row?.id ?? null;
  const events = periodId
    ? await ex.select().from(w3.alertEvents).where(eq(w3.alertEvents.periodId, periodId))
    : [];
  const eventByThreshold = new Map(events.map((e) => [e.thresholdId, e]));
  const needCashflow = thresholds.some((t) => t.scope === "cashflow" && t.enabled);
  const lowest = needCashflow ? cashflowCore(ds, today).forecast.lowest : null;

  const alerts: AlertVM[] = thresholds.map((t) => {
    let spent = 0;
    let limit: number | null = null;
    let ev: Evaluation = { level: "below", usedPct: null, unsupportedReason: null };
    if (t.scope === "cashflow") {
      if (t.enabled && lowest) {
        const c = evaluateCashflowThreshold(t.value, lowest.balance);
        ev = c;
        spent = c.shortBy;
      }
    } else {
      const values = t.scope === "total" ? comp.totals : lineByCat.get(t.categoryId);
      spent = values?.spent ?? 0;
      limit = values ? values.adjustedLimit : null;
      if (t.enabled) ev = evaluateThreshold(t.thresholdType, t.value, spent, limit);
    }
    const event = eventByThreshold.get(t.id);
    const dismissed =
      ev.level !== "below" && event?.dismissedAt != null && event.level === ev.level;
    return {
      alertKey: alertKeyOf(t.id, period.shape.start),
      threshold: thresholdVM(t, cats),
      period: periodVM,
      level: ev.level,
      spent: yen(spent),
      adjustedLimit: limit === null ? null : yen(limit),
      usedPct: ev.usedPct,
      firstReachedAt: ev.level === "below" ? null : (event?.firstReachedAt ?? null),
      unsupportedReason: ev.unsupportedReason,
      dismissed,
      dismissedAt: dismissed ? (event?.dismissedAt ?? null) : null,
      ...(t.scope === "cashflow" ? { lowestProjected: t.enabled && lowest ? lowest : null } : {}),
    };
  });
  return { alerts, thresholds: thresholds.map((t) => thresholdVM(t, cats)) };
}

async function findAlert(ex: Executor, today: LocalDate, key: string): Promise<AlertVM> {
  const { thresholdId, periodStart } = parseAlertKey(key);
  const snapshot = await computeAlerts(ex, today);
  const alert = snapshot.alerts.find((a) => a.threshold.id === thresholdId);
  if (!alert) throw new DomainError("NOT_FOUND", "Không tìm thấy cảnh báo");
  if (alert.alertKey !== alertKeyOf(thresholdId, periodStart)) {
    throw new DomainError("CONFLICT", "Cảnh báo này thuộc kỳ khác. Hãy tải lại.");
  }
  return alert;
}

/** Ẩn cảnh báo đang đạt/vượt ở mức hiện tại. Gọi trong transaction ghi. Gửi lại → `replayed`. */
export async function dismissAlertWrite(
  ex: Executor,
  key: string,
  today: LocalDate,
  now: number,
): Promise<{ alert: AlertVM; replayed: boolean }> {
  const before = await findAlert(ex, today, key);
  if (before.level === "below") {
    throw new DomainError("CONFLICT", "Cảnh báo chưa đạt ngưỡng nên không cần ẩn.");
  }
  if (before.dismissed) return { alert: before, replayed: true };
  const { period } = await ensurePeriodContaining(ex, today);
  await ex
    .insert(w3.alertEvents)
    .values({
      thresholdId: before.threshold.id,
      periodId: period.id,
      level: before.level,
      spentAtTrigger: before.spent,
      limitAtTrigger: before.adjustedLimit,
      firstReachedAt: now,
      dismissedAt: now,
    })
    .onConflictDoUpdate({
      target: [w3.alertEvents.thresholdId, w3.alertEvents.periodId],
      set: {
        level: before.level,
        spentAtTrigger: before.spent,
        limitAtTrigger: before.adjustedLimit,
        dismissedAt: now,
        updatedAt: now,
      },
    });
  return { alert: await findAlert(ex, today, key), replayed: false };
}

/** Hiện lại cảnh báo đã ẩn. Chưa ẩn → `replayed` (không làm gì). */
export async function restoreAlertWrite(
  ex: Executor,
  key: string,
  today: LocalDate,
  now: number,
): Promise<{ alert: AlertVM; replayed: boolean }> {
  const before = await findAlert(ex, today, key);
  if (!before.dismissed) return { alert: before, replayed: true };
  const period = resolvePeriod(await loadCore(ex, today), today).row;
  if (period) {
    await ex
      .update(w3.alertEvents)
      .set({ dismissedAt: null, updatedAt: now })
      .where(
        and(
          eq(w3.alertEvents.thresholdId, before.threshold.id),
          eq(w3.alertEvents.periodId, period.id),
        ),
      );
  }
  return { alert: await findAlert(ex, today, key), replayed: false };
}
