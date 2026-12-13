import "server-only";
/**
 * TODO(backend): toàn bộ file này là dữ liệu giả cho query/action stub (dựng từ fixture).
 * Backend thay phần thân các query/action bằng repo DB thật rồi xóa file này.
 */
import type {
  AccountVM,
  BudgetEffectVM,
  BudgetMovementResult,
  CategorySettingsVM,
  CreateAccountData,
  CreateCategoryData,
  CreatePlannedItemData,
  CreateTransactionData,
  CreateTransferData,
  MovementKind,
  PlannedItemResult,
  TransactionRowVM,
  UpdateTransactionData,
  UpdateTransferData,
  Warning,
} from "@/contracts";
import { defaultIncludeInCashflow, UNASSIGNED_LABEL } from "@/contracts";
import { diffDays, type LocalDate } from "@/domain/dates";
import { yen, ZERO_YEN, type Yen } from "@/domain/money";
import {
  buildFixture,
  fixtureAccountRef,
  fixtureBudgetPeriodVM,
  fixtureCategoryRef,
  fixtureMovementVM,
  type Fixture,
} from "@/fixtures";
import { getToday } from "./clock";

export function getStubFixture(): Fixture {
  return buildFixture(getToday());
}

export const stubId = (prefix: string) => `${prefix}_${crypto.randomUUID()}`;

export function stubTransactionRow(
  fx: Fixture,
  data: CreateTransactionData | UpdateTransactionData,
  id: string,
): TransactionRowVM {
  const now = Date.now();
  const account = fixtureAccountRef(fx, data.accountId);
  const splits =
    data.type === "adjustment"
      ? []
      : data.splits.map((s, i) => ({
          id: `${id}_split_${i + 1}`,
          category: fixtureCategoryRef(fx, s.categoryId),
          amount: s.amount,
          note: s.note ?? null,
        }));
  const signed = data.type === "expense" ? -data.amount : data.amount;
  return {
    id,
    type: data.type,
    date: data.date,
    amount: data.amount,
    signedAmount: yen(signed),
    account,
    toAccount: null,
    merchant: data.type === "adjustment" ? null : (data.merchant ?? null),
    note: data.note ?? null,
    splits,
    primaryCategory: splits.length === 1 ? (splits[0]?.category ?? null) : null,
    fee: null,
    feeOfTransactionId: null,
    matchedPlannedItemId: "plannedItemId" in data ? (data.plannedItemId ?? null) : null,
    inClosedPeriod: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function stubTransferRow(
  fx: Fixture,
  data: CreateTransferData | UpdateTransferData,
  id: string,
): TransactionRowVM {
  const now = Date.now();
  const fee = data.fee
    ? {
        transactionId: `${id}_fee`,
        amount: data.fee.amount,
        account: fixtureAccountRef(fx, data.fee.accountId ?? data.fromAccountId),
        category: fixtureCategoryRef(fx, data.fee.categoryId),
      }
    : null;
  return {
    id,
    type: "transfer",
    date: data.date,
    amount: data.amount,
    signedAmount: yen(-data.amount),
    account: fixtureAccountRef(fx, data.fromAccountId),
    toAccount: fixtureAccountRef(fx, data.toAccountId),
    merchant: null,
    note: data.note ?? null,
    splits: [],
    primaryCategory: null,
    fee,
    feeOfTransactionId: null,
    matchedPlannedItemId: "plannedItemId" in data ? (data.plannedItemId ?? null) : null,
    inClosedPeriod: false,
    createdAt: now,
    updatedAt: now,
  };
}

export function stubAccount(data: CreateAccountData, id: string): AccountVM {
  return {
    id,
    name: data.name,
    type: data.type,
    balance: data.openingBalance,
    openingBalance: data.openingBalance,
    openingDate: data.openingDate,
    includeInCashflow: data.includeInCashflow ?? defaultIncludeInCashflow(data.type),
    sortOrder: 99,
    archived: false,
    archivedAt: null,
    hasHistory: false,
    transactionCount: 0,
    pendingPlannedCount: 0,
    lastActivityDate: null,
  };
}

export function stubCategory(
  fx: Fixture,
  data: CreateCategoryData,
  id: string,
): CategorySettingsVM {
  const goal = data.rolloverGoalId ? fx.goals.find((g) => g.id === data.rolloverGoalId) : undefined;
  return {
    id,
    name: data.name,
    kind: data.kind,
    spendingGroup: data.spendingGroup ?? null,
    archived: false,
    rolloverPolicy: data.rolloverPolicy,
    rolloverGoal: goal ? { id: goal.id, name: goal.name } : null,
    defaultLimit: data.defaultLimit ?? null,
    sortOrder: 99,
    archivedAt: null,
    hasHistory: false,
  };
}

export function stubPlannedItem(
  fx: Fixture,
  data: CreatePlannedItemData,
  id: string,
): PlannedItemResult["plannedItem"] {
  return {
    id,
    date: data.date,
    label: data.label,
    direction: data.direction,
    amount: data.amount,
    account: fixtureAccountRef(fx, data.accountId),
    category: data.categoryId ? fixtureCategoryRef(fx, data.categoryId) : null,
    confirmed: data.confirmed,
    overdue: data.date < fx.today,
    daysFromToday: diffDays(fx.today, data.date),
    status: "planned",
    matchedTransactionId: null,
  };
}

/** `remaining` hiện tại của (kỳ chứa `periodStart`, danh mục) theo fixture (kỳ chưa tạo → theo mặc định). */
function stubRemaining(fx: Fixture, periodStart: LocalDate, categoryId: string | null) {
  const vm = fixtureBudgetPeriodVM(fx, periodStart);
  const amounts =
    categoryId === null ? vm.unassigned : vm.lines.find((l) => l.category.id === categoryId);
  return { remaining: amounts?.remaining ?? ZERO_YEN, projectedFromDefaults: vm.isPreview };
}

function effect(
  fx: Fixture,
  periodStart: LocalDate,
  categoryId: string | null,
  delta: number,
): BudgetEffectVM {
  const { remaining, projectedFromDefaults } = stubRemaining(fx, periodStart, categoryId);
  return {
    periodStart,
    categoryId,
    categoryName: categoryId ? fixtureCategoryRef(fx, categoryId).name : UNASSIGNED_LABEL,
    remainingBefore: remaining,
    remainingAfter: yen(remaining + delta),
    projectedFromDefaults,
  };
}

export interface StubMovementSpec {
  kind: MovementKind;
  amount: Yen;
  reason: string;
  from: { periodStart: LocalDate; categoryId: string | null } | null;
  to: { periodStart: LocalDate; categoryId: string | null } | null;
  dryRun: boolean;
}

/** Movement giả + các effect trước/sau và cảnh báo khi nguồn âm (D6). */
export function stubMovementResult(
  fx: Fixture,
  spec: StubMovementSpec,
): { data: BudgetMovementResult; warnings: Warning[] } {
  const effects: BudgetEffectVM[] = [];
  if (spec.from)
    effects.push(effect(fx, spec.from.periodStart, spec.from.categoryId, -spec.amount));
  if (spec.to) effects.push(effect(fx, spec.to.periodStart, spec.to.categoryId, spec.amount));

  const warnings: Warning[] = [];
  const source = spec.from ? effects[0] : undefined;
  if (source && source.remainingAfter < 0) {
    warnings.push({
      code: spec.kind === "advance" ? "SOURCE_PERIOD_NEGATIVE" : "SOURCE_CATEGORY_NEGATIVE",
      message: `${source.categoryName} ở kỳ nguồn sẽ còn ${source.remainingAfter} yên`,
      details: {
        periodStart: source.periodStart,
        categoryId: source.categoryId,
        remainingAfter: source.remainingAfter,
      },
    });
  }

  const periodId = (start: LocalDate) =>
    fx.budgetPeriods.find((p) => p.start <= start && start < p.endExclusive)?.id ?? null;
  const movement = spec.dryRun
    ? null
    : fixtureMovementVM(fx, {
        id: stubId("mv"),
        kind: spec.kind,
        fromPeriodId: spec.from ? periodId(spec.from.periodStart) : null,
        fromCategoryId: spec.from?.categoryId ?? null,
        toPeriodId: spec.to ? periodId(spec.to.periodStart) : null,
        toCategoryId: spec.to?.categoryId ?? null,
        toGoalId: null,
        amount: spec.amount,
        reason: spec.reason,
        idempotencyKey: crypto.randomUUID(),
        reversesMovementId: null,
        createdAt: Date.now(),
      });
  return { data: { movement, effects }, warnings };
}
