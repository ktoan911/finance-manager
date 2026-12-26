/**
 * D38: đọc dữ liệu cho サブスク, gửi tiền về nhà, thử thách không chi tiêu; lưu cài đặt/thử thách
 * bằng `server-kv`. Không gọi mạng (tỷ giá lấy ở `src/server/fx.ts`).
 */
import { rateOn, withStrategyDefaults, type RemitPlan } from "@/domain/remittance/advisor";
import { lossPctOf, serviceKey, serviceStats } from "@/domain/remittance/services";
import { monthSchedule, sendThreshold } from "@/domain/remittance/schedule";
import { dependentYear, recipientPlan } from "@/domain/remittance/dependents";
import { formatMoney } from "@/domain/money";
import { remitPlanSchema } from "@/contracts/tools";
import { and, eq, isNull, sql } from "drizzle-orm";
import type {
  ChallengeVM,
  ChallengesVM,
  RemittanceSettings,
  RemittanceVM,
  SubscriptionRuleLink,
  SubscriptionsVM,
} from "@/contracts/tools";
import {
  baselinePerDay,
  challengeProgress,
  type Challenge,
  type ChallengeSpend,
} from "@/domain/challenges";
import { addDays, tokyoDateOf, type LocalDate } from "@/domain/dates";
import {
  fxStats,
  lastMonths,
  looksLikeRemittance,
  yenToVnd,
  type FxPoint,
} from "@/domain/remittance";
import { detectSubscriptions, subscriptionKey, type SubscriptionTxn } from "@/domain/subscriptions";
import * as p from "@/db/planning-schema";
import type { Executor } from "./executor";
import { readServerValue, SERVER_KEYS, writeServerValue } from "./server-kv";

// ---------------------------------------------------------------------------
// サブスク
// ---------------------------------------------------------------------------

export const SUBSCRIPTION_LOOKBACK_DAYS = 400;

export async function loadSubscriptionTxns(
  ex: Executor,
  today: LocalDate,
): Promise<SubscriptionTxn[]> {
  const rows = await ex.all<{
    date: string;
    amount: number;
    merchant: string | null;
    note: string | null;
    category: string | null;
    account: string | null;
  }>(sql`
    SELECT t.date AS date, t.amount AS amount, t.merchant AS merchant, t.note AS note,
      a.name AS account,
      (SELECT c.name FROM transaction_splits s JOIN categories c ON c.id = s.category_id
        WHERE s.transaction_id = t.id ORDER BY s.amount DESC LIMIT 1) AS category
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    WHERE t.deleted_at IS NULL AND t.type = 'expense' AND t.fee_of_transaction_id IS NULL
      AND t.date >= ${addDays(today, -SUBSCRIPTION_LOOKBACK_DAYS)} AND t.date <= ${today}
  `);
  return rows.map((r) => ({
    date: r.date as LocalDate,
    amount: Number(r.amount),
    merchant: r.merchant,
    note: r.note,
    category: r.category,
    account: r.account,
  }));
}

export async function readDismissedSubscriptions(ex: Executor): Promise<string[]> {
  const v = await readServerValue<string[]>(ex, SERVER_KEYS.subscriptionsDismissed);
  return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
}

export async function setSubscriptionDismissed(
  ex: Executor,
  key: string,
  dismissed: boolean,
): Promise<void> {
  const list = (await readDismissedSubscriptions(ex)).filter((k) => k !== key);
  if (dismissed) list.push(key);
  await writeServerValue(ex, SERVER_KEYS.subscriptionsDismissed, list.slice(-500));
}

/** D54: lịch chi Định kỳ đang hoạt động, theo khóa tên đã chuẩn hóa (như khóa nhóm サブスク). */
export async function subscriptionRuleLinks(
  ex: Executor,
): Promise<Map<string, SubscriptionRuleLink>> {
  const rows = await ex
    .select()
    .from(p.recurringRules)
    .where(and(isNull(p.recurringRules.archivedAt), eq(p.recurringRules.direction, "out")));
  const out = new Map<string, SubscriptionRuleLink>();
  // Luật mới nhất (tách chuỗi) thắng.
  for (const r of [...rows].sort((a, b) => a.createdAt - b.createdAt)) {
    const key = subscriptionKey(r.name);
    if (key.length >= 2)
      out.set(key, { id: r.id, amount: r.amount, autoRecord: r.autoRecordSince !== null });
  }
  return out;
}

export async function buildSubscriptionsVM(
  ex: Executor,
  today: LocalDate,
): Promise<SubscriptionsVM> {
  const [txns, dismissed] = await Promise.all([
    loadSubscriptionTxns(ex, today),
    readDismissedSubscriptions(ex),
  ]);
  const links = await subscriptionRuleLinks(ex);
  const all = detectSubscriptions(txns, today).map((d) => ({
    ...d,
    rule: links.get(d.key) ?? null,
  }));
  const hidden = new Set(dismissed);
  const items = all.filter((s) => !hidden.has(s.key));
  const active = items.filter((s) => s.active);
  return {
    today,
    items,
    dismissed: all.filter((s) => hidden.has(s.key)),
    monthlyTotal: active.reduce((t, s) => t + s.monthlyCost, 0),
    yearlyTotal: active.reduce((t, s) => t + s.yearlyCost, 0),
  };
}

// ---------------------------------------------------------------------------
// Tỷ giá
// ---------------------------------------------------------------------------

export interface FxStore {
  points: FxPoint[];
  fetchedAt: number;
}

export async function readFxStore(ex: Executor): Promise<FxStore> {
  const v = await readServerValue<FxStore>(ex, SERVER_KEYS.fxJpyVnd);
  return {
    points: Array.isArray(v?.points) ? v.points : [],
    fetchedAt: typeof v?.fetchedAt === "number" ? v.fetchedAt : 0,
  };
}

export async function writeFxStore(ex: Executor, store: FxStore): Promise<void> {
  await writeServerValue(ex, SERVER_KEYS.fxJpyVnd, store);
}

// ---------------------------------------------------------------------------
// Gửi tiền về nhà
// ---------------------------------------------------------------------------

const DEFAULT_REMITTANCE: RemittanceSettings = {
  categoryIds: null,
  alertRate: null,
  lastAlertDate: null,
  plan: withStrategyDefaults(null),
};

export async function readRemittanceSettings(ex: Executor): Promise<RemittanceSettings> {
  const v = await readServerValue<Partial<RemittanceSettings>>(ex, SERVER_KEYS.remittance);
  return {
    categoryIds: Array.isArray(v?.categoryIds) ? v.categoryIds : null,
    alertRate: typeof v?.alertRate === "number" ? v.alertRate : null,
    lastAlertDate: typeof v?.lastAlertDate === "string" ? (v.lastAlertDate as LocalDate) : null,
    plan: (() => {
      const p = remitPlanSchema.safeParse(withStrategyDefaults(v?.plan));
      return p.success ? (p.data as RemitPlan) : withStrategyDefaults(null);
    })(),
  } satisfies RemittanceSettings;
}

export interface RemitRecord {
  service: string | null;
  receivedVnd: number | null;
  /** D57: tỷ giá dịch vụ báo lúc gửi (DCOM); có thì ₫ nhận = ¥ × tỷ giá. */
  rate?: number | null;
  /** D58: người nhận (扶養控除). */
  recipientId?: string | null;
  /** D59: đã có biên lai đủ thông tin. */
  receiptOk?: boolean;
}
const REMIT_RECORDS_MAX = 400;

export async function readRemitRecords(ex: Executor): Promise<Record<string, RemitRecord>> {
  const v = await readServerValue<Record<string, RemitRecord>>(ex, SERVER_KEYS.remitRecords);
  return v && typeof v === "object" ? v : {};
}

/** D55: lưu dịch vụ + số ₫ nhận của một lần gửi (null cả hai = xóa). */
export async function writeRemitRecord(
  ex: Executor,
  transactionId: string,
  patch: Partial<RemitRecord>,
): Promise<RemitRecord> {
  const all = await readRemitRecords(ex);
  const cur = all[transactionId] ?? { service: null, receivedVnd: null };
  const next: RemitRecord = {
    service: patch.service !== undefined ? patch.service?.trim() || null : cur.service,
    receivedVnd: patch.receivedVnd !== undefined ? patch.receivedVnd : cur.receivedVnd,
    rate: patch.rate !== undefined ? patch.rate : (cur.rate ?? null),
    recipientId:
      patch.recipientId !== undefined ? patch.recipientId || null : (cur.recipientId ?? null),
    receiptOk: patch.receiptOk !== undefined ? patch.receiptOk : (cur.receiptOk ?? false),
  };
  delete all[transactionId];
  if (
    next.service !== null ||
    next.receivedVnd !== null ||
    (next.rate ?? null) !== null ||
    (next.recipientId ?? null) !== null ||
    next.receiptOk === true
  )
    all[transactionId] = next;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - REMIT_RECORDS_MAX))) delete all[k];
  await writeServerValue(ex, SERVER_KEYS.remitRecords, all);
  return next;
}

export async function writeRemittanceSettings(
  ex: Executor,
  patch: Partial<RemittanceSettings>,
): Promise<RemittanceSettings> {
  const next = { ...DEFAULT_REMITTANCE, ...(await readRemittanceSettings(ex)), ...patch };
  await writeServerValue(ex, SERVER_KEYS.remittance, next);
  return next;
}

export async function expenseCategories(ex: Executor) {
  const rows = await ex.all<{ id: string; name: string; archived: number }>(sql`
    SELECT id, name, (archived_at IS NOT NULL) AS archived FROM categories
    WHERE kind = 'expense' ORDER BY sort_order, name
  `);
  return rows.map((r) => ({ id: r.id, name: r.name, archived: Boolean(Number(r.archived)) }));
}

/** Danh mục đang dùng cho gửi tiền về nhà: đã chọn, hoặc đoán theo tên. */
export function remittanceCategoryIds(
  settings: RemittanceSettings,
  categories: readonly { id: string; name: string }[],
): string[] {
  if (settings.categoryIds) {
    const known = new Set(categories.map((c) => c.id));
    return settings.categoryIds.filter((id) => known.has(id));
  }
  return categories.filter((c) => looksLikeRemittance(c.name)).map((c) => c.id);
}

/**
 * D58: ngày bấm Nhận lương gần nhất (đọc thẳng kho Nhận lương). `null` = chưa từng dùng Nhận lương
 * ⇒ khung gửi theo ngày cố định trong tháng.
 */
export async function readPayReceived(
  ex: Executor,
): Promise<{ lastReceivedOn: LocalDate | null } | null> {
  const store = await readServerValue<
    Record<string, { receivedOn?: string; sweptAt?: number | null; appliedAt?: number | null }>
  >(ex, SERVER_KEYS.payday);
  if (!store || typeof store !== "object") return null;
  let last: LocalDate | null = null;
  let any = false;
  for (const rec of Object.values(store)) {
    if (!rec || typeof rec !== "object") continue;
    const ms = rec.sweptAt ?? rec.appliedAt ?? null;
    const d =
      typeof rec.receivedOn === "string"
        ? (rec.receivedOn as LocalDate)
        : typeof ms === "number"
          ? tokyoDateOf(ms)
          : null;
    if (!d) continue;
    any = true;
    if (last === null || d > last) last = d;
  }
  return any ? { lastReceivedOn: last } : null;
}

/** D57: mọi lần gửi về nhà (khoản chi danh mục gửi tiền), cũ nhất trước. */
export async function listRemitSends(
  ex: Executor,
  ids: readonly string[],
  today: LocalDate,
  from: LocalDate | null = null,
): Promise<{ id: string; date: LocalDate; amount: number }[]> {
  if (ids.length === 0) return [];
  const idList = sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  );
  const rows = await ex.all<{ id: string; date: string; amount: number }>(sql`
    SELECT t.id AS id, t.date AS date, SUM(s.amount) AS amount
    FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
    WHERE t.deleted_at IS NULL AND t.type = 'expense' AND s.category_id IN (${idList})
      AND t.date <= ${today} ${from ? sql`AND t.date >= ${from}` : sql``}
    GROUP BY t.id ORDER BY t.date ASC, t.created_at ASC
  `);
  return rows.map((r) => ({ id: r.id, date: r.date as LocalDate, amount: Number(r.amount) }));
}

export async function buildRemittanceVM(ex: Executor, today: LocalDate): Promise<RemittanceVM> {
  const [settings, categories, fx, records] = await Promise.all([
    readRemittanceSettings(ex),
    expenseCategories(ex),
    readFxStore(ex),
    readRemitRecords(ex),
  ]);
  const ids = remittanceCategoryIds(settings, categories);
  const stats = fxStats(fx.points);
  const rate = stats?.latest.rate ?? null;

  let byMonth = new Map<string, number>();
  let recent: RemittanceVM["recent"] = [];
  if (ids.length > 0) {
    const idList = sql.join(
      ids.map((id) => sql`${id}`),
      sql`, `,
    );
    const from = addDays(today, -400);
    const monthRows = await ex.all<{ month: string; amount: number }>(sql`
      SELECT substr(t.date, 1, 7) AS month,
        SUM(CASE WHEN t.type = 'expense' THEN s.amount ELSE -s.amount END) AS amount
      FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
      WHERE t.deleted_at IS NULL AND t.type IN ('expense', 'refund')
        AND s.category_id IN (${idList}) AND t.date >= ${from} AND t.date <= ${today}
      GROUP BY month
    `);
    byMonth = new Map(monthRows.map((r) => [r.month, Number(r.amount)]));
    const recentRows = await ex.all<{
      id: string;
      date: string;
      amount: number;
      label: string | null;
      account: string;
    }>(sql`
      SELECT t.id AS id, t.date AS date, SUM(s.amount) AS amount,
        COALESCE(NULLIF(t.merchant, ''), NULLIF(t.note, '')) AS label, a.name AS account
      FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
      JOIN accounts a ON a.id = t.account_id
      WHERE t.deleted_at IS NULL AND t.type = 'expense' AND s.category_id IN (${idList})
        AND t.date <= ${today}
      GROUP BY t.id ORDER BY t.date DESC, t.created_at DESC LIMIT 40
    `);
    recent = recentRows.map((r) => {
      const rec = records[r.id];
      const marketRate = fx.points.length > 0 ? rateOn(fx.points, r.date as LocalDate) : null;
      const amount = Number(r.amount);
      return {
        id: r.id,
        date: r.date as LocalDate,
        amount,
        label: r.label,
        account: r.account,
        vndNow: rate ? yenToVnd(amount, rate) : null,
        service: rec?.service ?? null,
        receivedVnd: rec?.receivedVnd ?? null,
        serviceRate: rec?.rate ?? null,
        recipientId: rec?.recipientId ?? null,
        receiptOk: rec?.receiptOk ?? false,
        marketRate,
        lossPct:
          rec?.receivedVnd && marketRate
            ? Math.round(
                lossPctOf({ jpy: amount, receivedVnd: rec.receivedVnd, marketRate }) * 100,
              ) / 100
            : null,
      };
    });
  }

  const services = serviceStats(
    recent
      .filter((r) => r.service && r.receivedVnd && r.marketRate)
      .map((r) => ({
        service: r.service!,
        date: r.date,
        jpy: r.amount,
        receivedVnd: r.receivedVnd!,
        marketRate: r.marketRate!,
      })),
  );
  const serviceNames = [
    ...new Map(
      Object.values(records)
        .map((x) => x.service)
        .filter((x): x is string => Boolean(x))
        .map((x) => [serviceKey(x), x] as const),
    ).values(),
  ];
  const recentShown = recent.slice(0, 12);
  const months = lastMonths(byMonth, today);
  const year = today.slice(0, 4);
  const thisYear = [...byMonth.entries()]
    .filter(([m]) => m.startsWith(year))
    .reduce((t, [, v]) => t + v, 0);
  const last12 = months.reduce((t, m) => t + m.amount, 0);
  const sentMonths = months.filter((m) => m.amount > 0).length;
  // D58: 扶養控除 — tổng gửi cho từng người thân năm nay và năm trước.
  const yearNow = Number(year);
  const depSends =
    ids.length > 0
      ? (await listRemitSends(ex, ids, today, `${yearNow - 1}-01-01` as LocalDate)).map((s) => ({
          ...s,
          recipientId: records[s.id]?.recipientId ?? null,
          receiptOk: records[s.id]?.receiptOk ?? false,
        }))
      : [];
  // D59: luật 38 man (khoản dư, công tắc 2028) và lịch người nhận cho lệnh tháng.
  const depRules = {
    bufferJpy: settings.plan.dependentBufferJpy,
    rule2028: settings.plan.dependentRule2028,
  };
  const depCurrent = dependentYear(depSends, settings.plan.recipients, yearNow, depRules);
  const monthlyJpy = settings.plan.monthlyTargetJpy ?? 150_000;
  const sendDetails: RemittanceVM["sendDetails"] = {};
  for (const s of depSends) {
    const r = records[s.id];
    if (r) sendDetails[s.id] = { service: r.service, receivedVnd: r.receivedVnd };
  }
  return {
    today,
    categories,
    categoryIds: ids,
    autoDetected: settings.categoryIds === null,
    thisYear,
    last12,
    avgPerMonth: sentMonths > 0 ? Math.round(last12 / sentMonths) : 0,
    months,
    recent: recentShown,
    services,
    serviceNames,
    threshold: rate ? sendThreshold(rate, settings.plan) : null,
    dependents: {
      current: depCurrent,
      previous: dependentYear(depSends, settings.plan.recipients, yearNow - 1, depRules),
      plans: [
        recipientPlan(depCurrent, today, monthlyJpy, settings.plan.defaultRecipientId),
        ...(Number(today.slice(5, 7)) >= 10
          ? [
              recipientPlan(
                dependentYear(depSends, settings.plan.recipients, yearNow + 1, depRules),
                today,
                monthlyJpy,
                settings.plan.defaultRecipientId,
              ),
            ]
          : []),
      ],
    },
    sendDetails,
    schedule:
      ids.length > 0
        ? monthSchedule(
            today,
            await listRemitSends(ex, ids, today, `${today.slice(0, 7)}-01` as LocalDate),
            settings.plan,
            (n) => formatMoney(n, "JPY"),
            (await readPayReceived(ex)) ?? undefined,
          )
        : null,
    fx: stats
      ? {
          ...stats,
          // D52: đủ 6 tháng cho biểu đồ và gợi ý gửi về nhà.
          history: fx.points.slice(-190).map((p) => ({ date: p.date, rate: p.rate })),
          fetchedAt: fx.fetchedAt,
        }
      : null,
    thisYearVnd: rate ? yenToVnd(thisYear, rate) : null,
    alertRate: settings.alertRate,
    plan: settings.plan,
    advice: null,
    send: null,
  };
}

// ---------------------------------------------------------------------------
// Thử thách
// ---------------------------------------------------------------------------

export async function readChallenges(ex: Executor): Promise<Challenge[]> {
  const v = await readServerValue<Challenge[]>(ex, SERVER_KEYS.challenges);
  return Array.isArray(v) ? v.filter((c) => typeof c?.id === "string") : [];
}

export async function writeChallenges(ex: Executor, list: readonly Challenge[]): Promise<void> {
  await writeServerValue(ex, SERVER_KEYS.challenges, list.slice(-50));
}

export async function loadChallengeSpends(
  ex: Executor,
  from: LocalDate,
  to: LocalDate,
): Promise<ChallengeSpend[]> {
  const rows = await ex.all<{
    date: string;
    category_id: string | null;
    grp: string | null;
    amount: number;
  }>(sql`
    SELECT t.date AS date, s.category_id AS category_id,
      COALESCE(s.spending_group, c.spending_group) AS grp, SUM(s.amount) AS amount
    FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
    LEFT JOIN categories c ON c.id = s.category_id
    WHERE t.deleted_at IS NULL AND t.type = 'expense' AND t.date >= ${from} AND t.date <= ${to}
    GROUP BY t.date, s.category_id, grp
  `);
  return rows.map((r) => ({
    date: r.date as LocalDate,
    categoryId: r.category_id,
    group: r.grp,
    amount: Number(r.amount),
  }));
}

export async function computeBaseline(
  ex: Executor,
  c: Pick<Challenge, "kind" | "categoryIds">,
  start: LocalDate,
): Promise<number> {
  const spends = await loadChallengeSpends(ex, addDays(start, -30), addDays(start, -1));
  return baselinePerDay(c, spends, start);
}

export async function buildChallengesVM(ex: Executor, today: LocalDate): Promise<ChallengesVM> {
  const [list, categories] = await Promise.all([readChallenges(ex), expenseCategories(ex)]);
  const earliest = list.reduce<LocalDate>((m, c) => (c.start < m ? c.start : m), today);
  const spends = list.length > 0 ? await loadChallengeSpends(ex, earliest, today) : [];
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const items: ChallengeVM[] = list
    .map((c) => ({
      ...c,
      categoryNames: c.categoryIds.map((id) => names.get(id) ?? "(đã xóa)"),
      progress: challengeProgress(c, spends, today),
    }))
    .sort((a, b) => {
      const rank = (s: string) => (s === "active" ? 0 : s === "upcoming" ? 1 : 2);
      return rank(a.progress.state) - rank(b.progress.state) || b.createdAt - a.createdAt;
    });
  return {
    today,
    items,
    categories: categories.filter((c) => !c.archived).map(({ id, name }) => ({ id, name })),
  };
}
