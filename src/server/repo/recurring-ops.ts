/**
 * Thao tác ghi lịch định kỳ (chạy bên trong `withWriteTransaction`). Mọi thao tác kết thúc bằng
 * `syncRuleOccurrences` để `planned_items` khớp với lịch (D7).
 */
import { and, eq, isNull } from "drizzle-orm";
import type {
  CreateRecurringRuleData,
  ModifyOccurrenceData,
  OccurrenceRefData,
  PreviewSeriesChangeData,
  RecurrenceFrequencyData,
  SeriesChangePreviewVM,
  UpdateRecurringSeriesData,
} from "@/contracts/wave2";
import { directionOfRecurringKind } from "@/contracts/wave2";
import * as p from "@/db/planning-schema";
import * as s from "@/db/schema";
import { addDays, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import {
  expandRecurrence,
  isOccurrenceDate,
  splitRecurrence,
  type Occurrence,
  type SeriesChanges,
} from "@/domain/planning";
import type { Executor } from "./executor";
import {
  deleteExceptionRow,
  domainGuard,
  frequencyColumns,
  generationHorizon,
  keyOf,
  loadLinks,
  loadPayDaySettings,
  loadRule,
  syncRuleOccurrences,
  toDomainFrequency,
  upsertExceptionRow,
  type LoadedRule,
  type OccurrencePayload,
  type SyncResult,
} from "./recurring";
import { loadRefMaps, occurrenceVM, rulePreviewToken } from "./recurring-views";

async function validateRefs(
  ex: Executor,
  direction: "in" | "out",
  refs: { accountId?: string | undefined; categoryId?: string | null | undefined },
  allowArchived: ReadonlySet<string> = new Set(),
) {
  const errors = new FieldErrorCollector();
  if (refs.accountId) {
    const acc = await ex.select().from(s.accounts).where(eq(s.accounts.id, refs.accountId)).get();
    if (!acc) errors.add("accountId", "Tài khoản không tồn tại");
    else if (acc.archivedAt !== null && !allowArchived.has(acc.id))
      errors.addArchived("accountId", "Tài khoản đã lưu trữ");
  }
  if (refs.categoryId) {
    const cat = await ex
      .select()
      .from(s.categories)
      .where(eq(s.categories.id, refs.categoryId))
      .get();
    if (!cat) errors.add("categoryId", "Danh mục không tồn tại");
    else {
      if (cat.archivedAt !== null && !allowArchived.has(cat.id))
        errors.addArchived("categoryId", "Danh mục đã lưu trữ");
      if (cat.kind !== (direction === "in" ? "income" : "expense"))
        errors.add(
          "categoryId",
          direction === "in"
            ? "Chọn danh mục thu cho khoản thu"
            : "Chọn danh mục chi cho khoản chi",
        );
    }
  }
  errors.throwIfAny("Lịch định kỳ chưa hợp lệ");
}

async function horizonFor(ex: Executor, today: LocalDate) {
  return generationHorizon(today, await loadPayDaySettings(ex));
}

async function syncLoaded(
  ex: Executor,
  ruleId: string,
  today: LocalDate,
  forceKeys?: ReadonlySet<string>,
): Promise<{ loaded: LoadedRule; sync: SyncResult }> {
  const loaded = await loadRule(ex, ruleId);
  const sync = await syncRuleOccurrences(ex, loaded, today, await horizonFor(ex, today), forceKeys);
  return { loaded, sync };
}

// ---------------------------------------------------------------------------
// Tạo
// ---------------------------------------------------------------------------

export async function createRule(
  ex: Executor,
  d: Omit<CreateRecurringRuleData, "autoRecord"> & { autoRecord?: boolean },
  today: LocalDate,
  /**
   * `materialize: false` (D19): không ghi trước lần nào; mọi lần là ảo khi đọc cho tới khi người
   * dùng thao tác. Seed dùng chế độ này; action tạo lịch giữ mặc định.
   */
  opts: { materialize?: boolean } = {},
): Promise<{ ruleId: string; generated: number; replayed: boolean }> {
  const existing = await ex
    .select()
    .from(p.recurringRules)
    .where(eq(p.recurringRules.idempotencyKey, d.idempotencyKey))
    .get();
  if (existing) return { ruleId: existing.id, generated: 0, replayed: true };
  const direction = directionOfRecurringKind(d.kind);
  await validateRefs(ex, direction, { accountId: d.accountId, categoryId: d.categoryId });
  const [row] = await ex
    .insert(p.recurringRules)
    .values({
      kind: d.kind,
      direction,
      name: d.name,
      amount: d.amount,
      accountId: d.accountId,
      categoryId: d.categoryId ?? null,
      ...frequencyColumns(d.frequency),
      startDate: d.startDate,
      endDate: d.endDate ?? null,
      autoConfirm: direction === "in" && d.autoConfirm,
      // D67: khoản chi có danh mục mặc định tự ghi từ hôm nay (không ghi bù lần trước khi tạo).
      autoRecordSince: direction === "out" && d.categoryId && d.autoRecord !== false ? today : null,
      note: d.note ?? null,
      idempotencyKey: d.idempotencyKey,
    })
    .onConflictDoNothing({ target: p.recurringRules.idempotencyKey })
    .returning();
  if (!row) {
    const original = await ex
      .select()
      .from(p.recurringRules)
      .where(eq(p.recurringRules.idempotencyKey, d.idempotencyKey))
      .get();
    return { ruleId: original!.id, generated: 0, replayed: true };
  }
  if (opts.materialize === false) return { ruleId: row.id, generated: 0, replayed: false };
  const { sync } = await syncLoaded(ex, row.id, today);
  return { ruleId: row.id, generated: sync.generated, replayed: false };
}

// ---------------------------------------------------------------------------
// Một lần: sửa / bỏ qua / dùng lại lịch gốc
// ---------------------------------------------------------------------------

async function assertOccurrence(ex: Executor, ruleId: string, originalDate: LocalDate) {
  const loaded = await loadRule(ex, ruleId);
  if (loaded.row.archivedAt !== null) throw new DomainError("CONFLICT", "Lịch đã kết thúc");
  if (!isOccurrenceDate(loaded.rule, originalDate))
    throw new DomainError("VALIDATION", "Ngày này không phải một lần của lịch", {
      originalDate: ["Ngày này không phải một lần của lịch"],
    });
  const links = await loadLinks(ex, [ruleId]);
  const link = links.get(keyOf(ruleId, originalDate));
  if (link?.planned.status === "matched")
    throw new DomainError("CONFLICT", "Lần này đã khớp với giao dịch; bỏ khớp trước khi sửa");
  return loaded;
}

export async function modifyOccurrenceOp(
  ex: Executor,
  d: ModifyOccurrenceData,
  today: LocalDate,
): Promise<LoadedRule> {
  const loaded = await assertOccurrence(ex, d.ruleId, d.originalDate);
  if (d.accountId) await validateRefs(ex, loaded.row.direction, { accountId: d.accountId });
  if (d.confirmed && loaded.row.direction === "out")
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      confirmed: ["Chỉ khoản thu mới cần xác nhận"],
    });
  await upsertExceptionRow(ex, d.ruleId, d.originalDate, {
    action: "modify",
    date: d.date,
    amount: d.amount,
    accountId: d.accountId,
    note: d.note,
    confirmed: d.confirmed,
  });
  return (await syncLoaded(ex, d.ruleId, today, new Set([keyOf(d.ruleId, d.originalDate)]))).loaded;
}

export async function skipOccurrenceOp(
  ex: Executor,
  d: OccurrenceRefData,
  today: LocalDate,
): Promise<LoadedRule> {
  await assertOccurrence(ex, d.ruleId, d.originalDate);
  await upsertExceptionRow(ex, d.ruleId, d.originalDate, { action: "skip" });
  return (await syncLoaded(ex, d.ruleId, today, new Set([keyOf(d.ruleId, d.originalDate)]))).loaded;
}

export async function restoreOccurrenceOp(
  ex: Executor,
  d: OccurrenceRefData,
  today: LocalDate,
): Promise<LoadedRule> {
  await assertOccurrence(ex, d.ruleId, d.originalDate);
  await deleteExceptionRow(ex, d.ruleId, d.originalDate);
  return (await syncLoaded(ex, d.ruleId, today, new Set([keyOf(d.ruleId, d.originalDate)]))).loaded;
}

// ---------------------------------------------------------------------------
// Tạm dừng / tiếp tục / kết thúc
// ---------------------------------------------------------------------------

export async function pauseRuleOp(
  ex: Executor,
  ruleId: string,
  from: LocalDate,
  today: LocalDate,
): Promise<LoadedRule> {
  const loaded = await loadRule(ex, ruleId);
  if (loaded.row.archivedAt !== null) throw new DomainError("CONFLICT", "Lịch đã kết thúc");
  if (!loaded.pauses.some((x) => x.endExclusive === null)) {
    await ex
      .insert(p.recurringRulePauses)
      .values({ ruleId, start: from, endExclusive: null })
      .onConflictDoUpdate({
        target: [p.recurringRulePauses.ruleId, p.recurringRulePauses.start],
        set: { endExclusive: null, updatedAt: Date.now() },
      });
    await touchRule(ex, ruleId);
  }
  return (await syncLoaded(ex, ruleId, today)).loaded;
}

export async function resumeRuleOp(
  ex: Executor,
  ruleId: string,
  from: LocalDate,
  today: LocalDate,
): Promise<LoadedRule> {
  const loaded = await loadRule(ex, ruleId);
  const open = loaded.pauses.find((x) => x.endExclusive === null);
  if (!open) return loaded;
  if (from <= open.start) {
    await ex.delete(p.recurringRulePauses).where(eq(p.recurringRulePauses.id, open.id));
  } else {
    await ex
      .update(p.recurringRulePauses)
      .set({ endExclusive: from })
      .where(eq(p.recurringRulePauses.id, open.id));
  }
  await touchRule(ex, ruleId);
  // Sinh lại các lần trong phần đã tiếp tục (kể cả khoản bị hủy do tạm dừng).
  const resumed = await loadRule(ex, ruleId);
  const horizon = await horizonFor(ex, today);
  const keys = new Set(
    domainGuard(() =>
      expandRecurrence(resumed.rule, {
        start: from < open.start ? open.start : from,
        endExclusive: horizon,
      }),
    )
      .filter((o) => o.active)
      .map((o) => o.key),
  );
  await syncRuleOccurrences(ex, resumed, today, horizon, keys);
  return loadRule(ex, ruleId);
}

export async function endRuleOp(
  ex: Executor,
  d: { ruleId: string; endDate: LocalDate },
  today: LocalDate,
): Promise<LoadedRule> {
  const loaded = await loadRule(ex, d.ruleId);
  if (d.endDate < loaded.row.startDate)
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      endDate: ["Ngày kết thúc phải từ ngày bắt đầu trở đi"],
    });
  await ex
    .update(p.recurringRules)
    .set({ endDate: d.endDate })
    .where(eq(p.recurringRules.id, d.ruleId));
  return (await syncLoaded(ex, d.ruleId, today)).loaded;
}

async function touchRule(ex: Executor, ruleId: string) {
  await ex
    .update(p.recurringRules)
    .set({ updatedAt: Date.now() })
    .where(eq(p.recurringRules.id, ruleId));
}

// ---------------------------------------------------------------------------
// Sửa cả chuỗi (tách chuỗi) + xem trước
// ---------------------------------------------------------------------------

interface PlannedSplit {
  loaded: LoadedRule;
  pivot: LocalDate;
  tailFrequency: RecurrenceFrequencyData | null;
  split: ReturnType<typeof splitRecurrence<OccurrencePayload>>;
  horizon: LocalDate;
}

async function planSplit(
  ex: Executor,
  d: PreviewSeriesChangeData,
  today: LocalDate,
  newRuleId: string,
): Promise<PlannedSplit> {
  const loaded = await loadRule(ex, d.ruleId);
  if (loaded.row.archivedAt !== null) throw new DomainError("CONFLICT", "Lịch đã kết thúc");
  const horizon = await horizonFor(ex, today);
  let pivot = d.fromOriginalDate;
  if (d.mode === "from_next") {
    const next = domainGuard(() =>
      expandRecurrence(loaded.rule, {
        start: addDays(d.fromOriginalDate, 1),
        endExclusive: addDays(d.fromOriginalDate, 800),
      }),
    ).find((o) => o.originalDate > d.fromOriginalDate);
    if (!next) throw new DomainError("CONFLICT", "Lịch không còn lần nào sau ngày đã chọn");
    pivot = next.originalDate;
  }
  if (!isOccurrenceDate(loaded.rule, pivot))
    throw new DomainError("VALIDATION", "Ngày này không phải một lần của lịch", {
      fromOriginalDate: ["Ngày này không phải một lần của lịch"],
    });
  const direction = loaded.row.direction;
  const c = d.changes;
  if (c.accountId !== undefined || c.categoryId !== undefined) {
    await validateRefs(
      ex,
      direction,
      { accountId: c.accountId, categoryId: c.categoryId ?? undefined },
      new Set([loaded.row.accountId, ...(loaded.row.categoryId ? [loaded.row.categoryId] : [])]),
    );
  }
  if (c.autoConfirm && direction === "out")
    throw new DomainError("VALIDATION", "Dữ liệu chưa hợp lệ", {
      autoConfirm: ["Chỉ khoản thu mới tự xác nhận"],
    });
  const { payDay, paydayEarly } = await loadPayDaySettings(ex);
  const patch: Partial<OccurrencePayload> = {};
  if (c.amount !== undefined) patch.amount = c.amount;
  if (c.accountId !== undefined) patch.accountId = c.accountId;
  if (c.categoryId !== undefined) patch.categoryId = c.categoryId ?? null;
  if (c.note !== undefined) patch.note = c.note ?? null;
  if (c.autoConfirm !== undefined) patch.confirmed = direction === "in" && c.autoConfirm;
  const changes: SeriesChanges<OccurrencePayload> = {
    newRuleId,
    payloadPatch: patch,
    ...(c.frequency
      ? {
          frequency: toDomainFrequency(
            { ...loaded.row, ...frequencyColumns(c.frequency) } as LoadedRule["row"],
            payDay,
            paydayEarly,
          ),
        }
      : {}),
    ...(c.endDate !== undefined ? { endDate: c.endDate ?? null } : {}),
  };
  const split = domainGuard(() =>
    splitRecurrence(loaded.rule, pivot, changes, { start: pivot, endExclusive: horizon }),
  );
  if (!d.keepModified) split.tail = { ...split.tail, exceptions: [] };
  return { loaded, pivot, tailFrequency: c.frequency ?? null, split, horizon };
}

export async function previewSeries(
  ex: Executor,
  d: PreviewSeriesChangeData,
  today: LocalDate,
): Promise<SeriesChangePreviewVM> {
  const plan = await planSplit(ex, d, today, `${d.ruleId}:preview`);
  const links = await loadLinks(ex, [d.ruleId]);
  const refs = await loadRefMaps(ex, [plan.loaded]);
  if (d.changes.accountId) {
    const acc = await ex
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.id, d.changes.accountId))
      .get();
    if (acc) refs.accounts.set(acc.id, acc);
  }
  const before = plan.split.before ?? [];
  const after = (plan.split.after ?? []).filter((o) => o.active);
  const vm = (o: Occurrence<OccurrencePayload>) => occurrenceVM(o, links.get(o.key), refs, today);
  const keptMatched = before.filter((o) => links.get(o.key)?.planned.status === "matched");
  const keptModified = d.keepModified ? before.filter((o) => o.status === "modified") : [];
  return {
    ruleId: d.ruleId,
    affectedCount: after.length,
    firstDate: after[0]?.date ?? null,
    lastDate: after.at(-1)?.date ?? null,
    keptModified: keptModified.map(vm),
    keptMatched: keptMatched.map(vm),
    before: before.slice(0, 24).map(vm),
    after: after.slice(0, 24).map((o) => occurrenceVM(o, undefined, refs, today)),
    previewToken: rulePreviewToken(plan.loaded),
  };
}

export async function splitSeriesOp(
  ex: Executor,
  d: UpdateRecurringSeriesData,
  today: LocalDate,
): Promise<{ ruleId: string; generated: number; replayed: boolean }> {
  const replay = await ex
    .select()
    .from(p.recurringRules)
    .where(eq(p.recurringRules.idempotencyKey, d.idempotencyKey))
    .get();
  if (replay) return { ruleId: replay.id, generated: 0, replayed: true };

  const newRuleId = crypto.randomUUID();
  const plan = await planSplit(ex, d, today, newRuleId);
  if (rulePreviewToken(plan.loaded) !== d.previewToken)
    throw new DomainError("CONFLICT", "Lịch đã thay đổi trong lúc xem trước. Hãy xem trước lại.");
  const { loaded, split, pivot } = plan;
  const old = loaded.row;

  // Nửa đầu: kết thúc trước mốc, hoặc lưu trữ nếu không còn lần nào trước mốc.
  if (split.head) {
    await ex
      .update(p.recurringRules)
      .set({ endDate: split.head.endDate ?? null })
      .where(eq(p.recurringRules.id, old.id));
  } else {
    await ex
      .update(p.recurringRules)
      .set({ archivedAt: Date.now() })
      .where(eq(p.recurringRules.id, old.id));
  }
  // Ngoại lệ được chuyển sang luật mới thì xóa khỏi luật cũ; ngoại lệ mồ côi giữ lại.
  for (const e of split.carriedExceptions) await deleteExceptionRow(ex, old.id, e.originalDate);

  const c = d.changes;
  const freqCols = plan.tailFrequency
    ? frequencyColumns(plan.tailFrequency)
    : {
        frequency: old.frequency,
        interval: old.interval,
        dayOfMonth: old.dayOfMonth,
        monthOfYear: old.monthOfYear,
        weekday: old.weekday,
      };
  await ex.insert(p.recurringRules).values({
    id: newRuleId,
    kind: old.kind,
    direction: old.direction,
    name: c.name ?? old.name,
    amount: split.tail.payload.amount,
    accountId: split.tail.payload.accountId,
    categoryId: split.tail.payload.categoryId,
    ...freqCols,
    startDate: pivot,
    endDate: split.tail.endDate ?? null,
    autoConfirm: old.direction === "in" && split.tail.payload.confirmed,
    note: split.tail.payload.note,
    // D54: tách chuỗi giữ nguyên chế độ tự ghi. D67: lịch chi vừa có danh mục thì bắt đầu tự ghi.
    autoRecordSince:
      old.autoRecordSince ??
      (old.direction === "out" && !old.categoryId && split.tail.payload.categoryId ? today : null),
    supersedesRuleId: old.id,
    idempotencyKey: d.idempotencyKey,
  });
  for (const pause of split.tail.pauses ?? []) {
    await ex
      .insert(p.recurringRulePauses)
      .values({ ruleId: newRuleId, start: pause.start, endExclusive: pause.endExclusive });
  }
  for (const e of split.tail.exceptions ?? []) {
    if (e.kind === "skip") {
      await upsertExceptionRow(ex, newRuleId, e.originalDate, { action: "skip" });
    } else {
      await upsertExceptionRow(ex, newRuleId, e.originalDate, {
        action: "modify",
        date: e.date,
        amount: e.patch?.amount,
        accountId: e.patch?.accountId,
        note: e.patch?.note,
        confirmed: e.patch?.confirmed,
      });
    }
  }
  await syncLoaded(ex, old.id, today);
  const { sync } = await syncLoaded(ex, newRuleId, today);
  return { ruleId: newRuleId, generated: sync.generated, replayed: false };
}

/** Lịch đang có khoảng tạm dừng mở (dùng cho thông báo). */
export async function hasOpenPause(ex: Executor, ruleId: string) {
  const row = await ex
    .select()
    .from(p.recurringRulePauses)
    .where(
      and(eq(p.recurringRulePauses.ruleId, ruleId), isNull(p.recurringRulePauses.endExclusive)),
    )
    .get();
  return Boolean(row);
}

/**
 * D54: đổi số tiền từ lần đến hạn kế tiếp chưa khớp (hôm nay trở đi) — tách chuỗi như "Sửa cả
 * chuỗi" nhưng tự xem trước trong cùng transaction nên không cần previewToken của người dùng.
 */
export async function changeRuleAmount(
  ex: Executor,
  d: { ruleId: string; amount: number; idempotencyKey: string },
  today: LocalDate,
): Promise<{ ruleId: string; generated: number; replayed: boolean }> {
  const replay = await ex
    .select()
    .from(p.recurringRules)
    .where(eq(p.recurringRules.idempotencyKey, d.idempotencyKey))
    .get();
  if (replay) return { ruleId: replay.id, generated: 0, replayed: true };
  const loaded = await loadRule(ex, d.ruleId);
  if (loaded.row.archivedAt !== null) throw new DomainError("CONFLICT", "Lịch đã kết thúc");
  if (loaded.row.amount === d.amount) return { ruleId: d.ruleId, generated: 0, replayed: false };
  const links = await loadLinks(ex, [d.ruleId]);
  const next = domainGuard(() =>
    expandRecurrence(loaded.rule, { start: today, endExclusive: addDays(today, 800) }),
  ).find((o) => links.get(o.key)?.planned.status !== "matched");
  if (!next) throw new DomainError("CONFLICT", "Lịch không còn lần nào sắp tới");
  const change: PreviewSeriesChangeData = {
    ruleId: d.ruleId,
    fromOriginalDate: next.originalDate,
    mode: "from_this",
    changes: { amount: yen(d.amount) },
    keepModified: true,
  };
  const preview = await previewSeries(ex, change, today);
  return splitSeriesOp(
    ex,
    {
      ...change,
      previewToken: preview.previewToken,
      idempotencyKey: d.idempotencyKey,
      moneyEpoch: 0,
    },
    today,
  );
}
