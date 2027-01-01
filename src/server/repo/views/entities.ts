/** View-model giao dịch, tài khoản, cài đặt, lựa chọn form. Lọc/tổng hợp ở SQL (BE-3). */
import type {
  AccountsVM,
  AccountVM,
  AppStatusVM,
  CategorySettingsVM,
  FormOptionsVM,
  PayScheduleEntryVM,
  PlannedItemResult,
  SettingsVM,
  TransactionListQueryData,
  TransactionListVM,
  TransactionRowVM,
} from "@/contracts";
import { isLoanAccountType } from "@/contracts/enums";
import { effectiveFromForChange, findPeriodContaining, scheduleFor } from "@/domain/budget";
import { negativeBalanceWarnings } from "@/domain/cashflow";
import { addDays, type LocalDate } from "@/domain/dates";
import { sumYen, yen } from "@/domain/money";
import { balanceEffects } from "@/domain/transactions";
import type * as s from "@/db/schema";
import { listCurrencyChanges } from "../currency";
import type { Executor } from "../executor";
import {
  accountActivity,
  categoryIdsWithSplits,
  loadFeesOf,
  loadTransactionsByIds,
  pagedTransactionIds,
  sumEffectsBefore,
} from "../transactions";
import { loadCore, type CoreData } from "./dataset";
import { filterNav, resolveFilter } from "./filter";
import {
  accountRef,
  categoryRef,
  goalRef,
  mustAccount,
  mustCategory,
  plannedRef,
  rangeVM,
} from "./refs";

// ---------------------------------------------------------------------------
// Giao dịch
// ---------------------------------------------------------------------------

export interface TxEntry {
  row: s.TransactionRow;
  splits: s.TransactionSplitRow[];
}

function signedOn(t: s.TransactionRow, accountId: string): number {
  let net = 0;
  for (const e of balanceEffects({
    type: t.type,
    amount: yen(t.amount),
    accountId: t.accountId,
    toAccountId: t.toAccountId,
  })) {
    if (e.accountId === accountId) net += e.amount;
  }
  return net;
}

/** Dựng một dòng giao dịch từ dữ liệu đã nạp (không đọc DB). */
export function transactionRowVM(
  core: Pick<CoreData, "accountById" | "categoryById" | "plannedRows" | "periods">,
  entry: TxEntry,
  fee: TxEntry | null,
  perspectiveAccountId?: string,
): TransactionRowVM {
  const t = entry.row;
  const lookup = core as CoreData;
  const splits = entry.splits.map((sp) => ({
    id: sp.id,
    category: categoryRef(mustCategory(lookup, sp.categoryId)),
    amount: yen(sp.amount),
    note: sp.note,
  }));
  const feeSplit = fee?.splits[0];
  const perspective =
    perspectiveAccountId &&
    (t.accountId === perspectiveAccountId || t.toAccountId === perspectiveAccountId)
      ? perspectiveAccountId
      : t.accountId;
  return {
    id: t.id,
    type: t.type,
    date: t.date as LocalDate,
    amount: yen(t.amount),
    signedAmount: yen(signedOn(t, perspective)),
    account: accountRef(mustAccount(lookup, t.accountId)),
    toAccount: t.toAccountId ? accountRef(mustAccount(lookup, t.toAccountId)) : null,
    merchant: t.merchant,
    note: t.note,
    splits,
    primaryCategory: splits.length === 1 ? (splits[0]?.category ?? null) : null,
    fee:
      fee && feeSplit
        ? {
            transactionId: fee.row.id,
            amount: yen(fee.row.amount),
            account: accountRef(mustAccount(lookup, fee.row.accountId)),
            category: categoryRef(mustCategory(lookup, feeSplit.categoryId)),
          }
        : null,
    feeOfTransactionId: t.feeOfTransactionId,
    matchedPlannedItemId: core.plannedRows.find((p) => p.matchedTransactionId === t.id)?.id ?? null,
    inClosedPeriod: findPeriodContaining(core.periods, t.date)?.status === "closed",
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

/** Một giao dịch theo id (2 câu lệnh: giao dịch + phí). `includeDeleted` cho kết quả gửi lại. */
export async function loadTransactionRow(
  ex: Executor,
  core: Pick<CoreData, "accountById" | "categoryById" | "plannedRows" | "periods">,
  id: string,
  opts: { includeDeleted?: boolean } = {},
): Promise<TransactionRowVM | null> {
  const [[entry], fees] = await Promise.all([
    loadTransactionsByIds(ex, [id]),
    loadFeesOf(ex, [id]),
  ]);
  if (!entry || (entry.row.deletedAt !== null && !opts.includeDeleted)) return null;
  return transactionRowVM(core, entry, fees.get(id) ?? null);
}

export async function transactionRowById(
  ex: Executor,
  today: LocalDate,
  id: string,
): Promise<TransactionRowVM | null> {
  return loadTransactionRow(ex, await loadCore(ex, today), id);
}

export async function buildTransactionListVM(
  ex: Executor,
  today: LocalDate,
  query: TransactionListQueryData,
): Promise<TransactionListVM> {
  const core = await loadCore(ex, today);
  // BE-1/D4c: "Kỳ lương" theo kỳ đã lưu hoặc lịch có hiệu lực tại ngày neo.
  const resolved = resolveFilter(core, today, query.time);
  const { range, time } = resolved;
  const filter = {
    range,
    accountId: query.accountId,
    categoryId: query.categoryId,
    type: query.type,
    q: query.q,
    asOf: today,
  };
  // Tổng số trang cần trước khi biết trang hợp lệ: đếm một lần, rồi lấy đúng trang.
  let page = Math.max(1, query.page);
  let res = await pagedTransactionIds(ex, filter, {
    limit: query.pageSize,
    offset: (page - 1) * query.pageSize,
  });
  const totalPages = Math.max(1, Math.ceil(res.totalItems / query.pageSize));
  if (page > totalPages) {
    page = totalPages;
    res = await pagedTransactionIds(ex, filter, {
      limit: query.pageSize,
      offset: (page - 1) * query.pageSize,
    });
  }
  const [entries, fees] = await Promise.all([
    loadTransactionsByIds(ex, res.ids),
    loadFeesOf(ex, res.ids),
  ]);
  const byId = new Map(entries.map((e) => [e.row.id, e]));
  const items = res.ids
    .map((id) => byId.get(id))
    .filter((e): e is TxEntry => e !== undefined)
    .map((e) => transactionRowVM(core, e, fees.get(e.row.id) ?? null, query.accountId));

  return {
    query: { ...query, time, page },
    range: rangeVM(core, range, today),
    nav: filterNav(core, resolved),
    items,
    pagination: { page, pageSize: query.pageSize, totalItems: res.totalItems, totalPages },
    totals: {
      income: yen(res.income),
      spending: yen(res.spending),
      spendingAfterToday: yen(res.spendingAfterToday),
      transferCount: res.transferCount,
    },
    dailySpending: [...new Set(items.map((i) => i.date))].map((date) => ({
      date,
      amount: yen(res.spendingByDay.get(date) ?? 0),
    })),
    options: formOptions(core),
  };
}

// ---------------------------------------------------------------------------
// Tài khoản
// ---------------------------------------------------------------------------

/** Số dư (SUM ở SQL), số giao dịch, ngày gần nhất: không nạp giao dịch. */
export async function accountVMs(
  ex: Executor,
  core: Pick<CoreData, "accounts" | "plannedRows">,
  today: LocalDate,
): Promise<AccountVM[]> {
  const [effects, activity] = await Promise.all([
    sumEffectsBefore(ex, addDays(today, 1)),
    accountActivity(ex),
  ]);
  return core.accounts.map((a) => {
    const act = activity.get(a.id);
    const planned = core.plannedRows.filter((p) => p.accountId === a.id);
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      balance: yen(a.openingBalance + (effects.get(a.id) ?? 0)),
      openingBalance: yen(a.openingBalance),
      openingDate: a.openingDate as LocalDate,
      includeInCashflow: a.includeInCashflow,
      sortOrder: a.sortOrder,
      archived: a.archivedAt !== null,
      archivedAt: a.archivedAt,
      hasHistory: (act?.allCount ?? 0) > 0 || planned.length > 0,
      transactionCount: act?.liveCount ?? 0,
      pendingPlannedCount: planned.filter((p) => p.status === "planned").length,
      lastActivityDate: act?.lastDate ?? null,
    };
  });
}

export async function buildAccountsVM(ex: Executor, today: LocalDate): Promise<AccountsVM> {
  const core = await loadCore(ex, today);
  // D27: tài khoản vay/nợ có trang riêng (Vay & nợ), không nằm trong danh sách/tổng tài khoản.
  const accounts = (await accountVMs(ex, core, today)).filter((a) => !isLoanAccountType(a.type));
  const active = accounts.filter((a) => !a.archived);
  return {
    asOf: today,
    accounts,
    warnings: negativeBalanceWarnings(accounts, core.settings.currency),
    totals: {
      liquid: sumYen(active.filter((a) => a.includeInCashflow).map((a) => a.balance)),
      creditCardDebt: sumYen(
        active.filter((a) => a.type === "credit_card" && a.balance < 0).map((a) => yen(-a.balance)),
      ),
      net: sumYen(active.map((a) => a.balance)),
    },
  };
}

// ---------------------------------------------------------------------------
// Danh mục, cài đặt, lựa chọn form
// ---------------------------------------------------------------------------

export function categorySettingsVM(
  core: CoreData,
  c: s.CategoryRow,
  categoriesWithSplits: ReadonlySet<string>,
): CategorySettingsVM {
  const goal = c.rolloverGoalId ? core.goalById.get(c.rolloverGoalId) : undefined;
  const used =
    categoriesWithSplits.has(c.id) ||
    core.allocations.some((a) => a.categoryId === c.id) ||
    core.movements.some((m) => m.fromCategoryId === c.id || m.toCategoryId === c.id) ||
    core.plannedRows.some((p) => p.categoryId === c.id) ||
    core.snapshots.some((x) => x.categoryId === c.id);
  return {
    ...categoryRef(c),
    rolloverPolicy: c.rolloverPolicy,
    rolloverGoal: goal ? goalRef(goal) : null,
    defaultLimit: c.defaultLimit === null ? null : yen(c.defaultLimit),
    sortOrder: c.sortOrder,
    archivedAt: c.archivedAt,
    hasHistory: used,
  };
}

export async function loadCategorySettingsVM(
  ex: Executor,
  today: LocalDate,
  id: string,
): Promise<CategorySettingsVM | null> {
  const [core, withSplits] = await Promise.all([loadCore(ex, today), categoryIdsWithSplits(ex)]);
  const row = core.categoryById.get(id);
  return row ? categorySettingsVM(core, row, withSplits) : null;
}

export function formOptions(
  ds: Pick<CoreData, "accounts" | "categories" | "goals">,
): FormOptionsVM {
  return {
    // D27: tài khoản vay/nợ chỉ ghi qua trang Vay & nợ, không hiện trong ô chọn chung.
    accounts: ds.accounts.filter((a) => !isLoanAccountType(a.type)).map(accountRef),
    categories: ds.categories.map(categoryRef),
    goals: ds.goals.filter((g) => g.archivedAt === null).map(goalRef),
  };
}

export function settingsBlock(ds: Pick<CoreData, "settings">): SettingsVM["settings"] {
  return {
    payDay: ds.settings.payDay,
    budgetMode: ds.settings.budgetMode,
    reserveAmount: yen(ds.settings.reserveAmount),
    forecastExtraDays: ds.settings.forecastExtraDays,
    paydayEarly: ds.settings.paydayEarly,
    currency: ds.settings.currency,
    onboardingCompleted: ds.settings.onboardingCompleted,
  };
}

export async function buildSettingsVM(
  ex: Executor,
  today: LocalDate,
  owner: { email: string; name: string | null },
): Promise<SettingsVM> {
  const [ds, withSplits, changes] = await Promise.all([
    loadCore(ex, today),
    categoryIdsWithSplits(ex),
    listCurrencyChanges(ex),
  ]);
  const history: PayScheduleEntryVM[] = [...ds.scheduleRows]
    .sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))
    .map((h) => ({
      payDay: h.payDay,
      budgetMode: h.budgetMode,
      effectiveFrom: h.effectiveFrom as LocalDate,
      createdAt: h.createdAt,
    }));
  const active = scheduleFor(ds.schedules, today);
  const currentRow = ds.scheduleRows.find((h) => h.effectiveFrom === active.effectiveFrom);
  const current: PayScheduleEntryVM = {
    payDay: active.payDay,
    budgetMode: active.budgetMode,
    effectiveFrom: active.effectiveFrom,
    createdAt: currentRow?.createdAt ?? ds.settings.createdAt ?? 0,
  };
  const nextEffectiveFrom = effectiveFromForChange(
    ds.periods.map((p) => ({ endExclusive: p.endExclusive as LocalDate })),
    { payDay: ds.settings.payDay, budgetMode: ds.settings.budgetMode },
    today,
  );
  return {
    owner,
    settings: settingsBlock(ds),
    schedule: { current, history, nextEffectiveFrom },
    currencyChanges: changes.map(
      ({ id, createdAt, fromCurrency, toCurrency, mode, rateNum, rateDen }) => ({
        id,
        createdAt,
        from: fromCurrency,
        to: toCurrency,
        mode,
        rateNum,
        rateDen,
      }),
    ),
    categories: ds.categories.map((c) => categorySettingsVM(ds, c, withSplits)),
    goals: ds.goals.filter((g) => g.archivedAt === null).map(goalRef),
  };
}

export function buildAppStatusVM(ds: Pick<CoreData, "settings">, today: LocalDate): AppStatusVM {
  return {
    onboardingCompleted: ds.settings.onboardingCompleted,
    currency: ds.settings.currency,
    moneyEpoch: ds.settings.moneyEpoch,
    today,
  };
}

export function plannedItemResult(
  ds: Pick<CoreData, "plannedRows" | "accountById" | "categoryById">,
  id: string,
  today: LocalDate,
): PlannedItemResult["plannedItem"] {
  const row = ds.plannedRows.find((p) => p.id === id);
  if (!row) throw new Error(`Thiếu khoản kế hoạch ${id}`);
  return {
    ...plannedRef(ds as CoreData, row, today),
    status: row.status,
    matchedTransactionId: row.matchedTransactionId,
  };
}
