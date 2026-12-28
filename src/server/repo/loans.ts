/**
 * Cho vay / đang nợ (D27): ghi (tạo khoản, ghi trả, tất toán, sửa, lưu trữ) và dựng view-model.
 *
 * - Một khoản = tài khoản `loan_receivable`/`loan_payable` + dòng `loans`. Đưa/nhận tiền vay và trả
 *   là chuyển nội bộ qua `transactionsRepo.createTransaction` (cùng kiểm D5, cờ kỳ đã chốt).
 * - Số còn lại, trạng thái, lần đến hạn tính khi đọc (`src/domain/loans`).
 * - Gọi phần ghi trong `withMoneyWriteTransaction` (D23). Không `server-only` để test dùng được.
 */
import { and, eq, inArray, isNull, or } from "drizzle-orm";
import { isLoanAccountType } from "@/contracts/enums";
import type {
  CreateLoanData,
  LoanCounterpartyGroupVM,
  LoanCounterpartyVM,
  LoanDetailVM,
  LoanDirection,
  LoanDueVM,
  LoanEntryVM,
  LoansVM,
  LoanRemindersVM,
  LoanRepaymentsDueVM,
  LoanVM,
  RecordLoanPaymentData,
  SettleLoanData,
  UpdateLoanData,
  WriteOffLoanData,
} from "@/contracts/loans";
import { LOAN_LABEL_MAX, LOAN_REMINDER_DAYS, LOAN_UPCOMING_DAYS } from "@/contracts/loans";
import type { AccountRef } from "@/contracts";
import type { PersonRef } from "@/contracts/wave3/sharing";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import * as l from "@/db/loans-schema";
import { addDays, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { loanDues, summarizeLoanLedger, type LoanLedger, type LoanTerms } from "@/domain/loans";
import { formatMoney, sumYen, yen, type Currency, type Yen } from "@/domain/money";
import type { Executor } from "./executor";
import { createPerson } from "./sharing";
import { flagClosedPeriodsForDates } from "./review-flags";
import { createTransaction, deleteTransaction } from "./transactions";

// ---------------------------------------------------------------------------
// Nạp trạng thái
// ---------------------------------------------------------------------------

interface LoanState {
  today: LocalDate;
  loans: l.LoanRow[];
  accountById: Map<string, s.AccountRow>;
  personById: Map<string, w3.PersonRow>;
  txByAccount: Map<string, s.TransactionRow[]>;
}

async function loadTransactionsOf(
  ex: Executor,
  accountIds: readonly string[],
): Promise<Map<string, s.TransactionRow[]>> {
  const out = new Map<string, s.TransactionRow[]>();
  for (let i = 0; i < accountIds.length; i += 400) {
    const ids = accountIds.slice(i, i + 400);
    const rows = await ex
      .select()
      .from(s.transactions)
      .where(
        and(
          isNull(s.transactions.deletedAt),
          or(inArray(s.transactions.accountId, ids), inArray(s.transactions.toAccountId, ids)),
        ),
      );
    for (const row of rows) {
      for (const id of [row.accountId, row.toAccountId]) {
        if (id && ids.includes(id)) {
          const list = out.get(id) ?? [];
          list.push(row);
          out.set(id, list);
        }
      }
    }
  }
  return out;
}

async function loadState(ex: Executor, today: LocalDate, onlyLoanId?: string): Promise<LoanState> {
  const [loans, accounts, people] = await Promise.all([
    onlyLoanId
      ? ex.select().from(l.loans).where(eq(l.loans.id, onlyLoanId))
      : ex.select().from(l.loans).where(isNull(l.loans.deletedAt)),
    ex.select().from(s.accounts),
    ex.select().from(w3.people),
  ]);
  return {
    today,
    loans,
    accountById: new Map(accounts.map((a) => [a.id, a])),
    personById: new Map(people.map((p) => [p.id, p])),
    txByAccount: await loadTransactionsOf(
      ex,
      loans.map((x) => x.accountId),
    ),
  };
}

// ---------------------------------------------------------------------------
// Tính một khoản
// ---------------------------------------------------------------------------

const accountRef = (a: s.AccountRow): AccountRef => ({
  id: a.id,
  name: a.name,
  type: a.type,
  archived: a.archivedAt !== null,
});
const personRef = (p: w3.PersonRow): PersonRef => ({
  id: p.id,
  name: p.name,
  archived: p.archivedAt !== null,
});

export const directionOfAccount = (type: s.AccountRow["type"]): LoanDirection =>
  type === "loan_receivable" ? "lent" : "borrowed";

function mustAccount(state: LoanState, id: string): s.AccountRow {
  const a = state.accountById.get(id);
  if (!a) throw new Error(`Thiếu tài khoản ${id}`);
  return a;
}

function counterpartyVM(state: LoanState, row: l.LoanRow): LoanCounterpartyVM {
  if (row.personId) {
    const p = state.personById.get(row.personId);
    if (p) return { kind: "person", person: personRef(p), name: p.name };
  }
  return { kind: "organization", person: null, name: row.counterpartyName ?? "?" };
}

function termsOf(row: l.LoanRow, ledger: LoanLedger): LoanTerms {
  return {
    principal: ledger.principal,
    // Phần đã xóa nợ/được miễn cũng không còn đến hạn.
    repaid: ledger.repaid + ledger.writtenOff,
    dueDate: (row.dueDate as LocalDate | null) ?? null,
    installment:
      row.installmentAmount !== null && row.installmentFirstDate && row.installmentIntervalMonths
        ? {
            amount: row.installmentAmount,
            firstDueDate: row.installmentFirstDate as LocalDate,
            intervalMonths: row.installmentIntervalMonths,
          }
        : null,
  };
}

interface ComputedLoan {
  row: l.LoanRow;
  account: s.AccountRow;
  ledger: LoanLedger;
  terms: LoanTerms;
  vm: LoanVM;
}

function dueVMs(c: Pick<ComputedLoan, "row" | "terms" | "vm">, list: ReturnType<typeof loanDues>) {
  return list.map((d): LoanDueVM => ({
    loanId: c.row.id,
    direction: c.vm.direction,
    label: c.vm.label,
    counterpartyName: c.vm.counterparty.name,
    date: d.date,
    amount: d.amount,
    overdue: d.overdue,
    installmentNo: d.installmentNo,
    accountId: c.row.settlementAccountId,
  }));
}

/** Lần đến hạn của một khoản có ngày < `endExclusive` (quá hạn luôn gồm). Khoản lưu trữ: không có. */
function duesOf(c: ComputedLoan, today: LocalDate, endExclusive: LocalDate, maxCount?: number) {
  if (c.vm.archived) return [];
  return dueVMs(c, loanDues(c.terms, { today, endExclusive, maxCount }));
}

function computeLoan(state: LoanState, row: l.LoanRow): ComputedLoan {
  const account = mustAccount(state, row.accountId);
  const direction = directionOfAccount(account.type);
  const ledger = summarizeLoanLedger({
    direction,
    accountId: account.id,
    openingBalance: account.openingBalance,
    openingDate: account.openingDate as LocalDate,
    transactions: (state.txByAccount.get(account.id) ?? []).map((t) => ({
      id: t.id,
      type: t.type,
      date: t.date as LocalDate,
      amount: t.amount,
      accountId: t.accountId,
      toAccountId: t.toAccountId,
      note: t.note,
    })),
  });
  const terms = termsOf(row, ledger);
  const archived = row.archivedAt !== null || row.deletedAt !== null;
  const vm: LoanVM = {
    id: row.id,
    accountId: account.id,
    direction,
    label: account.name,
    counterparty: counterpartyVM(state, row),
    startDate: row.startDate as LocalDate,
    dueDate: terms.dueDate,
    installment: terms.installment
      ? {
          amount: yen(terms.installment.amount),
          firstDueDate: terms.installment.firstDueDate,
          intervalMonths: terms.installment.intervalMonths,
        }
      : null,
    account: accountRef(mustAccount(state, row.settlementAccountId)),
    note: row.note,
    outsideMoney: direction === "lent" && account.openingBalance > 0,
    principal: ledger.principal,
    repaid: ledger.repaid,
    writtenOff: ledger.writtenOff,
    outstanding: ledger.outstanding,
    status: ledger.outstanding > 0 ? "open" : "settled",
    settledOn: ledger.settledOn,
    nextDue: null,
    overdueAmount: yen(0),
    archived,
    deleted: row.deletedAt !== null,
    updatedAt: row.updatedAt,
  };
  const c: ComputedLoan = { row, account, ledger, terms, vm };
  if (!archived) {
    const next = dueVMs(
      c,
      loanDues(terms, { today: state.today, endExclusive: "2101-01-01" as LocalDate, maxCount: 1 }),
    );
    vm.nextDue = next[0] ?? null;
    vm.overdueAmount = sumYen(
      dueVMs(c, loanDues(terms, { today: state.today, endExclusive: state.today })).map(
        (d) => d.amount,
      ),
    );
  }
  return c;
}

function sortLoans(list: ComputedLoan[]): ComputedLoan[] {
  const rank = (c: ComputedLoan) => (c.vm.archived ? 2 : c.vm.status === "open" ? 0 : 1);
  return [...list].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.vm.nextDue?.date ?? "9999").localeCompare(b.vm.nextDue?.date ?? "9999") ||
      b.vm.startDate.localeCompare(a.vm.startDate) ||
      a.vm.label.localeCompare(b.vm.label, "vi") ||
      a.row.id.localeCompare(b.row.id),
  );
}

const byDate = (a: LoanDueVM, b: LoanDueVM) =>
  a.date.localeCompare(b.date) || a.label.localeCompare(b.label, "vi");

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

function totalsOf(computed: readonly ComputedLoan[]) {
  const open = computed.filter((c) => !c.vm.archived && c.vm.status === "open");
  const sum = (dir: LoanDirection, pick: (c: ComputedLoan) => Yen) =>
    sumYen(open.filter((c) => c.vm.direction === dir).map(pick));
  return {
    owedToMe: sum("lent", (c) => c.vm.outstanding),
    iOwe: sum("borrowed", (c) => c.vm.outstanding),
    overdueToMe: sum("lent", (c) => c.vm.overdueAmount),
    overdueIOwe: sum("borrowed", (c) => c.vm.overdueAmount),
    openCount: open.length,
  };
}

function groupsOf(computed: readonly ComputedLoan[]): LoanCounterpartyGroupVM[] {
  const groups = new Map<string, LoanCounterpartyGroupVM>();
  for (const c of computed) {
    if (c.vm.archived || c.vm.status !== "open") continue;
    const cp = c.vm.counterparty;
    const key = cp.kind === "person" ? `p:${cp.person.id}` : `o:${cp.name.toLocaleLowerCase("vi")}`;
    const g = groups.get(key) ?? {
      key,
      counterparty: cp,
      owedToMe: yen(0),
      iOwe: yen(0),
      net: yen(0),
      loanIds: [],
    };
    if (c.vm.direction === "lent") g.owedToMe = yen(g.owedToMe + c.vm.outstanding);
    else g.iOwe = yen(g.iOwe + c.vm.outstanding);
    g.net = yen(g.owedToMe - g.iOwe);
    g.loanIds.push(c.row.id);
    groups.set(key, g);
  }
  return [...groups.values()].sort(
    (a, b) =>
      Math.abs(b.net) - Math.abs(a.net) ||
      a.counterparty.name.localeCompare(b.counterparty.name, "vi"),
  );
}

/** Tài khoản dùng để đưa/nhận tiền: tài khoản thật đang dùng, không gồm thẻ tín dụng và khoản vay. */
/**
 * D33: tiền đang cho vay lấy từ Tổng tiết kiệm = Σ (số còn phải thu − số dư đầu) của khoản cho vay
 * chưa xóa. Khoản có từ trước (số dư đầu) không lấy từ Tổng nên không bị trừ, nhưng tiền được trả
 * của nó vẫn cộng vào (trừ lần trả bằng tiền ngoài app, D62: không đụng tài khoản nào); xóa nợ khó đòi đưa số còn về 0 (khoản lỗ đã nằm trong chi tiêu).
 */
export async function loadLentOutNet(ex: Executor, today: LocalDate): Promise<number> {
  const state = await loadState(ex, today);
  let total = 0;
  for (const row of state.loans) {
    const account = state.accountById.get(row.accountId);
    if (!account || directionOfAccount(account.type) !== "lent") continue;
    const c = computeLoan(state, row);
    total += c.ledger.outstanding + c.ledger.repaidOutside - account.openingBalance;
  }
  return total;
}

export function loanFormAccounts(accounts: Iterable<s.AccountRow>): AccountRef[] {
  return [...accounts]
    .filter((a) => a.archivedAt === null && !isLoanAccountType(a.type) && a.type !== "credit_card")
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "vi"))
    .map(accountRef);
}

export async function buildLoansVM(ex: Executor, today: LocalDate): Promise<LoansVM> {
  const state = await loadState(ex, today);
  const computed = sortLoans(state.loans.map((row) => computeLoan(state, row)));
  const horizon = addDays(today, LOAN_UPCOMING_DAYS + 1);
  return {
    today,
    totals: totalsOf(computed),
    loans: computed.map((c) => c.vm),
    byCounterparty: groupsOf(computed),
    upcoming: computed.flatMap((c) => duesOf(c, today, horizon, 24)).sort(byDate),
    accounts: loanFormAccounts(state.accountById.values()),
    people: [...state.personById.values()]
      .filter((p) => p.archivedAt === null)
      .sort((a, b) => a.name.localeCompare(b.name, "vi"))
      .map(personRef),
  };
}

export async function buildLoanDetailVM(
  ex: Executor,
  id: string,
  today: LocalDate,
): Promise<LoanDetailVM | null> {
  const state = await loadState(ex, today, id);
  const row = state.loans[0];
  if (!row || row.deletedAt !== null) return null;
  const c = computeLoan(state, row);
  const entries: LoanEntryVM[] = c.ledger.entries
    .map((e) => {
      const counter = e.counterAccountId ? state.accountById.get(e.counterAccountId) : undefined;
      return {
        transactionId: e.transactionId,
        date: e.date,
        kind: e.kind,
        amount: e.amount,
        account: counter ? accountRef(counter) : null,
        note: e.note,
      };
    })
    .reverse();
  return {
    ...c.vm,
    entries,
    schedule: c.vm.archived
      ? []
      : dueVMs(
          c,
          loanDues(c.terms, { today, endExclusive: "2101-01-01" as LocalDate, maxCount: 60 }),
        ),
  };
}

export async function buildLoanRemindersVM(
  ex: Executor,
  today: LocalDate,
): Promise<LoanRemindersVM> {
  const state = await loadState(ex, today);
  const computed = state.loans.map((row) => computeLoan(state, row));
  const totals = totalsOf(computed);
  const horizon = addDays(today, LOAN_REMINDER_DAYS + 1);
  return {
    today,
    items: computed.flatMap((c) => duesOf(c, today, horizon, 12)).sort(byDate),
    totals: { owedToMe: totals.owedToMe, iOwe: totals.iOwe, openCount: totals.openCount },
  };
}

/**
 * Hợp đồng 50/30/20 (xô 20 %): lần **trả nợ** (khoản `borrowed`) đến hạn trong
 * `[start, endExclusive)`; nếu `start ≤ today` gồm cả lần quá hạn trước `start`.
 */
export async function loadLoanRepaymentsDue(
  ex: Executor,
  range: { start: LocalDate; endExclusive: LocalDate },
  today: LocalDate,
): Promise<LoanRepaymentsDueVM> {
  const state = await loadState(ex, today);
  const items = state.loans
    .map((row) => computeLoan(state, row))
    .filter((c) => c.vm.direction === "borrowed")
    .flatMap((c) => duesOf(c, today, range.endExclusive))
    .filter((d) => d.date >= range.start || (range.start <= today && d.overdue))
    .sort(byDate);
  return { range, total: sumYen(items.map((d) => d.amount)), items };
}

/**
 * Dòng tiền (D7): lần trả nợ đến hạn trước `endExclusive` thành khoản kế hoạch ảo (chi, trên tài
 * khoản trả mặc định). Khoản cho vay (tiền sẽ về) là thu chưa xác nhận nên không vào dự báo.
 * Số tiền đã trừ mọi lần đã trả, kể cả giao dịch ghi trước cho ngày tương lai, nên không tính trùng.
 */
export async function loadLoanFlows(
  ex: Executor,
  today: LocalDate,
  endExclusive: LocalDate,
): Promise<LoanDueVM[]> {
  if (endExclusive <= today) return [];
  const due = await loadLoanRepaymentsDue(ex, { start: today, endExclusive }, today);
  return due.items;
}

export async function loanVM(ex: Executor, id: string, today: LocalDate): Promise<LoanVM> {
  const state = await loadState(ex, today, id);
  const row = state.loans[0];
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản vay/nợ");
  return computeLoan(state, row).vm;
}

/** Khoản vay/nợ theo người (cho trang Người). */
export async function loansByPerson(
  ex: Executor,
  today: LocalDate,
): Promise<LoanCounterpartyGroupVM[]> {
  const state = await loadState(ex, today);
  return groupsOf(state.loans.map((row) => computeLoan(state, row)));
}

// ---------------------------------------------------------------------------
// Ghi
// ---------------------------------------------------------------------------

export interface LoanWriteOutcome {
  loanId: string;
  transactionIds: string[];
  replayed: boolean;
  flaggedPeriodIds: string[];
}

const validation = (field: string, message: string, details?: Record<string, number>) =>
  new DomainError("VALIDATION", message, { [field]: [message] }, details);

/** Đổi khóa lỗi của giao dịch sang trường của form vay/nợ. */
async function withFieldMap<T>(map: Record<string, string>, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DomainError && error.fieldErrors) {
      const mapped: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(error.fieldErrors)) {
        const key = map[k] ?? k;
        mapped[key] = [...(mapped[key] ?? []), ...v];
      }
      throw new DomainError(error.code, error.message, mapped, error.details);
    }
    throw error;
  }
}

async function realAccount(ex: Executor, id: string, field: string): Promise<s.AccountRow> {
  const a = await ex.select().from(s.accounts).where(eq(s.accounts.id, id)).get();
  if (!a) throw validation(field, "Tài khoản không tồn tại");
  if (isLoanAccountType(a.type) || a.type === "credit_card")
    throw validation(field, "Chọn tài khoản tiền mặt, ngân hàng hoặc ví");
  if (a.archivedAt !== null)
    throw new DomainError("ARCHIVED", "Tài khoản đã lưu trữ", {
      [field]: ["Tài khoản đã lưu trữ"],
    });
  return a;
}

async function resolveCounterparty(
  ex: Executor,
  v: {
    counterpartyKind: "person" | "organization";
    personId?: string | null;
    counterpartyName?: string | null;
  },
): Promise<{ personId: string | null; counterpartyName: string | null; name: string }> {
  if (v.counterpartyKind === "organization") {
    const name = (v.counterpartyName ?? "").trim();
    return { personId: null, counterpartyName: name, name };
  }
  if (v.personId) {
    const p = await ex.select().from(w3.people).where(eq(w3.people.id, v.personId)).get();
    if (!p) throw validation("personId", "Không tìm thấy người này");
    return { personId: p.id, counterpartyName: null, name: p.name };
  }
  const { person } = await createPerson(ex, v.counterpartyName ?? "");
  return { personId: person.id, counterpartyName: null, name: person.name };
}

const defaultLabel = (direction: LoanDirection, name: string) =>
  `${direction === "lent" ? "Cho vay" : "Nợ"} · ${name}`.slice(0, LOAN_LABEL_MAX);

const txKey = (key: string) => `loan:${key}`;
const interestKey = (key: string) => `loan:${key}:interest`;

export async function createLoan(ex: Executor, d: CreateLoanData): Promise<LoanWriteOutcome> {
  const original = await ex
    .select()
    .from(l.loans)
    .where(eq(l.loans.idempotencyKey, d.idempotencyKey))
    .get();
  if (original) {
    const acc = await ex
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.id, original.accountId))
      .get();
    if (!acc || directionOfAccount(acc.type) !== d.direction)
      throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
    const tx = await ex
      .select({ id: s.transactions.id })
      .from(s.transactions)
      .where(eq(s.transactions.idempotencyKey, txKey(d.idempotencyKey)))
      .get();
    return {
      loanId: original.id,
      transactionIds: tx ? [tx.id] : [],
      replayed: true,
      flaggedPeriodIds: [],
    };
  }
  const settlement = await realAccount(ex, d.accountId, "accountId");
  if (d.recordDisbursement && d.startDate < settlement.openingDate)
    throw validation("startDate", "Ngày bắt đầu trước ngày số dư đầu của tài khoản");
  const cp = await resolveCounterparty(ex, d);
  const opening = d.recordDisbursement ? 0 : d.direction === "lent" ? d.amount : -d.amount;
  const [account] = await ex
    .insert(s.accounts)
    .values({
      name: d.label?.trim() || defaultLabel(d.direction, cp.name),
      type: d.direction === "lent" ? "loan_receivable" : "loan_payable",
      openingBalance: opening,
      openingDate: d.startDate,
      includeInCashflow: false,
      sortOrder: 10_000,
    })
    .returning();
  const [loan] = await ex
    .insert(l.loans)
    .values({
      accountId: account!.id,
      personId: cp.personId,
      counterpartyName: cp.counterpartyName,
      startDate: d.startDate,
      dueDate: d.dueDate ?? null,
      installmentAmount: d.installment?.amount ?? null,
      installmentFirstDate: d.installment?.firstDueDate ?? null,
      installmentIntervalMonths: d.installment ? d.installment.intervalMonths : null,
      settlementAccountId: settlement.id,
      note: d.note ?? null,
      idempotencyKey: d.idempotencyKey,
    })
    .onConflictDoNothing({ target: l.loans.idempotencyKey })
    .returning();
  if (!loan) throw new DomainError("CONFLICT", "Khoản này vừa được tạo, hãy tải lại trang");
  const transactionIds: string[] = [];
  let flaggedPeriodIds: string[] = [];
  if (d.recordDisbursement) {
    const lent = d.direction === "lent";
    const out = await withFieldMap(
      { date: "startDate", toAccountId: "accountId", amount: "amount" },
      () =>
        createTransaction(ex, {
          type: "transfer",
          date: d.startDate,
          amount: d.amount,
          accountId: lent ? settlement.id : account!.id,
          toAccountId: lent ? account!.id : settlement.id,
          merchant: cp.name,
          note: d.note ?? null,
          idempotencyKey: txKey(d.idempotencyKey),
        }),
    );
    transactionIds.push(out.data.transaction.id);
    flaggedPeriodIds = out.flaggedPeriodIds;
  }
  return { loanId: loan.id, transactionIds, replayed: false, flaggedPeriodIds };
}

async function loadLoanForWrite(ex: Executor, loanId: string, today: LocalDate) {
  const state = await loadState(ex, today, loanId);
  const row = state.loans[0];
  if (!row || row.deletedAt !== null)
    throw new DomainError("NOT_FOUND", "Không tìm thấy khoản vay/nợ", {
      loanId: ["Không tìm thấy khoản vay/nợ"],
    });
  return { state, row, computed: computeLoan(state, row) };
}

/** Danh mục theo tên (chưa lưu trữ, không phân biệt hoa thường); tạo nếu chưa có. */
export async function namedCategoryId(
  ex: Executor,
  kind: "expense" | "income",
  name: string,
  group: "fixed" | "one_off",
): Promise<string> {
  const cats = await ex.select().from(s.categories).where(eq(s.categories.kind, kind));
  const found = cats.find(
    (c) =>
      c.archivedAt === null &&
      c.name.trim().toLocaleLowerCase("vi") === name.toLocaleLowerCase("vi"),
  );
  if (found) return found.id;
  const [row] = await ex
    .insert(s.categories)
    .values({
      name,
      kind,
      spendingGroup: kind === "expense" ? group : null,
      sortOrder: cats.reduce((m, c) => Math.max(m, c.sortOrder + 1), 0),
    })
    .returning();
  return row!.id;
}

/** Danh mục lãi mặc định: "Lãi vay" (chi, cố định) hoặc "Lãi cho vay" (thu); tạo nếu chưa có. */
export function interestCategoryId(ex: Executor, direction: LoanDirection): Promise<string> {
  return direction === "borrowed"
    ? namedCategoryId(ex, "expense", "Lãi vay", "fixed")
    : namedCategoryId(ex, "income", "Lãi cho vay", "fixed");
}

/** Danh mục xóa nợ mặc định: "Nợ khó đòi" (chi, phát sinh) hoặc "Được miễn nợ" (thu). */
export function writeOffCategoryId(ex: Executor, direction: LoanDirection): Promise<string> {
  return direction === "lent"
    ? namedCategoryId(ex, "expense", "Nợ khó đòi", "one_off")
    : namedCategoryId(ex, "income", "Được miễn nợ", "one_off");
}

async function paymentReplay(
  ex: Executor,
  key: string,
  loanAccountId: string,
): Promise<LoanWriteOutcome | null> {
  const tx = await ex
    .select()
    .from(s.transactions)
    .where(eq(s.transactions.idempotencyKey, txKey(key)))
    .get();
  if (!tx) return null;
  if (tx.accountId !== loanAccountId && tx.toAccountId !== loanAccountId)
    throw new DomainError("CONFLICT", "Khóa gửi lại đã được dùng cho thao tác khác");
  const interest = await ex
    .select({ id: s.transactions.id })
    .from(s.transactions)
    .where(eq(s.transactions.idempotencyKey, interestKey(key)))
    .get();
  return {
    loanId: "",
    transactionIds: [tx.id, ...(interest ? [interest.id] : [])],
    replayed: true,
    flaggedPeriodIds: [],
  };
}

/** Ghi trả một phần (`settle = false`) hoặc tất toán (`amount` = số còn lại). */
export async function recordLoanPayment(
  ex: Executor,
  d: (RecordLoanPaymentData & { settle?: false }) | (SettleLoanData & { settle: true }),
  today: LocalDate,
  currency: Currency,
): Promise<LoanWriteOutcome> {
  const { row, computed } = await loadLoanForWrite(ex, d.loanId, today);
  const replay = await paymentReplay(ex, d.idempotencyKey, row.accountId);
  if (replay) return { ...replay, loanId: row.id };
  if (row.archivedAt !== null)
    throw new DomainError("ARCHIVED", "Khoản vay/nợ đã lưu trữ", { loanId: ["Khoản đã lưu trữ"] });
  const outstanding = computed.vm.outstanding;
  if (outstanding <= 0)
    throw new DomainError("CONFLICT", "Khoản này đã tất toán", undefined, { reason: "settled" });
  const amount = d.settle ? outstanding : d.amount;
  if (amount > outstanding)
    throw validation("amount", `Vượt số còn lại ${formatMoney(outstanding, currency)}`, {
      outstanding,
    });
  if (d.outside) {
    if (!computed.vm.outsideMoney)
      throw validation("accountId", "Khoản này lấy tiền từ app nên phải chọn tài khoản nhận lại");
    // D62: điều chỉnh trên chính tài khoản cho vay; không tài khoản thật nào đổi số dư.
    const out = await withFieldMap({ accountId: "loanId" }, () =>
      createTransaction(
        ex,
        {
          type: "adjustment",
          date: d.date,
          amount: -amount,
          accountId: row.accountId,
          merchant: computed.vm.counterparty.name,
          note: d.note ?? `Được trả ngoài app · ${computed.vm.label}`.slice(0, 500),
          idempotencyKey: txKey(d.idempotencyKey),
        },
        { allowLoanAccountIds: new Set([row.accountId]) },
      ),
    );
    return {
      loanId: row.id,
      transactionIds: [out.data.transaction.id],
      replayed: out.replayed,
      flaggedPeriodIds: out.flaggedPeriodIds,
    };
  }
  const account = await realAccount(ex, d.accountId ?? row.settlementAccountId, "accountId");
  const borrowed = computed.vm.direction === "borrowed";
  const out = await withFieldMap({ toAccountId: "accountId" }, () =>
    createTransaction(ex, {
      type: "transfer",
      date: d.date,
      amount,
      accountId: borrowed ? account.id : row.accountId,
      toAccountId: borrowed ? row.accountId : account.id,
      merchant: computed.vm.counterparty.name,
      note: d.note ?? null,
      idempotencyKey: txKey(d.idempotencyKey),
    }),
  );
  const transactionIds = [out.data.transaction.id];
  const flagged = new Set(out.flaggedPeriodIds);
  if (d.interest) {
    const categoryId =
      d.interest.categoryId ?? (await interestCategoryId(ex, computed.vm.direction));
    const interest = await withFieldMap(
      { "splits.0.categoryId": "interest.categoryId", amount: "interest.amount" },
      () =>
        createTransaction(ex, {
          type: borrowed ? "expense" : "income",
          date: d.date,
          amount: d.interest!.amount,
          accountId: account.id,
          merchant: computed.vm.counterparty.name,
          note: `Lãi · ${computed.vm.label}`.slice(0, 500),
          splits: [{ categoryId, amount: d.interest!.amount }],
          idempotencyKey: interestKey(d.idempotencyKey),
        }),
    );
    transactionIds.push(interest.data.transaction.id);
    for (const id of interest.flaggedPeriodIds) flagged.add(id);
  }
  return { loanId: row.id, transactionIds, replayed: false, flaggedPeriodIds: [...flagged] };
}

export async function updateLoan(
  ex: Executor,
  d: UpdateLoanData,
  today: LocalDate,
): Promise<LoanWriteOutcome> {
  const { row } = await loadLoanForWrite(ex, d.id, today);
  if (d.expectedUpdatedAt !== undefined && d.expectedUpdatedAt !== row.updatedAt)
    throw new DomainError("CONFLICT", "Khoản này vừa được sửa ở nơi khác, hãy tải lại trang");
  const set: Partial<l.NewLoanRow> = { updatedAt: Date.now() };
  if (d.counterpartyKind) {
    const cp = await resolveCounterparty(ex, { ...d, counterpartyKind: d.counterpartyKind });
    set.personId = cp.personId;
    set.counterpartyName = cp.counterpartyName;
  }
  if (d.accountId !== undefined)
    set.settlementAccountId = (await realAccount(ex, d.accountId, "accountId")).id;
  if (d.dueDate !== undefined) {
    if (d.dueDate && d.dueDate < row.startDate)
      throw validation("dueDate", "Hạn trả trước ngày bắt đầu");
    set.dueDate = d.dueDate ?? null;
    if (d.dueDate) {
      set.installmentAmount = null;
      set.installmentFirstDate = null;
      set.installmentIntervalMonths = null;
    }
  }
  if (d.installment !== undefined) {
    if (d.installment && d.installment.firstDueDate < row.startDate)
      throw validation("installment.firstDueDate", "Kỳ trả đầu trước ngày bắt đầu");
    set.installmentAmount = d.installment?.amount ?? null;
    set.installmentFirstDate = d.installment?.firstDueDate ?? null;
    set.installmentIntervalMonths = d.installment ? d.installment.intervalMonths : null;
    if (d.installment) set.dueDate = null;
  }
  if (d.note !== undefined) set.note = d.note ?? null;
  await ex.update(l.loans).set(set).where(eq(l.loans.id, row.id));
  if (d.label !== undefined)
    await ex
      .update(s.accounts)
      .set({ name: d.label.trim() })
      .where(eq(s.accounts.id, row.accountId));
  return { loanId: row.id, transactionIds: [], replayed: false, flaggedPeriodIds: [] };
}

export async function archiveLoan(
  ex: Executor,
  id: string,
  archived: boolean,
  today: LocalDate,
  currency: Currency,
): Promise<LoanWriteOutcome> {
  const { row, computed } = await loadLoanForWrite(ex, id, today);
  if (archived && computed.vm.outstanding > 0)
    throw validation(
      "id",
      `Còn ${formatMoney(computed.vm.outstanding, currency)} chưa tất toán, chưa lưu trữ được`,
      { outstanding: computed.vm.outstanding },
    );
  const at = archived ? (row.archivedAt ?? Date.now()) : null;
  await ex
    .update(l.loans)
    .set({ archivedAt: at, updatedAt: Date.now() })
    .where(eq(l.loans.id, row.id));
  await ex.update(s.accounts).set({ archivedAt: at }).where(eq(s.accounts.id, row.accountId));
  return { loanId: row.id, transactionIds: [], replayed: false, flaggedPeriodIds: [] };
}

/**
 * Xóa nợ phần còn lại (D27): cho vay không đòi được = khoản chi "Nợ khó đòi" trên chính tài khoản
 * cho vay (khoản lỗ, số dư về 0); đang nợ được miễn = khoản thu "Được miễn nợ" trên tài khoản nợ.
 * Không có dòng tiền thật. Idempotent theo khóa như ghi trả.
 */
export async function writeOffLoan(
  ex: Executor,
  d: WriteOffLoanData,
  today: LocalDate,
): Promise<LoanWriteOutcome> {
  const { row, computed } = await loadLoanForWrite(ex, d.loanId, today);
  const replay = await paymentReplay(ex, d.idempotencyKey, row.accountId);
  if (replay) return { ...replay, loanId: row.id };
  if (row.archivedAt !== null)
    throw new DomainError("ARCHIVED", "Khoản vay/nợ đã lưu trữ", { loanId: ["Khoản đã lưu trữ"] });
  const outstanding = computed.vm.outstanding;
  if (outstanding <= 0)
    throw new DomainError("CONFLICT", "Khoản này đã tất toán", undefined, { reason: "settled" });
  const lent = computed.vm.direction === "lent";
  const categoryId = d.categoryId ?? (await writeOffCategoryId(ex, computed.vm.direction));
  const out = await withFieldMap({ "splits.0.categoryId": "categoryId", accountId: "loanId" }, () =>
    createTransaction(
      ex,
      {
        type: lent ? "expense" : "income",
        date: d.date,
        amount: outstanding,
        accountId: row.accountId,
        merchant: computed.vm.counterparty.name,
        note:
          d.note ??
          (lent
            ? `Nợ khó đòi · ${computed.vm.label}`
            : `Được miễn nợ · ${computed.vm.label}`
          ).slice(0, 500),
        splits: [{ categoryId, amount: outstanding }],
        idempotencyKey: txKey(d.idempotencyKey),
      },
      { allowLoanAccountIds: new Set([row.accountId]) },
    ),
  );
  return {
    loanId: row.id,
    transactionIds: [out.data.transaction.id],
    replayed: out.replayed,
    flaggedPeriodIds: out.flaggedPeriodIds,
  };
}

/**
 * Xóa khoản nhập nhầm (D27): chỉ khi chưa có lần trả/xóa nợ. Xóa mềm các giao dịch đưa/nhận tiền
 * vay (qua `deleteTransaction`: gỡ khớp kế hoạch, cờ kỳ đã chốt) rồi đóng dấu cùng mốc
 * `deleted_at` lên khoản và các giao dịch đó, lưu trữ tài khoản vay. Đã xóa → `replayed`.
 */
export async function deleteLoan(
  ex: Executor,
  id: string,
  today: LocalDate,
): Promise<LoanWriteOutcome> {
  const state = await loadState(ex, today, id);
  const row = state.loans[0];
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản vay/nợ");
  if (row.deletedAt !== null)
    return { loanId: row.id, transactionIds: [], replayed: true, flaggedPeriodIds: [] };
  const computed = computeLoan(state, row);
  if (computed.ledger.entries.some((e) => e.kind === "repayment" || e.kind === "write_off"))
    throw new DomainError(
      "CONFLICT",
      "Khoản đã có lần trả hoặc xóa nợ nên không xóa được. Hãy xóa các lần trả ở trang Giao dịch trước, hoặc tất toán rồi lưu trữ.",
      undefined,
      { reason: "has_payments" },
    );
  const now = Date.now();
  const txIds = computed.ledger.entries
    .map((e) => e.transactionId)
    .filter((x): x is string => x !== null);
  const flagged = new Set<string>();
  for (const txId of txIds) {
    const out = await deleteTransaction(ex, txId);
    for (const p of out.flaggedPeriodIds) flagged.add(p);
  }
  if (txIds.length > 0)
    await ex
      .update(s.transactions)
      .set({ deletedAt: now })
      .where(inArray(s.transactions.id, txIds));
  await ex.update(l.loans).set({ deletedAt: now, updatedAt: now }).where(eq(l.loans.id, row.id));
  await ex
    .update(s.accounts)
    .set({ archivedAt: now })
    .where(and(eq(s.accounts.id, row.accountId), isNull(s.accounts.archivedAt)));
  return { loanId: row.id, transactionIds: txIds, replayed: false, flaggedPeriodIds: [...flagged] };
}

/** Hoàn tác `deleteLoan`: khôi phục khoản và đúng các giao dịch bị xóa cùng mốc. */
export async function restoreLoan(
  ex: Executor,
  id: string,
  today: LocalDate,
): Promise<LoanWriteOutcome> {
  const row = await ex.select().from(l.loans).where(eq(l.loans.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy khoản vay/nợ");
  if (row.deletedAt === null)
    return { loanId: row.id, transactionIds: [], replayed: true, flaggedPeriodIds: [] };
  const restored = await ex
    .update(s.transactions)
    .set({ deletedAt: null })
    .where(
      and(
        eq(s.transactions.deletedAt, row.deletedAt),
        or(
          eq(s.transactions.accountId, row.accountId),
          eq(s.transactions.toAccountId, row.accountId),
        ),
      ),
    )
    .returning({ id: s.transactions.id, date: s.transactions.date });
  const flags =
    restored.length > 0
      ? await flagClosedPeriodsForDates(
          ex,
          restored.map((r) => r.date as LocalDate),
          "transaction_created",
          restored[0]!.id,
        )
      : [];
  const now = Date.now();
  await ex.update(l.loans).set({ deletedAt: null, updatedAt: now }).where(eq(l.loans.id, row.id));
  await ex
    .update(s.accounts)
    .set({ archivedAt: row.archivedAt })
    .where(eq(s.accounts.id, row.accountId));
  void today;
  return {
    loanId: row.id,
    transactionIds: restored.map((r) => r.id),
    replayed: false,
    flaggedPeriodIds: flags.map((f) => f.periodId),
  };
}
