/**
 * Lịch định kỳ (hóa đơn, lương thực nhận): nạp luật thành `RecurrenceRule` của domain/planning và
 * đồng bộ các lần đến hạn vào `planned_items` qua `recurring_occurrences`
 * (UNIQUE(rule, ngày gốc) + UNIQUE(occurrence_key) ⇒ sinh lại/chạy song song chỉ có một khoản).
 *
 * Quy tắc đồng bộ (`syncRuleOccurrences`):
 * - Chỉ SINH khoản mới cho lần có ngày gốc ≥ hôm nay (không tạo khoản quá hạn cho quá khứ).
 * - Lần không còn hiệu lực (bỏ qua, tạm dừng, ngoài lịch sau khi tách chuỗi) ⇒ khoản `planned` bị
 *   hủy. Khoản đã khớp không bao giờ bị đụng tới.
 * - Khoản đã có chỉ được ghi đè theo lịch khi thao tác hiện tại nhắm vào đúng lần đó
 *   (`forceKeys`), để không xóa chỉnh sửa tay của người dùng.
 */
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, maxDate, nextPaydayAfter, type DateRange, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Yen } from "@/domain/money";
import {
  PlanningInputError,
  expandRecurrence,
  occurrenceKey,
  type Occurrence,
  type RecurrenceException,
  type RecurrenceFrequency,
  type RecurrenceRule,
} from "@/domain/planning";
import type { RecurrenceFrequencyData } from "@/contracts/wave2";
import type { Executor } from "./executor";

/** Dữ liệu chép vào từng lần (payload của `RecurrenceRule`). */
export interface OccurrencePayload {
  amount: Yen;
  accountId: string;
  categoryId: string | null;
  note: string | null;
  confirmed: boolean;
}

export interface LoadedRule {
  row: p.RecurringRuleRow;
  pauses: p.RecurringRulePauseRow[];
  exceptions: p.RecurrenceExceptionRow[];
  rule: RecurrenceRule<OccurrencePayload>;
}

/** Số ngày quá khứ vẫn được đồng bộ (cập nhật/hủy, không sinh mới) để xử lý lần quá hạn. */
const PAST_SYNC_DAYS = 62;
/** Sinh trước tối thiểu bao nhiêu ngày (ngoài tầm dự báo). */
const MIN_GENERATION_DAYS = 120;

/** Tầm sinh kế hoạch: tối thiểu 120 ngày, và luôn phủ hết tầm dự báo D7a (+31 ngày đệm). */
export function generationHorizon(
  today: LocalDate,
  settings: { payDay: number; forecastExtraDays: number },
): LocalDate {
  const forecastEnd = addDays(nextPaydayAfter(today, settings.payDay), settings.forecastExtraDays);
  return maxDate(addDays(today, MIN_GENERATION_DAYS), addDays(forecastEnd, 31));
}

export async function loadPayDaySettings(ex: Executor) {
  const row = await ex.select().from(s.settings).get();
  return {
    payDay: row?.payDay ?? 25,
    forecastExtraDays: row?.forecastExtraDays ?? 14,
    paydayEarly: row?.paydayEarly ?? true,
  };
}

/**
 * Tần suất lưu DB → domain. `payday` = hằng tháng vào ngày lương hiện hành; `paydayEarly` (#33)
 * thì ngày tiền về lùi về ngày làm việc trước khi ngày lương là ngày nghỉ ngân hàng Nhật.
 */
export function toDomainFrequency(
  row: p.RecurringRuleRow,
  payDay: number,
  paydayEarly = false,
): RecurrenceFrequency {
  switch (row.frequency) {
    case "monthly":
      return { kind: "monthly", dayOfMonth: row.dayOfMonth!, intervalMonths: row.interval };
    case "weekly":
      return { kind: "weekly", weekday: row.weekday!, intervalWeeks: row.interval };
    case "yearly":
      return { kind: "yearly", month: row.monthOfYear!, dayOfMonth: row.dayOfMonth! };
    case "payday":
      return {
        kind: "monthly",
        dayOfMonth: payDay,
        intervalMonths: 1,
        ...(paydayEarly ? { businessDayShift: "previous_jp" as const } : {}),
      };
  }
}

/** Tần suất contract (`RecurrenceFrequencyData`) → cột DB. */
export function frequencyColumns(f: RecurrenceFrequencyData) {
  switch (f.kind) {
    case "monthly":
      return {
        frequency: "monthly" as const,
        interval: f.intervalMonths ?? 1,
        dayOfMonth: f.dayOfMonth,
        monthOfYear: null,
        weekday: null,
      };
    case "weekly":
      return {
        frequency: "weekly" as const,
        interval: f.intervalWeeks ?? 1,
        dayOfMonth: null,
        monthOfYear: null,
        weekday: f.weekday,
      };
    case "yearly":
      return {
        frequency: "yearly" as const,
        interval: 1,
        dayOfMonth: f.dayOfMonth,
        monthOfYear: f.month,
        weekday: null,
      };
    case "payday":
      return {
        frequency: "payday" as const,
        interval: 1,
        dayOfMonth: null,
        monthOfYear: null,
        weekday: null,
      };
  }
}

/** Cột DB → tần suất contract. */
export function frequencyData(row: p.RecurringRuleRow): RecurrenceFrequencyData {
  switch (row.frequency) {
    case "monthly":
      return { kind: "monthly", dayOfMonth: row.dayOfMonth!, intervalMonths: row.interval };
    case "weekly":
      return { kind: "weekly", weekday: row.weekday!, intervalWeeks: row.interval };
    case "yearly":
      return { kind: "yearly", month: row.monthOfYear!, dayOfMonth: row.dayOfMonth! };
    case "payday":
      return { kind: "payday" };
  }
}

export function toDomainRule(
  row: p.RecurringRuleRow,
  pauses: readonly p.RecurringRulePauseRow[],
  exceptions: readonly p.RecurrenceExceptionRow[],
  payDay: number,
  paydayEarly = false,
): RecurrenceRule<OccurrencePayload> {
  const domainExceptions: RecurrenceException<OccurrencePayload>[] = exceptions.map((e) => {
    if (e.action === "skip") return { originalDate: e.occurrenceDate, kind: "skip" };
    const patch: Partial<OccurrencePayload> = {};
    if (e.overrideAmount !== null) patch.amount = yen(e.overrideAmount);
    if (e.overrideAccountId !== null) patch.accountId = e.overrideAccountId;
    if (e.overrideNote !== null) patch.note = e.overrideNote;
    if (e.overrideConfirmed !== null) patch.confirmed = e.overrideConfirmed;
    return {
      originalDate: e.occurrenceDate,
      kind: "modify",
      ...(e.overrideDate !== null ? { date: e.overrideDate } : {}),
      patch,
    };
  });
  return {
    id: row.id,
    frequency: toDomainFrequency(row, payDay, paydayEarly),
    startDate: row.startDate,
    endDate: row.endDate,
    payload: {
      amount: yen(row.amount),
      accountId: row.accountId,
      categoryId: row.categoryId,
      note: row.note,
      confirmed: row.direction === "in" && row.autoConfirm,
    },
    exceptions: domainExceptions,
    pauses: pauses.map((x) => ({ start: x.start, endExclusive: x.endExclusive })),
  };
}

/** Bọc lỗi lập trình của domain thành lỗi VALIDATION hiển thị được. */
export function domainGuard<T>(fn: () => T): T {
  try {
    return fn();
  } catch (error) {
    if (error instanceof PlanningInputError) throw new DomainError("VALIDATION", error.message);
    throw error;
  }
}

export async function loadRules(
  ex: Executor,
  opts: { ids?: readonly string[]; includeArchived?: boolean } = {},
): Promise<LoadedRule[]> {
  const { payDay, paydayEarly } = await loadPayDaySettings(ex);
  const rows = (
    opts.ids
      ? opts.ids.length
        ? await ex
            .select()
            .from(p.recurringRules)
            .where(inArray(p.recurringRules.id, [...opts.ids]))
        : []
      : await ex.select().from(p.recurringRules).orderBy(asc(p.recurringRules.createdAt))
  ).filter((r) => opts.includeArchived || opts.ids || r.archivedAt === null);
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [pauses, exceptions] = await Promise.all([
    ex.select().from(p.recurringRulePauses).where(inArray(p.recurringRulePauses.ruleId, ids)),
    ex.select().from(p.recurrenceExceptions).where(inArray(p.recurrenceExceptions.ruleId, ids)),
  ]);
  return rows.map((row) => {
    const rp = pauses.filter((x) => x.ruleId === row.id);
    const re = exceptions.filter((x) => x.ruleId === row.id);
    return {
      row,
      pauses: rp,
      exceptions: re,
      rule: domainGuard(() => toDomainRule(row, rp, re, payDay, paydayEarly)),
    };
  });
}

export async function loadRule(ex: Executor, id: string): Promise<LoadedRule> {
  const [loaded] = await loadRules(ex, { ids: [id] });
  if (!loaded) throw new DomainError("NOT_FOUND", "Không tìm thấy lịch định kỳ");
  return loaded;
}

export interface OccurrenceLink {
  link: p.RecurringOccurrenceRow;
  planned: s.PlannedItemRow;
}

export async function loadLinks(
  ex: Executor,
  ruleIds: readonly string[],
): Promise<Map<string, OccurrenceLink>> {
  if (ruleIds.length === 0) return new Map();
  const rows = await ex
    .select({ link: p.recurringOccurrences, planned: s.plannedItems })
    .from(p.recurringOccurrences)
    .innerJoin(s.plannedItems, eq(s.plannedItems.id, p.recurringOccurrences.plannedItemId))
    .where(inArray(p.recurringOccurrences.ruleId, [...ruleIds]));
  return new Map(rows.map((r) => [r.link.occurrenceKey, r]));
}

export interface SyncResult {
  generated: number;
  updated: number;
  cancelled: number;
}

function plannedValues(row: p.RecurringRuleRow, occ: Occurrence<OccurrencePayload>) {
  return {
    date: occ.date,
    direction: row.direction,
    amount: occ.payload.amount,
    accountId: occ.payload.accountId,
    categoryId: occ.payload.categoryId,
    label: row.name,
    note: occ.payload.note,
    confirmed: row.direction === "in" && occ.payload.confirmed,
  };
}

/**
 * Đồng bộ một luật với `planned_items` trên `[hôm nay − 62 ngày, horizon)`. Idempotent: gọi lại
 * nhiều lần (kể cả song song) không sinh trùng nhờ UNIQUE.
 */
export async function syncRuleOccurrences(
  ex: Executor,
  loaded: LoadedRule,
  today: LocalDate,
  horizon: LocalDate,
  forceKeys: ReadonlySet<string> = new Set(),
): Promise<SyncResult> {
  const { row, rule } = loaded;
  const result: SyncResult = { generated: 0, updated: 0, cancelled: 0 };
  const syncFrom = maxDate(row.startDate, addDays(today, -PAST_SYNC_DAYS));
  const links = await loadLinks(ex, [row.id]);
  const range: DateRange = { start: syncFrom, endExclusive: horizon };
  const occurrences =
    row.archivedAt !== null || horizon <= syncFrom
      ? []
      : domainGuard(() => expandRecurrence(rule, range));
  const seen = new Set<string>();
  const modified = new Set(
    loaded.exceptions.filter((e) => e.action === "modify").map((e) => e.occurrenceDate as string),
  );

  for (const occ of occurrences) {
    seen.add(occ.key);
    const existing = links.get(occ.key);
    if (!existing) {
      if (!occ.active || occ.originalDate < today) continue;
      const [planned] = await ex
        .insert(s.plannedItems)
        .values({ ...plannedValues(row, occ), status: "planned" })
        .returning();
      const linked = await ex
        .insert(p.recurringOccurrences)
        .values({
          ruleId: row.id,
          occurrenceDate: occ.originalDate,
          occurrenceKey: occ.key,
          plannedItemId: planned!.id,
        })
        .onConflictDoNothing()
        .returning();
      if (linked.length === 0) {
        // Lần này đã được sinh bởi lần chạy khác: bỏ bản vừa chèn.
        await ex.delete(s.plannedItems).where(eq(s.plannedItems.id, planned!.id));
      } else {
        result.generated += 1;
      }
      continue;
    }
    const item = existing.planned;
    if (item.status === "matched") continue;
    if (!occ.active) {
      if (item.status === "planned") {
        await ex
          .update(s.plannedItems)
          .set({ status: "cancelled" })
          .where(eq(s.plannedItems.id, item.id));
        result.cancelled += 1;
      }
      continue;
    }
    if (forceKeys.has(occ.key)) {
      await ex
        .update(s.plannedItems)
        .set({ ...plannedValues(row, occ), status: "planned" })
        .where(eq(s.plannedItems.id, item.id));
      result.updated += 1;
    }
  }

  // Khoản đã sinh nhưng không còn là lần của luật (tách chuỗi, kết thúc, lưu trữ).
  for (const [key, existing] of links) {
    if (seen.has(key)) continue;
    if (existing.link.occurrenceDate < syncFrom) continue;
    if (existing.planned.status !== "planned") continue;
    // Lần đã chỉnh riêng trở thành mồ côi khi đổi lịch: giữ như khoản riêng (D: "lần đã chỉnh riêng được giữ").
    if (row.archivedAt === null && modified.has(existing.link.occurrenceDate)) continue;
    await ex
      .update(s.plannedItems)
      .set({ status: "cancelled" })
      .where(eq(s.plannedItems.id, existing.planned.id));
    result.cancelled += 1;
  }
  return result;
}

/** Đồng bộ mọi luật đang hoạt động (dùng sau khi đổi ngày lương hoặc trong seed). */
export async function syncAllRules(ex: Executor, today: LocalDate): Promise<SyncResult> {
  const settings = await loadPayDaySettings(ex);
  const horizon = generationHorizon(today, settings);
  const total: SyncResult = { generated: 0, updated: 0, cancelled: 0 };
  for (const loaded of await loadRules(ex)) {
    const r = await syncRuleOccurrences(ex, loaded, today, horizon);
    total.generated += r.generated;
    total.updated += r.updated;
    total.cancelled += r.cancelled;
  }
  return total;
}

/** Ghi ngoại lệ một lần (upsert theo (luật, ngày gốc)). */
export async function upsertExceptionRow(
  ex: Executor,
  ruleId: string,
  originalDate: LocalDate,
  values:
    | { action: "skip" }
    | {
        action: "modify";
        date?: LocalDate | undefined;
        amount?: number | undefined;
        accountId?: string | undefined;
        note?: string | null | undefined;
        confirmed?: boolean | undefined;
      },
): Promise<void> {
  const row =
    values.action === "skip"
      ? {
          action: "skip" as const,
          overrideDate: null,
          overrideAmount: null,
          overrideAccountId: null,
          overrideNote: null,
          overrideConfirmed: null,
        }
      : {
          action: "modify" as const,
          overrideDate: values.date ?? null,
          overrideAmount: values.amount ?? null,
          overrideAccountId: values.accountId ?? null,
          overrideNote: values.note ?? null,
          overrideConfirmed: values.confirmed ?? null,
        };
  await ex
    .insert(p.recurrenceExceptions)
    .values({ ruleId, occurrenceDate: originalDate, ...row })
    .onConflictDoUpdate({
      target: [p.recurrenceExceptions.ruleId, p.recurrenceExceptions.occurrenceDate],
      set: { ...row, updatedAt: Date.now() },
    });
}

export async function deleteExceptionRow(
  ex: Executor,
  ruleId: string,
  originalDate: LocalDate,
): Promise<void> {
  await ex
    .delete(p.recurrenceExceptions)
    .where(
      and(
        eq(p.recurrenceExceptions.ruleId, ruleId),
        eq(p.recurrenceExceptions.occurrenceDate, originalDate),
      ),
    );
}

/** Khóa occurrence của một ngày gốc. */
export const keyOf = (ruleId: string, originalDate: LocalDate) =>
  occurrenceKey(ruleId, originalDate);

/** Exceptions có ngày gốc ≥ `from` (để chuyển sang luật mới khi tách chuỗi). */
export async function exceptionsFrom(ex: Executor, ruleId: string, from: LocalDate) {
  return ex
    .select()
    .from(p.recurrenceExceptions)
    .where(
      and(
        eq(p.recurrenceExceptions.ruleId, ruleId),
        gte(p.recurrenceExceptions.occurrenceDate, from),
      ),
    );
}
