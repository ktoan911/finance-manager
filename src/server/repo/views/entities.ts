/** View-model giao dịch, tài khoản, cài đặt, lựa chọn form. */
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
import { defaultTimeFilter, resolveTimeFilter } from "@/contracts";
import { effectiveFromForChange, findPeriodContaining, scheduleFor } from "@/domain/budget";
import { maxDate, rangeContains, type LocalDate } from "@/domain/dates";
import { sumYen, yen } from "@/domain/money";
import { accountBalances, balanceEffects } from "@/domain/transactions";
import type * as s from "@/db/schema";
import type { DataSet } from "./dataset";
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

export function transactionRowVM(
  ds: DataSet,
  t: s.TransactionRow,
  perspectiveAccountId?: string,
): TransactionRowVM {
  const splits = (ds.splitsByTx.get(t.id) ?? []).map((sp) => ({
    id: sp.id,
    category: categoryRef(mustCategory(ds, sp.categoryId)),
    amount: yen(sp.amount),
    note: sp.note,
  }));
  const feeTx =
    t.type === "transfer"
      ? ds.transactionRows.find((x) => x.feeOfTransactionId === t.id && x.deletedAt === null)
      : undefined;
  const feeSplit = feeTx ? ds.splitsByTx.get(feeTx.id)?.[0] : undefined;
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
    account: accountRef(mustAccount(ds, t.accountId)),
    toAccount: t.toAccountId ? accountRef(mustAccount(ds, t.toAccountId)) : null,
    merchant: t.merchant,
    note: t.note,
    splits,
    primaryCategory: splits.length === 1 ? (splits[0]?.category ?? null) : null,
    fee:
      feeTx && feeSplit
        ? {
            transactionId: feeTx.id,
            amount: yen(feeTx.amount),
            account: accountRef(mustAccount(ds, feeTx.accountId)),
            category: categoryRef(mustCategory(ds, feeSplit.categoryId)),
          }
        : null,
    feeOfTransactionId: t.feeOfTransactionId,
    matchedPlannedItemId: ds.plannedRows.find((p) => p.matchedTransactionId === t.id)?.id ?? null,
    inClosedPeriod: findPeriodContaining(ds.periods, t.date)?.status === "closed",
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

export function transactionRowById(ds: DataSet, id: string): TransactionRowVM | null {
  const t = ds.transactionRows.find((x) => x.id === id && x.deletedAt === null);
  return t ? transactionRowVM(ds, t) : null;
}

export function buildTransactionListVM(
  ds: DataSet,
  today: LocalDate,
  query: TransactionListQueryData,
): TransactionListVM {
  const time = query.time ?? defaultTimeFilter(today, ds.settings.budgetMode);
  const range = resolveTimeFilter(time, { payDay: ds.settings.payDay });
  const q = query.q?.trim().toLocaleLowerCase("vi");
  const matching = ds.transactionRows
    .filter((t) => t.deletedAt === null && rangeContains(range, t.date as LocalDate))
    .filter(
      (t) =>
        !query.accountId || t.accountId === query.accountId || t.toAccountId === query.accountId,
    )
    .filter((t) => !query.type || t.type === query.type)
    .filter(
      (t) =>
        !query.categoryId ||
        (ds.splitsByTx.get(t.id) ?? []).some((sp) => sp.categoryId === query.categoryId),
    )
    .filter((t) => !q || `${t.merchant ?? ""} ${t.note ?? ""}`.toLocaleLowerCase("vi").includes(q))
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : b.createdAt - a.createdAt));

  const totalItems = matching.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / query.pageSize));
  const page = Math.min(query.page, totalPages);
  const items = matching
    .slice((page - 1) * query.pageSize, page * query.pageSize)
    .map((t) => transactionRowVM(ds, t, query.accountId));

  let income = 0;
  let spending = 0;
  for (const t of matching) {
    if (t.type === "income") income += t.amount;
    // Chi tiêu = Σ dòng tách expense − Σ dòng tách refund (D5); lọc danh mục thì chỉ tính dòng đó.
    if (t.type === "expense" || t.type === "refund") {
      const sign = t.type === "expense" ? 1 : -1;
      for (const sp of ds.splitsByTx.get(t.id) ?? []) {
        if (!query.categoryId || sp.categoryId === query.categoryId) spending += sign * sp.amount;
      }
    }
  }
  return {
    query: { ...query, time, page },
    range: rangeVM(ds, range, today),
    items,
    pagination: { page, pageSize: query.pageSize, totalItems, totalPages },
    totals: {
      income: yen(income),
      spending: yen(spending),
      transferCount: matching.filter((t) => t.type === "transfer").length,
    },
    options: formOptions(ds),
  };
}

// ---------------------------------------------------------------------------
// Tài khoản
// ---------------------------------------------------------------------------

export function accountVMs(ds: DataSet, today: LocalDate): AccountVM[] {
  const balances = accountBalances(ds.cashflowAccounts, ds.ledger, today);
  return ds.accounts.map((a) => {
    const all = ds.transactionRows.filter((t) => t.accountId === a.id || t.toAccountId === a.id);
    const live = all.filter((t) => t.deletedAt === null);
    const last = live.reduce<LocalDate | null>(
      (m, t) => (m === null ? (t.date as LocalDate) : maxDate(m, t.date as LocalDate)),
      null,
    );
    const planned = ds.plannedRows.filter((p) => p.accountId === a.id);
    return {
      id: a.id,
      name: a.name,
      type: a.type,
      balance: balances.get(a.id) ?? yen(a.openingBalance),
      openingBalance: yen(a.openingBalance),
      openingDate: a.openingDate as LocalDate,
      includeInCashflow: a.includeInCashflow,
      sortOrder: a.sortOrder,
      archived: a.archivedAt !== null,
      archivedAt: a.archivedAt,
      hasHistory: all.length > 0 || planned.length > 0,
      transactionCount: live.length,
      pendingPlannedCount: planned.filter((p) => p.status === "planned").length,
      lastActivityDate: last,
    };
  });
}

export function buildAccountsVM(ds: DataSet, today: LocalDate): AccountsVM {
  const accounts = accountVMs(ds, today);
  const active = accounts.filter((a) => !a.archived);
  return {
    asOf: today,
    accounts,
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

export function categorySettingsVM(ds: DataSet, c: s.CategoryRow): CategorySettingsVM {
  const goal = c.rolloverGoalId ? ds.goalById.get(c.rolloverGoalId) : undefined;
  const used =
    [...ds.splitsByTx.values()].some((list) => list.some((sp) => sp.categoryId === c.id)) ||
    ds.allocations.some((a) => a.categoryId === c.id) ||
    ds.movements.some((m) => m.fromCategoryId === c.id || m.toCategoryId === c.id) ||
    ds.plannedRows.some((p) => p.categoryId === c.id) ||
    ds.snapshotCategoryIds.has(c.id);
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

export function formOptions(ds: DataSet): FormOptionsVM {
  return {
    accounts: ds.accounts.map(accountRef),
    categories: ds.categories.map(categoryRef),
    goals: ds.goals.filter((g) => g.archivedAt === null).map(goalRef),
  };
}

export function settingsBlock(ds: DataSet): SettingsVM["settings"] {
  return {
    payDay: ds.settings.payDay,
    budgetMode: ds.settings.budgetMode,
    reserveAmount: yen(ds.settings.reserveAmount),
    forecastExtraDays: ds.settings.forecastExtraDays,
    onboardingCompleted: ds.settings.onboardingCompleted,
  };
}

export function buildSettingsVM(
  ds: DataSet,
  today: LocalDate,
  owner: { email: string; name: string | null },
): SettingsVM {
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
    categories: ds.categories.map((c) => categorySettingsVM(ds, c)),
    goals: ds.goals.filter((g) => g.archivedAt === null).map(goalRef),
  };
}

export function buildAppStatusVM(ds: DataSet, today: LocalDate): AppStatusVM {
  return { onboardingCompleted: ds.settings.onboardingCompleted, today };
}

export function plannedItemResult(
  ds: DataSet,
  id: string,
  today: LocalDate,
): PlannedItemResult["plannedItem"] {
  const row = ds.plannedRows.find((p) => p.id === id);
  if (!row) throw new Error(`Thiếu khoản kế hoạch ${id}`);
  return {
    ...plannedRef(ds, row, today),
    status: row.status,
    matchedTransactionId: row.matchedTransactionId,
  };
}
