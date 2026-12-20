/**
 * D51: dựng số liệu cho các tính năng tự động (C1, D5, E2, E3, E4) và đọc/ghi cài đặt bật/tắt.
 * Chỉ đọc sổ; mọi việc ghi đi qua action có sẵn (giao dịch điều chỉnh, v.v.).
 */
import { sql } from "drizzle-orm";
import {
  AUTOMATION_FEATURES,
  type AutomationFeature,
  type AutomationVM,
} from "@/contracts/automation";
import {
  accountDebitWarnings,
  debtMessage,
  debtReminders,
  feeSummary,
  isGoodRate,
  quickCheckDue,
  safeRemittance,
  type OwedItem,
} from "@/domain/automation";
import { futureFlows } from "@/domain/cashflow";
import { addDays, parseLocalDate, type LocalDate } from "@/domain/dates";
import { formatMoney, type Currency } from "@/domain/money";
import { fxStats, yenToVnd } from "@/domain/remittance";
import type { Executor } from "./executor";
import { readServerValue, SERVER_KEYS, writeServerValue } from "./server-kv";
import { computeAllShares, loadSharingState } from "./sharing";
import { readFxStore, readRemittanceSettings } from "./tools";
import {
  cashflowCore,
  cashflowSpan,
  computeBudget,
  coverRanges,
  loadDataSet,
  resolvePeriod,
} from "./views";

export interface AutomationSettings {
  enabled: Record<AutomationFeature, boolean>;
  quickCheckLast: LocalDate | null;
}

const ALL_ON = Object.fromEntries(AUTOMATION_FEATURES.map((f) => [f, true])) as Record<
  AutomationFeature,
  boolean
>;

export async function readAutomationSettings(ex: Executor): Promise<AutomationSettings> {
  const v = await readServerValue<Partial<AutomationSettings>>(ex, SERVER_KEYS.automation);
  const enabled = { ...ALL_ON };
  for (const f of AUTOMATION_FEATURES) {
    const x = v?.enabled?.[f];
    if (typeof x === "boolean") enabled[f] = x;
  }
  return {
    enabled,
    quickCheckLast: typeof v?.quickCheckLast === "string" ? (v.quickCheckLast as LocalDate) : null,
  };
}

export async function writeAutomationSettings(
  ex: Executor,
  patch: { enabled?: Partial<Record<AutomationFeature, boolean>>; quickCheckLast?: LocalDate },
): Promise<AutomationSettings> {
  const cur = await readAutomationSettings(ex);
  const next: AutomationSettings = {
    enabled: { ...cur.enabled, ...patch.enabled },
    quickCheckLast: patch.quickCheckLast ?? cur.quickCheckLast,
  };
  await writeServerValue(ex, SERVER_KEYS.automation, next);
  return next;
}

const dm = (d: LocalDate) => {
  const p = parseLocalDate(d);
  return `${p.day}/${p.month}`;
};

/**
 * E3: khoản chi tháng trước + tháng này kèm chữ (cửa hàng, ghi chú) và tên danh mục đầu tiên. Phí
 * chuyển khoản đã ghi kèm (`fee_of_transaction_id`) luôn được coi là phí.
 */
async function loadFeeCandidates(ex: Executor, today: LocalDate) {
  const from = `${addDays(`${today.slice(0, 7)}-01` as LocalDate, -1).slice(0, 7)}-01`;
  const rows = await ex.all<{
    date: string;
    amount: number;
    text: string;
    category: string | null;
  }>(
    sql`
      SELECT t.date AS date, t.amount AS amount,
        CASE WHEN t.fee_of_transaction_id IS NOT NULL THEN '手数料 ' ELSE '' END ||
          COALESCE(t.merchant, '') || ' ' || COALESCE(t.note, '') AS text,
        MIN(c.name) AS category
      FROM transactions t
      LEFT JOIN transaction_splits s ON s.transaction_id = t.id
      LEFT JOIN categories c ON c.id = s.category_id
      WHERE t.deleted_at IS NULL AND t.type = 'expense' AND t.date >= ${from} AND t.date <= ${today}
      GROUP BY t.id
    `,
  );
  return rows.map((r) => ({
    date: r.date as LocalDate,
    amount: Number(r.amount),
    text: r.text,
    categoryName: r.category,
  }));
}

/** E4: phần còn nợ của từng người trong từng lần chia tiền. */
async function loadOwedItems(ex: Executor): Promise<OwedItem[]> {
  const state = await loadSharingState(ex);
  const personById = new Map(state.people.map((p) => [p.id, p]));
  const out: OwedItem[] = [];
  for (const comp of computeAllShares(state)) {
    const category = state.categories.get(comp.split.categoryId);
    const label =
      comp.share.note?.trim() ||
      comp.transaction.merchant?.trim() ||
      category?.name ||
      "Khoản chia tiền";
    for (const r of comp.result.people) {
      const person = personById.get(r.id);
      if (!person || person.archivedAt !== null || r.outstanding <= 0) continue;
      out.push({
        personId: r.id,
        personName: person.name,
        date: comp.transaction.date as LocalDate,
        label,
        outstanding: r.outstanding,
      });
    }
  }
  return out;
}

export async function buildAutomationVM(ex: Executor, today: LocalDate): Promise<AutomationVM> {
  const settings = await readAutomationSettings(ex);
  const on = settings.enabled;
  const ds = await loadDataSet(ex, today, (c) =>
    coverRanges([resolvePeriod(c, today).shape], cashflowSpan(c, today)),
  );
  const currency: Currency = ds.settings.currency;
  const fmt = (n: number) => formatMoney(n, currency);
  const core = cashflowCore(ds, today);
  const liquid = core.accountBalances.filter((a) => a.liquid);

  // C1
  const debitWarnings = on.debitWarnings
    ? accountDebitWarnings({
        accounts: liquid.map((a) => ({
          id: a.accountId,
          name: a.name,
          type: a.type,
          balance: a.balance,
        })),
        flows: futureFlows(core.input, addDays(today, 8)).map((f) => ({
          date: f.date,
          accountId: f.accountId,
          amount: f.amount,
          label: f.label,
        })),
        today,
      })
    : [];

  const dueSoon = futureFlows(core.input, addDays(today, 2))
    .filter((f) => f.amount < 0 && f.source !== "transaction")
    .map((f) => ({ date: f.date, label: f.label, amount: -f.amount, overdue: f.overdue }));

  // E3
  let fees: AutomationVM["fees"] = null;
  if (on.fees) {
    const s = feeSummary(await loadFeeCandidates(ex, today), today, currency);
    fees = s.count > 0 ? s : null;
  }

  // E4
  const debts = on.debtReminders
    ? debtReminders(await loadOwedItems(ex), today).map((r) => ({
        ...r,
        message: debtMessage(r, fmt, dm),
      }))
    : [];

  // E2
  const quickCheck: AutomationVM["quickCheck"] = on.quickCheck
    ? {
        due: quickCheckDue(settings.quickCheckLast, today),
        lastDate: settings.quickCheckLast,
        accounts: liquid
          .filter((a) => a.type !== "credit_card")
          .map((a) => ({ id: a.accountId, name: a.name, type: a.type, balance: a.balance })),
      }
    : null;

  // D5 (chỉ sổ JPY: tỷ giá yên → đồng)
  let remittance: AutomationVM["remittance"] = null;
  if (on.remitHint && currency === "JPY") {
    const [fx, remit] = await Promise.all([readFxStore(ex), readRemittanceSettings(ex)]);
    const stats = fxStats(fx.points);
    if (stats) {
      const budget = computeBudget(ds, resolvePeriod(ds, today));
      const safeAmount = safeRemittance({
        availableUntilPayday: core.available.amount,
        budgetRemaining: budget.totals.remaining,
        currency,
      });
      remittance = {
        rate: stats.latest.rate,
        avg30: stats.avg30,
        vsAvg30Pct: stats.vsAvg30Pct,
        good: isGoodRate(
          { latestRate: stats.latest.rate, vsAvg30Pct: stats.vsAvg30Pct },
          remit.alertRate,
        ),
        safeAmount,
        safeVnd: yenToVnd(safeAmount, stats.latest.rate),
      };
    }
  }

  return { today, enabled: on, debitWarnings, dueSoon, fees, debts, quickCheck, remittance };
}
