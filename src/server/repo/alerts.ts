/**
 * Cảnh báo theo ngưỡng do người dùng đặt (D6: số liệu luôn từ `computeBudgetPeriod`).
 *
 * Quy ước mức:
 * - `percent`: tỷ lệ = đã chi / hạn mức sau điều chỉnh. `reached` khi tỷ lệ ≥ ngưỡng; `exceeded` khi
 *   đã chi vượt cả hạn mức (chi > hạn mức) trong lúc đã đạt ngưỡng. Hạn mức ≤ 0 → không đủ cơ sở
 *   (`unsupportedReason: "limit_not_positive"`, mức `below`).
 * - `amount`: `reached` khi đã chi đúng bằng ngưỡng, `exceeded` khi vượt ngưỡng.
 * - Chưa đạt → `below`. Mỗi (ngưỡng, kỳ) có tối đa một `alert_events`: UNIQUE + on conflict, nên gọi lặp
 *   hay song song không sinh trùng. Đưa về `below` thì xóa sự kiện để lần đạt sau có mốc mới.
 */
import { asc, eq } from "drizzle-orm";
import type { AlertThresholdInput, AlertThresholdVM, AlertVM } from "@/contracts/wave3/rules";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import type { LocalDate } from "@/domain/dates";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import { yen } from "@/domain/money";
import type { Executor } from "./executor";
import { isUniqueViolation } from "./executor";
import {
  budgetPeriodRefVM,
  categoryRef,
  computeBudget,
  loadDataSet,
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
  input: Pick<AlertThresholdInput, "scope" | "categoryId">,
  keepCategoryId?: string | null,
) {
  const errors = new FieldErrorCollector();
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

/**
 * Tính cảnh báo cho kỳ hiện tại và đồng bộ `alert_events` (cần transaction ghi). Kỳ chưa được tạo thì
 * vẫn tính theo hạn mức mặc định nhưng không ghi sự kiện (không có `period_id`).
 */
export async function refreshAlerts(
  ex: Executor,
  today: LocalDate,
  now: number,
  preloaded?: DataSet,
): Promise<AlertsSnapshot> {
  const ds = preloaded ?? (await loadDataSet(ex));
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

  const alerts: AlertVM[] = [];
  for (const t of thresholds) {
    const values = t.scope === "total" ? comp.totals : lineByCat.get(t.categoryId);
    const spent = values?.spent ?? 0;
    const limit = values ? values.adjustedLimit : null;
    const ev = t.enabled
      ? evaluateThreshold(t.thresholdType, t.value, spent, limit)
      : ({ level: "below", usedPct: null, unsupportedReason: null } as Evaluation);
    const existing = eventByThreshold.get(t.id);

    if (periodId && ev.level !== "below") {
      await ex
        .insert(w3.alertEvents)
        .values({
          thresholdId: t.id,
          periodId,
          level: ev.level,
          spentAtTrigger: spent,
          limitAtTrigger: limit,
          firstReachedAt: now,
        })
        .onConflictDoUpdate({
          target: [w3.alertEvents.thresholdId, w3.alertEvents.periodId],
          set: { level: ev.level, spentAtTrigger: spent, limitAtTrigger: limit, updatedAt: now },
        });
    } else if (periodId && existing && ev.level === "below") {
      await ex.delete(w3.alertEvents).where(eq(w3.alertEvents.id, existing.id));
    }
    alerts.push({
      threshold: thresholdVM(t, cats),
      period: periodVM,
      level: ev.level,
      spent: yen(spent),
      adjustedLimit: limit === null ? null : yen(limit),
      usedPct: ev.usedPct,
      firstReachedAt:
        ev.level === "below" ? null : (existing?.firstReachedAt ?? (periodId ? now : null)),
      unsupportedReason: ev.unsupportedReason,
    });
  }
  return { alerts, thresholds: thresholds.map((t) => thresholdVM(t, cats)) };
}
