/**
 * Đối soát theo tài khoản và ngày (D14.2: domain nhận `to` bao gồm = `endExclusive − 1`).
 * Số dư sổ = số dư đầu + Σ tác động giao dịch còn hiệu lực. Chênh lệch = sổ − sao kê.
 *
 * Ghi nhận (`reconciliations`) không có cột idempotency trong schema hiện tại, nên gửi lại được nhận ra
 * bằng khóa tự nhiên (tài khoản, khoảng ngày, số dư sao kê, lô, băm sổ, ghi chú) trong cùng transaction ghi.
 */
import { createHash } from "node:crypto";
import { and, asc, desc, eq, isNull, or } from "drizzle-orm";
import { toDateRangeVM, yearOf } from "@/contracts";
import type { z } from "zod";
import type {
  ReconcileDayVM,
  ReconcileLineVM,
  ReconciliationRecordVM,
  ReconciliationVM,
  reconciliationQuerySchema,
  saveReconciliationInputSchema,
} from "@/contracts/wave3/reconciliation";

export type ReconciliationQueryData = z.output<typeof reconciliationQuerySchema>;
export type SaveReconciliationData = z.output<typeof saveReconciliationInputSchema>;
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import { addDays, diffDays, type LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import {
  reconcile,
  type LedgerEntry,
  type LineDiff,
  type ReconcileResult,
  type StatementEntry,
} from "@/domain/import";
import { yen, type Yen } from "@/domain/money";
import { balanceEffects } from "@/domain/transactions";
import type { Executor } from "./executor";
import { toLedgerTransaction } from "./mappers";
import { accountRef } from "./views/refs";

interface BookTx {
  row: s.TransactionRow;
  signed: number;
}

async function loadBook(ex: Executor, accountId: string) {
  const account = await ex.select().from(s.accounts).where(eq(s.accounts.id, accountId)).get();
  if (!account) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  const rows = await ex
    .select()
    .from(s.transactions)
    .where(
      and(
        or(eq(s.transactions.accountId, accountId), eq(s.transactions.toAccountId, accountId)),
        isNull(s.transactions.deletedAt),
      ),
    )
    .orderBy(asc(s.transactions.date), asc(s.transactions.createdAt));
  const txs: BookTx[] = [];
  for (const row of rows) {
    const e = balanceEffects(toLedgerTransaction(row, [])).find((x) => x.accountId === accountId);
    if (e) txs.push({ row, signed: e.amount });
  }
  return { account, txs };
}

function slice(
  account: s.AccountRow,
  txs: readonly BookTx[],
  start: LocalDate,
  endExclusive: LocalDate,
) {
  let opening = account.openingBalance;
  const inRange: BookTx[] = [];
  for (const t of txs) {
    if (t.row.date < start) opening += t.signed;
    else if (t.row.date < endExclusive) inRange.push(t);
  }
  const closing = opening + inRange.reduce((a, t) => a + t.signed, 0);
  const fingerprint = createHash("sha256")
    .update(
      JSON.stringify([
        account.id,
        start,
        endExclusive,
        opening,
        inRange.map((t) => [
          t.row.id,
          t.row.date,
          t.row.type,
          t.row.amount,
          t.signed,
          t.row.updatedAt,
        ]),
      ]),
    )
    .digest("hex");
  return { opening, closing, inRange, fingerprint };
}

function statementEntries(rows: readonly w3.ImportRowRow[]): StatementEntry[] {
  return rows
    .filter((r) => r.status !== "error" && r.date !== null && r.signedAmount !== null)
    .map((r) => ({
      line: r.line,
      date: r.date as LocalDate,
      signedAmount: r.signedAmount as number,
      balance: r.balance,
      externalId: r.externalId,
      description: r.description ?? "",
    }));
}

function linesVM(date: LocalDate, diff: LineDiff): ReconcileLineVM[] {
  return [
    ...diff.missingInLedger.map((st): ReconcileLineVM => ({
      kind: "missing_in_book",
      date,
      statementLine: st.line,
      transactionId: null,
      bookAmount: null,
      statementAmount: yen(st.signedAmount),
      description: st.description ?? null,
    })),
    ...diff.onlyInLedger.map((l): ReconcileLineVM => ({
      kind: "only_in_book",
      date,
      statementLine: null,
      transactionId: l.id ?? null,
      bookAmount: yen(l.signedAmount),
      statementAmount: null,
      description: l.description ?? null,
    })),
    ...diff.amountDiffers.map(({ statement: st, ledger: l }): ReconcileLineVM => ({
      kind: "amount_differs",
      date,
      statementLine: st.line,
      transactionId: l.id ?? null,
      bookAmount: yen(l.signedAmount),
      statementAmount: yen(st.signedAmount),
      description: st.description ?? l.description ?? null,
    })),
  ];
}

/** Ghép khoản "thiếu trong sổ" với khoản "chỉ có trong sổ" cùng số tiền nhưng khác ngày → "Ngày khác". */
function pairDateDiffers(days: ReconcileDayVM[]): void {
  const missing: { day: ReconcileDayVM; line: ReconcileLineVM }[] = [];
  const only: { day: ReconcileDayVM; line: ReconcileLineVM }[] = [];
  for (const day of days) {
    for (const line of day.lines) {
      if (line.kind === "missing_in_book") missing.push({ day, line });
      else if (line.kind === "only_in_book") only.push({ day, line });
    }
  }
  const used = new Set<ReconcileLineVM>();
  for (const m of missing) {
    let best: { day: ReconcileDayVM; line: ReconcileLineVM } | null = null;
    for (const o of only) {
      if (used.has(o.line) || o.line.bookAmount !== m.line.statementAmount) continue;
      if (
        !best ||
        Math.abs(diffDays(m.line.date, o.line.date)) <
          Math.abs(diffDays(m.line.date, best.line.date))
      )
        best = o;
    }
    if (!best) continue;
    used.add(best.line);
    used.add(m.line);
    m.day.lines = m.day.lines.filter((l) => l !== m.line);
    best.day.lines = best.day.lines.filter((l) => l !== best!.line);
    m.day.lines.push({
      kind: "date_differs",
      date: m.line.date,
      statementLine: m.line.statementLine,
      transactionId: best.line.transactionId,
      bookAmount: best.line.bookAmount,
      statementAmount: m.line.statementAmount,
      description: m.line.description,
    });
  }
}

export interface ReconcileCore {
  vm: Omit<ReconciliationVM, "history">;
  bookFingerprint: string;
  statementBalance: Yen | null;
  bookBalance: Yen;
  hasOutstandingLines: boolean;
}

async function loadBatchRows(ex: Executor, accountId: string, batchId: string | undefined) {
  if (!batchId) return null;
  const batch = await ex
    .select()
    .from(w3.importBatches)
    .where(eq(w3.importBatches.id, batchId))
    .get();
  if (!batch || batch.accountId !== accountId) {
    throw new DomainError("NOT_FOUND", "Không tìm thấy lần nhập của tài khoản này");
  }
  if (batch.status === "abandoned") {
    throw new DomainError("CONFLICT", "Lần nhập này đã bị bỏ");
  }
  return ex
    .select()
    .from(w3.importRows)
    .where(eq(w3.importRows.batchId, batchId))
    .orderBy(asc(w3.importRows.line));
}

export async function computeReconciliation(
  ex: Executor,
  q: Pick<ReconciliationQueryData, "accountId" | "start" | "endExclusive"> &
    Partial<
      Pick<
        ReconciliationQueryData,
        "batchId" | "statementOpening" | "statementBalance" | "statementBalanceIsDebt"
      >
    >,
  today: LocalDate,
): Promise<ReconcileCore> {
  const { account, txs } = await loadBook(ex, q.accountId);
  const start = q.start;
  const endExclusive = q.endExclusive;
  const book = slice(account, txs, start, endExclusive);
  const batchRows = await loadBatchRows(ex, q.accountId, q.batchId);
  const statement = batchRows ? statementEntries(batchRows) : [];
  const flip = (v: number) => (q.statementBalanceIsDebt ? -v : v);
  const opening = q.statementOpening === undefined ? null : flip(q.statementOpening);

  const result: ReconcileResult = reconcile({
    from: start,
    to: addDays(endExclusive, -1),
    ledgerOpening: book.opening,
    ledger: book.inRange.map((t): LedgerEntry => ({
      id: t.row.id,
      date: t.row.date as LocalDate,
      signedAmount: t.signed,
      externalId: t.row.accountId === q.accountId ? t.row.externalId : null,
      description: t.row.merchant ?? t.row.note ?? "",
    })),
    statement,
    statementOpening: opening,
  });

  const days: ReconcileDayVM[] = result.days.map((d) => ({
    date: d.date,
    opening: d.ledgerOpening,
    inflow: d.inflow,
    outflow: d.outflow,
    closing: d.ledgerClosing,
    statementClosing: d.statementClosing,
    statementCarriedForward: d.statementCarriedForward,
    difference: d.difference,
    status: d.status,
    // Không có tệp sao kê thì không có dòng để đối chiếu (mọi giao dịch sổ sẽ bị báo "chỉ có trong sổ" oan).
    lines: batchRows ? linesVM(d.date, d.lines) : [],
  }));
  pairDateDiffers(days);

  let source: ReconciliationVM["statementSource"] = "none";
  let statementBalance: Yen | null = null;
  if (q.statementBalance !== undefined) {
    statementBalance = yen(flip(q.statementBalance));
    source = "manual";
  } else {
    const last = [...days].reverse().find((d) => d.statementClosing !== null);
    if (last) {
      statementBalance = last.statementClosing;
      source = "import";
    }
  }
  const bookBalance = yen(book.closing);
  const difference = statementBalance === null ? null : yen(bookBalance - statementBalance);
  const hasOutstandingLines = days.some((d) => d.lines.length > 0);
  const differenceDays = days.filter((d) => d.status === "difference").length;
  const openingDifference = result.openingDifference;
  const reconciled =
    difference === 0 &&
    differenceDays === 0 &&
    !hasOutstandingLines &&
    (openingDifference ?? 0) === 0;

  return {
    vm: {
      account: accountRef(account),
      range: toDateRangeVM({ start, endExclusive }, yearOf(today)),
      statementSource: source,
      statementBalance,
      bookBalance,
      difference,
      openingDifference,
      days,
      differenceDays,
      reconciled,
      bookFingerprint: book.fingerprint,
    },
    bookFingerprint: book.fingerprint,
    statementBalance,
    bookBalance,
    hasOutstandingLines,
  };
}

function recordVM(
  row: w3.ReconciliationRow,
  account: s.AccountRow,
  txs: readonly BookTx[],
  today: LocalDate,
): ReconciliationRecordVM {
  const now = slice(account, txs, row.start as LocalDate, row.endExclusive as LocalDate);
  return {
    id: row.id,
    range: toDateRangeVM(
      { start: row.start as LocalDate, endExclusive: row.endExclusive as LocalDate },
      yearOf(today),
    ),
    statementBalance: yen(row.statementBalance),
    bookBalance: yen(row.bookBalance),
    difference: yen(row.difference),
    status: row.status,
    source: row.source,
    note: row.note,
    createdAt: row.createdAt,
    changedSince: now.fingerprint !== row.bookFingerprint,
  };
}

export async function getReconciliation(
  ex: Executor,
  q: Parameters<typeof computeReconciliation>[1],
  today: LocalDate,
): Promise<ReconciliationVM> {
  const core = await computeReconciliation(ex, q, today);
  const { account, txs } = await loadBook(ex, q.accountId);
  const history = await ex
    .select()
    .from(w3.reconciliations)
    .where(eq(w3.reconciliations.accountId, q.accountId))
    .orderBy(desc(w3.reconciliations.createdAt))
    .limit(20);
  return { ...core.vm, history: history.map((h) => recordVM(h, account, txs, today)) };
}

export async function saveReconciliationWrite(
  ex: Executor,
  input: SaveReconciliationData,
  today: LocalDate,
): Promise<{ record: ReconciliationRecordVM; replayed: boolean }> {
  const q = {
    accountId: input.accountId,
    start: input.start,
    endExclusive: input.endExclusive,
    statementBalance: input.statementBalance,
    ...(input.batchId ? { batchId: input.batchId } : {}),
  };
  const core = await computeReconciliation(ex, q, today);
  if (core.bookFingerprint !== input.bookFingerprint) {
    throw new DomainError(
      "CONFLICT",
      "Dữ liệu trong sổ đã thay đổi từ lúc xem. Xem số liệu mới rồi ghi nhận lại.",
    );
  }
  const statementBalance: number = input.statementBalance;
  const difference = core.bookBalance - statementBalance;
  const status = core.vm.reconciled && difference === 0 ? "reconciled" : "needs_review";
  const note = input.note?.trim() ? input.note.trim() : null;
  if (status === "needs_review" && note === null) {
    throw new DomainError("VALIDATION", "Cần ghi chú khi lưu trạng thái cần xem lại", {
      note: ["Nhập ghi chú cho khoản chênh hoặc dòng chưa đối chiếu"],
    });
  }
  const { account, txs } = await loadBook(ex, input.accountId);
  const batchId = input.batchId ?? null;
  const existing = (
    await ex
      .select()
      .from(w3.reconciliations)
      .where(
        and(
          eq(w3.reconciliations.accountId, input.accountId),
          eq(w3.reconciliations.start, input.start),
          eq(w3.reconciliations.endExclusive, input.endExclusive),
          eq(w3.reconciliations.statementBalance, statementBalance),
          eq(w3.reconciliations.bookFingerprint, core.bookFingerprint),
        ),
      )
  ).find((r) => r.batchId === batchId && (r.note ?? null) === note);
  if (existing) return { record: recordVM(existing, account, txs, today), replayed: true };

  const [row] = await ex
    .insert(w3.reconciliations)
    .values({
      accountId: input.accountId,
      start: input.start,
      endExclusive: input.endExclusive,
      statementBalance,
      bookBalance: core.bookBalance,
      difference,
      status,
      source: batchId ? "import" : "manual",
      batchId,
      bookFingerprint: core.bookFingerprint,
      note,
    })
    .returning();
  return { record: recordVM(row!, account, txs, today), replayed: false };
}
