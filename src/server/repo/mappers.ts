/** Chuyển hàng DB sang kiểu domain (kiểm tra lại tiền/ngày khi đọc). */
import { asLocalDate, type LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import type { BudgetCategory, BudgetMovement, BaseMovementKind } from "@/domain/budget";
import type { CashflowAccount, PlannedFlow } from "@/domain/cashflow";
import type { LedgerTransaction } from "@/domain/transactions";
import type * as s from "@/db/schema";

export const toLocalDate = (value: string): LocalDate => asLocalDate(value);

export function toCashflowAccount(row: s.AccountRow): CashflowAccount {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    includeInCashflow: row.includeInCashflow,
    archived: row.archivedAt !== null,
    openingBalance: yen(row.openingBalance),
    openingDate: toLocalDate(row.openingDate),
  };
}

export function toBudgetCategory(row: s.CategoryRow): BudgetCategory {
  return {
    id: row.id,
    name: row.name,
    archived: row.archivedAt !== null,
    sortOrder: row.sortOrder,
    rolloverPolicy: row.rolloverPolicy,
    rolloverGoalId: row.rolloverGoalId,
  };
}

export function toLedgerTransaction(
  row: s.TransactionRow,
  splits: readonly s.TransactionSplitRow[],
): LedgerTransaction {
  return {
    id: row.id,
    type: row.type,
    date: toLocalDate(row.date),
    amount: yen(row.amount),
    accountId: row.accountId,
    toAccountId: row.toAccountId,
    feeOfTransactionId: row.feeOfTransactionId,
    splits: [...splits]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((sp) => ({ categoryId: sp.categoryId, amount: yen(sp.amount), note: sp.note })),
  };
}

export function toPlannedFlow(row: s.PlannedItemRow): PlannedFlow {
  return {
    id: row.id,
    date: toLocalDate(row.date),
    direction: row.direction,
    amount: yen(row.amount),
    accountId: row.accountId,
    categoryId: row.categoryId,
    label: row.label,
    confirmed: row.confirmed,
    status: row.status,
  };
}

export function toBudgetMovement(
  row: s.BudgetMovementRow,
  reversedKind: BaseMovementKind | null = null,
): BudgetMovement {
  return {
    id: row.id,
    kind: row.kind,
    fromPeriodId: row.fromPeriodId,
    fromCategoryId: row.fromCategoryId,
    toPeriodId: row.toPeriodId,
    toCategoryId: row.toCategoryId,
    toGoalId: row.toGoalId,
    fromGoalId: row.fromGoalId,
    amount: yen(row.amount),
    reason: row.reason,
    reversesMovementId: row.reversesMovementId,
    reversedKind,
    createdAt: row.createdAt,
  };
}
