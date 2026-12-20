/**
 * D52: dựng dữ liệu cho bộ tính "khi nào nên gửi tiền về nhà" từ sổ: tỷ giá đã lưu (kể cả lịch sử
 * 6 tháng tải bù), các lần gửi (danh mục gửi tiền), thu/chi theo tháng, tiền khả dụng tới kỳ lương,
 * ngân sách còn lại, khoản phải trả sắp tới và kế hoạch gửi người dùng đặt.
 */
import { sql } from "drizzle-orm";
import { futureFlows } from "@/domain/cashflow";
import { addDays, type LocalDate } from "@/domain/dates";
import { formatMoney } from "@/domain/money";
import { adviseRemittance, type MonthFlow, type RemitAdvice } from "@/domain/remittance/advisor";
import type { Executor } from "./executor";
import { savingsAvailable } from "./savings-pool";
import {
  expenseCategories,
  readFxStore,
  readRemittanceSettings,
  remittanceCategoryIds,
} from "./tools";
import {
  cashflowCore,
  cashflowSpan,
  computeBudget,
  coverRanges,
  loadDataSet,
  resolvePeriod,
} from "./views";

export async function buildRemitAdvice(
  ex: Executor,
  today: LocalDate,
): Promise<RemitAdvice | null> {
  const [settings, categories, fx] = await Promise.all([
    readRemittanceSettings(ex),
    expenseCategories(ex),
    readFxStore(ex),
  ]);
  const ds = await loadDataSet(ex, today, (c) =>
    coverRanges([resolvePeriod(c, today).shape], cashflowSpan(c, today)),
  );
  // Tỷ giá ở đây là yên → đồng; sổ đơn vị khác thì không áp dụng.
  if (ds.settings.currency !== "JPY") return null;

  const ids = remittanceCategoryIds(settings, categories);
  const idList =
    ids.length > 0
      ? sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )
      : sql`''`;

  const sendRows = await ex.all<{ date: string; amount: number }>(sql`
    SELECT t.date AS date, SUM(CASE WHEN t.type = 'expense' THEN s.amount ELSE -s.amount END) AS amount
    FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
    WHERE t.deleted_at IS NULL AND t.type IN ('expense', 'refund')
      AND s.category_id IN (${idList}) AND t.date >= ${addDays(today, -400)} AND t.date <= ${today}
    GROUP BY t.id ORDER BY t.date
  `);

  const from = `${addDays(`${today.slice(0, 7)}-01` as LocalDate, -200).slice(0, 7)}-01`;
  const monthRows = await ex.all<{
    month: string;
    income: number;
    expense: number;
    remit: number;
  }>(sql`
    SELECT substr(t.date, 1, 7) AS month,
      SUM(CASE WHEN t.type = 'income' THEN s.amount ELSE 0 END) AS income,
      SUM(CASE WHEN s.category_id IN (${idList}) THEN 0
               WHEN t.type = 'expense' THEN s.amount
               WHEN t.type = 'refund' THEN -s.amount ELSE 0 END) AS expense,
      SUM(CASE WHEN s.category_id NOT IN (${idList}) THEN 0
               WHEN t.type = 'expense' THEN s.amount
               WHEN t.type = 'refund' THEN -s.amount ELSE 0 END) AS remit
    FROM transaction_splits s JOIN transactions t ON t.id = s.transaction_id
    WHERE t.deleted_at IS NULL AND t.type IN ('income', 'expense', 'refund')
      AND t.date >= ${from} AND t.date <= ${today}
    GROUP BY month ORDER BY month
  `);
  const months: MonthFlow[] = monthRows.map((r) => ({
    month: r.month,
    income: Number(r.income),
    expense: Number(r.expense),
    remit: Number(r.remit),
  }));

  const core = cashflowCore(ds, today);
  const budget = computeBudget(ds, resolvePeriod(ds, today));
  const upcoming = futureFlows(core.input, core.horizonEndExclusive)
    .filter((f) => f.amount < 0 && f.source !== "transaction")
    .map((f) => ({ date: f.date, label: f.label, amount: -f.amount }));

  return adviseRemittance(
    {
      today,
      fx: fx.points,
      sends: sendRows
        .map((r) => ({ date: r.date as LocalDate, amount: Number(r.amount) }))
        .filter((s) => s.amount > 0),
      months,
      availableUntilPayday: core.available.amount,
      budgetRemaining: budget.totals.remaining,
      freeSavings: await savingsAvailable(ex, today),
      nextPayday: core.nextPayday,
      upcoming,
      plan: settings.plan,
      alertRate: settings.alertRate,
    },
    (n) => formatMoney(n, "JPY"),
  );
}
