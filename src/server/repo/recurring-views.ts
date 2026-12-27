/** View-model lịch định kỳ (`RecurringRuleVM`, `RecurringOccurrenceVM`, `RecurringListVM`). */
import { createHash } from "node:crypto";
import { inArray } from "drizzle-orm";
import type {
  RecurringListVM,
  RecurringOccurrenceStatus,
  RecurringOccurrenceVM,
  RecurringRuleVM,
} from "@/contracts/wave2";
import * as s from "@/db/schema";
import { type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import { previewOccurrences, type Occurrence } from "@/domain/planning";
import type { Executor } from "./executor";
import {
  domainGuard,
  frequencyData,
  generationHorizon,
  loadLinks,
  loadPayDaySettings,
  loadRules,
  type LoadedRule,
  type OccurrenceLink,
  type OccurrencePayload,
} from "./recurring";
import { accountRef, categoryRef } from "./views/refs";

const WEEKDAYS = ["", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy", "Chủ nhật"];

export const frequencyLabel = (row: LoadedRule["row"]): string => frequencyText(frequencyData(row));

export function frequencyText(f: ReturnType<typeof frequencyData>): string {
  switch (f.kind) {
    case "monthly":
      return (f.intervalMonths ?? 1) > 1
        ? `Mỗi ${f.intervalMonths} tháng, ngày ${f.dayOfMonth}`
        : `Hằng tháng ngày ${f.dayOfMonth}`;
    case "weekly":
      return (f.intervalWeeks ?? 1) > 1
        ? `Mỗi ${f.intervalWeeks} tuần, ${WEEKDAYS[f.weekday]}`
        : `Hằng tuần ${WEEKDAYS[f.weekday]}`;
    case "yearly":
      return `Hằng năm ngày ${f.dayOfMonth}/${String(f.month).padStart(2, "0")}`;
    case "payday":
      return "Theo ngày nhận lương";
  }
}

export function ruleStatus(loaded: LoadedRule, today: LocalDate): RecurringRuleVM["status"] {
  const { row, pauses } = loaded;
  if (row.archivedAt !== null || (row.endDate !== null && row.endDate < today)) return "ended";
  const paused = pauses.some(
    (x) => x.start <= today && (x.endExclusive === null || today < x.endExclusive),
  );
  return paused ? "paused" : "active";
}

/** Băm trạng thái luật để phát hiện thay đổi giữa xem trước và áp dụng. */
export function rulePreviewToken(loaded: LoadedRule): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        loaded.row.id,
        loaded.row.updatedAt,
        loaded.pauses.map((x) => [x.id, x.updatedAt]),
        loaded.exceptions.map((x) => [x.id, x.updatedAt]),
      ]),
    )
    .digest("hex");
}

export interface RefMaps {
  accounts: Map<string, s.AccountRow>;
  categories: Map<string, s.CategoryRow>;
}

export async function loadRefMaps(ex: Executor, rules: readonly LoadedRule[]): Promise<RefMaps> {
  const accountIds = new Set<string>();
  const categoryIds = new Set<string>();
  for (const r of rules) {
    accountIds.add(r.row.accountId);
    if (r.row.categoryId) categoryIds.add(r.row.categoryId);
    for (const e of r.exceptions) if (e.overrideAccountId) accountIds.add(e.overrideAccountId);
  }
  const [accounts, categories] = await Promise.all([
    accountIds.size
      ? ex
          .select()
          .from(s.accounts)
          .where(inArray(s.accounts.id, [...accountIds]))
      : [],
    categoryIds.size
      ? ex
          .select()
          .from(s.categories)
          .where(inArray(s.categories.id, [...categoryIds]))
      : [],
  ]);
  return {
    accounts: new Map(accounts.map((a) => [a.id, a])),
    categories: new Map(categories.map((c) => [c.id, c])),
  };
}

export function occurrenceVM(
  occ: Occurrence<OccurrencePayload>,
  link: OccurrenceLink | undefined,
  refs: RefMaps,
  today: LocalDate,
): RecurringOccurrenceVM {
  const planned = link?.planned;
  let status: RecurringOccurrenceStatus = occ.status;
  if (planned?.status === "matched") status = "matched";
  else if (planned?.status === "cancelled" && occ.active) status = "cancelled";
  const accountId = planned?.status === "planned" ? planned.accountId : occ.payload.accountId;
  const account = refs.accounts.get(accountId);
  return {
    key: occ.key,
    ruleId: occ.ruleId,
    originalDate: occ.originalDate,
    date: planned?.status === "planned" ? (planned.date as LocalDate) : occ.date,
    amount: planned?.status === "planned" ? yen(planned.amount) : occ.payload.amount,
    account: account
      ? accountRef(account)
      : { id: accountId, name: "?", type: "bank", archived: true },
    status,
    clamped: occ.clamped,
    confirmed: planned ? planned.confirmed : occ.payload.confirmed,
    overdue: status !== "matched" && occ.active && occ.date < today,
    plannedItemId: planned?.id ?? null,
    matchedTransactionId: planned?.matchedTransactionId ?? null,
  };
}

export function ruleVM(
  loaded: LoadedRule,
  links: ReadonlyMap<string, OccurrenceLink>,
  refs: RefMaps,
  today: LocalDate,
): RecurringRuleVM {
  const { row } = loaded;
  const account = refs.accounts.get(row.accountId)!;
  const category = row.categoryId ? refs.categories.get(row.categoryId) : undefined;
  const upcoming = domainGuard(() => previewOccurrences(loaded.rule, today, 3));
  return {
    id: row.id,
    kind: row.kind,
    direction: row.direction,
    name: row.name,
    amount: yen(row.amount),
    account: accountRef(account),
    category: category ? categoryRef(category) : null,
    frequency: frequencyData(row),
    frequencyLabel: frequencyLabel(row),
    startDate: row.startDate,
    endDate: row.endDate,
    autoConfirm: row.autoConfirm,
    autoRecordSince: (row.autoRecordSince as LocalDate | null) ?? null,
    note: row.note,
    status: ruleStatus(loaded, today),
    pauses: loaded.pauses.map((x) => ({ start: x.start, endExclusive: x.endExclusive })),
    supersedesRuleId: row.supersedesRuleId,
    upcoming: upcoming.map((o) => occurrenceVM(o, links.get(o.key), refs, today)),
    updatedAt: row.updatedAt,
  };
}

export async function buildRuleVM(
  ex: Executor,
  loaded: LoadedRule,
  today: LocalDate,
): Promise<RecurringRuleVM> {
  const [links, refs] = await Promise.all([
    loadLinks(ex, [loaded.row.id]),
    loadRefMaps(ex, [loaded]),
  ]);
  return ruleVM(loaded, links, refs, today);
}

export async function buildRecurringListVM(
  ex: Executor,
  today: LocalDate,
): Promise<RecurringListVM> {
  const rules = await loadRules(ex);
  const [links, refs, settings] = await Promise.all([
    loadLinks(
      ex,
      rules.map((r) => r.row.id),
    ),
    loadRefMaps(ex, rules),
    loadPayDaySettings(ex),
  ]);
  return {
    rules: rules.map((r) => ruleVM(r, links, refs, today)),
    generatedUntil: generationHorizon(today, settings),
  };
}
