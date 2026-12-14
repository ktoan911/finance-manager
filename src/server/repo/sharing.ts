/**
 * Chi hộ, chia tiền, khoản nhận lại và liên kết hoàn tiền (Đợt 3, D13.4).
 *
 * Mọi con số đi qua `computeSharedExpense` (domain/sharing): chia theo **dòng tách** (một dòng chia tối đa
 * một lần, UNIQUE(split_id)). Hàm ghi chạy trong `withWriteTransaction`, ghi xong thì tính lại bộ chia bị
 * ảnh hưởng; có vấn đề (tổng lệch, hoàn vượt dòng, …) thì ném `DomainError` ⇒ rollback toàn bộ.
 * Gửi lại cùng nội dung cho cùng kết quả (upsert theo UNIQUE, `on conflict do nothing`).
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import type { CategoryRef } from "@/contracts";
import type {
  CostShareParticipantVM,
  CostShareVM,
  PeopleBalancesVM,
  PersonRef,
  RefundStatusVM,
  UpsertCostShareData,
} from "@/contracts/wave3/sharing";
import { DomainError } from "@/domain/errors";
import type { LocalDate } from "@/domain/dates";
import { allocateByWeights, formatMoney, yen, type Currency } from "@/domain/money";
import {
  computeSharedExpense,
  summarizeSharing,
  validateReceiptLinks,
  type SharedExpenseResult,
  type SharingIssue,
} from "@/domain/sharing";
import type { Executor } from "./executor";
import { toLocalDate } from "./mappers";
import { readCurrency } from "./settings";

// ---------------------------------------------------------------------------
// Nạp trạng thái
// ---------------------------------------------------------------------------

export interface SharingState {
  shares: w3.CostShareRow[];
  participants: w3.CostShareParticipantRow[];
  people: w3.PersonRow[];
  receipts: w3.ReimbursementLinkRow[];
  refundLinks: w3.RefundLinkRow[];
  /** Giao dịch liên quan (kể cả đã xóa mềm) theo id. */
  transactions: Map<string, s.TransactionRow>;
  splitsByTx: Map<string, s.TransactionSplitRow[]>;
  categories: Map<string, s.CategoryRow>;
  /** Đơn vị sổ cho thông điệp (#3/D28). */
  currency: Currency;
}

async function chunked<T>(ids: readonly string[], run: (part: string[]) => Promise<T[]>) {
  const out: T[] = [];
  const unique = [...new Set(ids)];
  for (let i = 0; i < unique.length; i += 500) out.push(...(await run(unique.slice(i, i + 500))));
  return out;
}

export async function loadSharingState(
  ex: Executor,
  extraTransactionIds: readonly string[] = [],
): Promise<SharingState> {
  const [shares, participants, people, receipts, refundLinks, categories, currency] =
    await Promise.all([
      ex.select().from(w3.costShares),
      ex.select().from(w3.costShareParticipants).orderBy(asc(w3.costShareParticipants.sortOrder)),
      ex.select().from(w3.people).orderBy(asc(w3.people.name)),
      ex.select().from(w3.reimbursementLinks),
      ex.select().from(w3.refundLinks),
      ex.select().from(s.categories),
      readCurrency(ex),
    ]);
  const txIds = [
    ...shares.map((x) => x.transactionId),
    ...receipts.map((x) => x.incomeTransactionId),
    ...refundLinks.flatMap((x) => [x.refundTransactionId, x.originalTransactionId]),
    ...extraTransactionIds,
  ];
  const txRows = await chunked(txIds, (part) =>
    ex.select().from(s.transactions).where(inArray(s.transactions.id, part)),
  );
  const splitRows = await chunked(
    txRows.map((t) => t.id),
    (part) =>
      ex.select().from(s.transactionSplits).where(inArray(s.transactionSplits.transactionId, part)),
  );
  const splitsByTx = new Map<string, s.TransactionSplitRow[]>();
  for (const sp of splitRows) {
    const list = splitsByTx.get(sp.transactionId) ?? [];
    list.push(sp);
    splitsByTx.set(sp.transactionId, list);
  }
  for (const list of splitsByTx.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    shares,
    participants,
    people,
    receipts,
    refundLinks,
    transactions: new Map(txRows.map((t) => [t.id, t])),
    splitsByTx,
    categories: new Map(categories.map((c) => [c.id, c])),
    currency,
  };
}

// ---------------------------------------------------------------------------
// Tính (qua domain)
// ---------------------------------------------------------------------------

export interface ShareComputation {
  share: w3.CostShareRow;
  split: s.TransactionSplitRow;
  transaction: s.TransactionRow;
  participants: w3.CostShareParticipantRow[];
  result: SharedExpenseResult;
}

function issueMessage(issues: readonly SharingIssue[]): string {
  return issues.map((i) => i.message).join(" ");
}

/** Phần hoàn tiền (đã liên kết) thuộc dòng tách `splitId`; liên kết cả giao dịch chia theo tỷ lệ các dòng. */
function refundsForSplit(state: SharingState, share: w3.CostShareRow) {
  const out: { id: string; amount: number }[] = [];
  const lines = state.splitsByTx.get(share.transactionId) ?? [];
  for (const link of state.refundLinks) {
    if (link.originalTransactionId !== share.transactionId) continue;
    const refundTx = state.transactions.get(link.refundTransactionId);
    if (!refundTx || refundTx.deletedAt !== null) continue;
    if (link.originalSplitId === share.splitId) {
      out.push({ id: link.id, amount: link.amount });
    } else if (link.originalSplitId === null && lines.length > 0) {
      const alloc = allocateByWeights(
        yen(link.amount),
        lines.map((l) => l.amount),
      );
      const idx = lines.findIndex((l) => l.id === share.splitId);
      const part = idx >= 0 ? (alloc[idx] ?? 0) : 0;
      if (part > 0) out.push({ id: link.id, amount: part });
    }
  }
  return out;
}

export function computeShare(state: SharingState, share: w3.CostShareRow): ShareComputation {
  const transaction = state.transactions.get(share.transactionId);
  const split = (state.splitsByTx.get(share.transactionId) ?? []).find(
    (l) => l.id === share.splitId,
  );
  if (!transaction || !split)
    throw new DomainError("NOT_FOUND", "Không tìm thấy dòng chi được chia");
  const participants = state.participants.filter((p) => p.costShareId === share.id);
  const personById = new Map(state.people.map((p) => [p.id, p]));
  const participantById = new Map(participants.map((p) => [p.id, p]));
  const receipts = state.receipts
    .filter((r) => participantById.has(r.participantId))
    .filter((r) => state.transactions.get(r.incomeTransactionId)?.deletedAt === null)
    .map((r) => ({
      id: r.id,
      receiptTransactionId: r.incomeTransactionId,
      personId: participantById.get(r.participantId)!.personId,
      amount: r.amount,
    }));
  const outcome = computeSharedExpense({
    transactionId: share.transactionId,
    total: share.totalAmount,
    myShare: share.myShare,
    people: participants.map((p) => ({
      id: p.personId,
      name: personById.get(p.personId)?.name ?? "?",
      owed: p.amount,
    })),
    refunds: refundsForSplit(state, share),
    receipts,
    currency: state.currency,
  });
  if (!outcome.ok) throw new DomainError("VALIDATION", issueMessage(outcome.issues));
  return { share, split, transaction, participants, result: outcome.result };
}

/** Mọi bộ chia còn hiệu lực (giao dịch gốc chưa xóa mềm). */
export function computeAllShares(state: SharingState): ShareComputation[] {
  return state.shares
    .filter((sh) => state.transactions.get(sh.transactionId)?.deletedAt === null)
    .map((sh) => computeShare(state, sh));
}

// ---------------------------------------------------------------------------
// View-model
// ---------------------------------------------------------------------------

const personRef = (p: w3.PersonRow): PersonRef => ({
  id: p.id,
  name: p.name,
  archived: p.archivedAt !== null,
});

const categoryRefOf = (c: s.CategoryRow): CategoryRef => ({
  id: c.id,
  name: c.name,
  kind: c.kind,
  spendingGroup: c.spendingGroup,
  archived: c.archivedAt !== null,
});

export function costShareVM(state: SharingState, comp: ShareComputation): CostShareVM {
  const personById = new Map(state.people.map((p) => [p.id, p]));
  const category = state.categories.get(comp.split.categoryId);
  if (!category) throw new DomainError("NOT_FOUND", "Không tìm thấy danh mục");
  const results = new Map(comp.result.people.map((p) => [p.id, p]));
  const participants: CostShareParticipantVM[] = comp.participants.map((p) => {
    const r = results.get(p.personId)!;
    return {
      id: p.id,
      person: personRef(personById.get(p.personId)!),
      amount: r.owedGross,
      received: r.received,
      outstanding: r.outstanding,
    };
  });
  return {
    id: comp.share.id,
    kind: comp.share.kind,
    transactionId: comp.share.transactionId,
    splitId: comp.share.splitId,
    date: toLocalDate(comp.transaction.date),
    category: categoryRefOf(category),
    total: yen(comp.share.totalAmount),
    myShare: comp.result.myShareGross,
    myRefunded: comp.result.myRefund,
    myNetCost: comp.result.myShareNet,
    participants,
    note: comp.share.note,
    updatedAt: comp.share.updatedAt,
  };
}

export function peopleBalancesVM(state: SharingState): PeopleBalancesVM {
  const comps = computeAllShares(state);
  const summary = summarizeSharing(comps.map((c) => c.result));
  const totals = new Map(summary.people.map((p) => [p.id, p]));
  const people = state.people.map((p) => {
    const t = totals.get(p.id);
    return {
      ...personRef(p),
      owed: t?.owedNet ?? yen(0),
      received: t?.received ?? yen(0),
      outstanding: t?.outstanding ?? yen(0),
    };
  });
  return {
    people,
    totalOutstanding: yen(people.reduce((a, p) => a + Math.max(0, p.outstanding), 0)),
  };
}

export function refundStatusVM(state: SharingState, transactionId: string): RefundStatusVM {
  const tx = state.transactions.get(transactionId);
  if (!tx || tx.deletedAt !== null) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  if (tx.type === "refund") {
    const links = state.refundLinks.filter((l) => l.refundTransactionId === tx.id);
    const first = links[0];
    if (!first) {
      return {
        originalTransactionId: tx.id,
        lines: [],
        refunds: [
          { refundTransactionId: tx.id, date: toLocalDate(tx.date), amount: yen(tx.amount) },
        ],
        unlinked: true,
      };
    }
    return refundStatusVM(state, first.originalTransactionId);
  }
  if (tx.type !== "expense") {
    throw new DomainError("VALIDATION", "Chỉ giao dịch chi mới có hoàn tiền liên kết");
  }
  const lines = state.splitsByTx.get(tx.id) ?? [];
  const links = state.refundLinks
    .filter((l) => l.originalTransactionId === tx.id)
    .filter((l) => state.transactions.get(l.refundTransactionId)?.deletedAt === null);
  const wholeLinks = links.filter((l) => l.originalSplitId === null);
  const wholeAlloc = new Map<string, number>();
  for (const l of wholeLinks) {
    const alloc = allocateByWeights(
      yen(l.amount),
      lines.map((x) => x.amount),
    );
    lines.forEach((x, i) => wholeAlloc.set(x.id, (wholeAlloc.get(x.id) ?? 0) + (alloc[i] ?? 0)));
  }
  const statusLines = lines.map((line) => {
    const direct = links
      .filter((l) => l.originalSplitId === line.id)
      .reduce((a, l) => a + l.amount, 0);
    const refunded = direct + (wholeAlloc.get(line.id) ?? 0);
    const category = state.categories.get(line.categoryId);
    return {
      splitId: line.id as string | null,
      category: category ? categoryRefOf(category) : null,
      original: yen(line.amount),
      refunded: yen(refunded),
      refundable: yen(Math.max(0, line.amount - refunded)),
    };
  });
  return {
    originalTransactionId: tx.id,
    lines: statusLines,
    refunds: links
      .map((l) => ({ link: l, refund: state.transactions.get(l.refundTransactionId)! }))
      .map(({ link, refund }) => ({
        refundTransactionId: refund.id,
        date: toLocalDate(refund.date) as LocalDate,
        amount: yen(link.amount),
      })),
    unlinked: false,
  };
}

// ---------------------------------------------------------------------------
// Ghi: người
// ---------------------------------------------------------------------------

const normalizeName = (name: string) => name.normalize("NFKC").replace(/\s+/g, " ").trim();

/** Tạo người; trùng tên (không phân biệt hoa thường, chưa lưu trữ) thì trả người đã có (gửi lại an toàn). */
export async function createPerson(
  ex: Executor,
  name: string,
): Promise<{ person: PersonRef; replayed: boolean }> {
  const clean = normalizeName(name);
  const existing = (await ex.select().from(w3.people)).find(
    (p) =>
      p.archivedAt === null &&
      normalizeName(p.name).toLocaleLowerCase("vi") === clean.toLocaleLowerCase("vi"),
  );
  if (existing) return { person: personRef(existing), replayed: true };
  const [row] = await ex.insert(w3.people).values({ name: clean }).returning();
  return { person: personRef(row!), replayed: false };
}

export async function archivePerson(
  ex: Executor,
  id: string,
  archived: boolean,
): Promise<PersonRef> {
  const row = await ex.select().from(w3.people).where(eq(w3.people.id, id)).get();
  if (!row) throw new DomainError("NOT_FOUND", "Không tìm thấy người này");
  const [updated] = await ex
    .update(w3.people)
    .set({ archivedAt: archived ? (row.archivedAt ?? Date.now()) : null, updatedAt: Date.now() })
    .where(eq(w3.people.id, id))
    .returning();
  return personRef(updated!);
}

// ---------------------------------------------------------------------------
// Ghi: chia tiền
// ---------------------------------------------------------------------------

async function recompute(ex: Executor, shareId: string): Promise<ShareComputation> {
  const state = await loadSharingState(ex);
  const share = state.shares.find((x) => x.id === shareId);
  if (!share) throw new DomainError("NOT_FOUND", "Không tìm thấy bộ chia");
  return computeShare(state, share);
}

export async function upsertCostShare(
  ex: Executor,
  input: UpsertCostShareData,
): Promise<{ vm: CostShareVM; replayed: boolean }> {
  const split = await ex
    .select()
    .from(s.transactionSplits)
    .where(eq(s.transactionSplits.id, input.splitId))
    .get();
  if (!split) throw new DomainError("NOT_FOUND", "Không tìm thấy dòng chi");
  const tx = await ex
    .select()
    .from(s.transactions)
    .where(eq(s.transactions.id, split.transactionId))
    .get();
  if (!tx || tx.deletedAt !== null) throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch");
  if (tx.type !== "expense") {
    throw new DomainError("VALIDATION", "Chỉ chia tiền cho dòng của giao dịch chi", {
      splitId: ["Dòng này không thuộc giao dịch chi"],
    });
  }

  // Quy đổi người mới theo tên và kiểm người đã lưu trữ.
  const existingShare = await ex
    .select()
    .from(w3.costShares)
    .where(eq(w3.costShares.splitId, split.id))
    .get();
  const existingParticipants = existingShare
    ? await ex
        .select()
        .from(w3.costShareParticipants)
        .where(eq(w3.costShareParticipants.costShareId, existingShare.id))
    : [];
  const resolved: { personId: string; amount: number }[] = [];
  for (const p of input.participants) {
    let personId = p.personId ?? null;
    if (!personId && p.newPersonName)
      personId = (await createPerson(ex, p.newPersonName)).person.id;
    if (!personId) throw new DomainError("VALIDATION", "Chọn người hoặc nhập tên mới");
    const person = await ex.select().from(w3.people).where(eq(w3.people.id, personId)).get();
    if (!person) throw new DomainError("NOT_FOUND", "Không tìm thấy người này");
    if (person.archivedAt !== null && !existingParticipants.some((e) => e.personId === personId)) {
      throw new DomainError("ARCHIVED", `${person.name} đã được lưu trữ`);
    }
    resolved.push({ personId, amount: p.amount });
  }
  if (new Set(resolved.map((r) => r.personId)).size !== resolved.length) {
    throw new DomainError("VALIDATION", "Mỗi người chỉ một dòng", {
      participants: ["Mỗi người một dòng"],
    });
  }
  const sum = input.myShare + resolved.reduce((a, r) => a + r.amount, 0);
  if (sum !== split.amount) {
    const currency = await readCurrency(ex);
    const total = formatMoney(split.amount, currency);
    throw new DomainError(
      "VALIDATION",
      `Tổng các phần phải bằng ${total}. Đang lệch ${formatMoney(split.amount - sum, currency)}.`,
      { participants: [`Tổng các phần phải bằng ${total}`] },
    );
  }

  const now = Date.now();
  let shareId: string;
  let replayed = false;
  if (!existingShare) {
    const inserted = await ex
      .insert(w3.costShares)
      .values({
        kind: input.kind,
        transactionId: tx.id,
        splitId: split.id,
        totalAmount: split.amount,
        myShare: input.myShare,
        note: input.note ?? null,
      })
      .onConflictDoNothing({ target: w3.costShares.splitId })
      .returning();
    if (inserted[0]) {
      shareId = inserted[0].id;
    } else {
      // Có bản ghi vừa được tạo song song: cập nhật bản đó.
      const raced = await ex
        .select()
        .from(w3.costShares)
        .where(eq(w3.costShares.splitId, split.id))
        .get();
      if (!raced) throw new DomainError("CONFLICT", "Chia tiền đang được cập nhật, thử lại");
      shareId = raced.id;
    }
  } else {
    if (
      input.expectedUpdatedAt !== undefined &&
      input.expectedUpdatedAt !== existingShare.updatedAt
    ) {
      throw new DomainError("CONFLICT", "Bộ chia đã thay đổi ở nơi khác. Tải lại rồi sửa tiếp.");
    }
    shareId = existingShare.id;
  }

  const current = await ex
    .select()
    .from(w3.costShareParticipants)
    .where(eq(w3.costShareParticipants.costShareId, shareId));
  const byPerson = new Map(current.map((p) => [p.personId, p]));
  const keep = new Set(resolved.map((r) => r.personId));
  // Người bị bỏ: chỉ được khi chưa có khoản nhận lại.
  for (const old of current) {
    if (keep.has(old.personId)) continue;
    const linked = await ex
      .select({ id: w3.reimbursementLinks.id })
      .from(w3.reimbursementLinks)
      .where(eq(w3.reimbursementLinks.participantId, old.id))
      .get();
    if (linked) {
      throw new DomainError(
        "CONFLICT",
        "Người này đã có khoản nhận lại. Gỡ liên kết trước khi bỏ.",
      );
    }
    await ex.delete(w3.costShareParticipants).where(eq(w3.costShareParticipants.id, old.id));
  }
  let order = 0;
  for (const r of resolved) {
    const have = byPerson.get(r.personId);
    if (have) {
      await ex
        .update(w3.costShareParticipants)
        .set({ amount: r.amount, sortOrder: order })
        .where(eq(w3.costShareParticipants.id, have.id));
    } else {
      await ex.insert(w3.costShareParticipants).values({
        costShareId: shareId,
        personId: r.personId,
        amount: r.amount,
        sortOrder: order,
      });
    }
    order++;
  }
  const before = existingShare
    ? JSON.stringify([
        existingShare.kind,
        existingShare.myShare,
        existingShare.note,
        current.map((c) => [c.personId, c.amount]),
      ])
    : null;
  const after = JSON.stringify([
    input.kind,
    input.myShare,
    input.note ?? null,
    resolved.map((r) => [r.personId, r.amount]),
  ]);
  replayed = before === after;
  if (existingShare && !replayed) {
    await ex
      .update(w3.costShares)
      .set({ kind: input.kind, myShare: input.myShare, note: input.note ?? null, updatedAt: now })
      .where(eq(w3.costShares.id, shareId));
  } else if (existingShare && replayed) {
    // Không đổi gì: giữ nguyên updatedAt.
  }
  const comp = await recompute(ex, shareId);
  return { vm: costShareVM(await loadSharingState(ex), comp), replayed };
}

export async function deleteCostShare(
  ex: Executor,
  splitId: string,
): Promise<{ splitId: string; replayed: boolean }> {
  const share = await ex
    .select()
    .from(w3.costShares)
    .where(eq(w3.costShares.splitId, splitId))
    .get();
  if (!share) return { splitId, replayed: true };
  const parts = await ex
    .select({ id: w3.costShareParticipants.id })
    .from(w3.costShareParticipants)
    .where(eq(w3.costShareParticipants.costShareId, share.id));
  if (parts.length > 0) {
    const linked = await ex
      .select({ id: w3.reimbursementLinks.id })
      .from(w3.reimbursementLinks)
      .where(
        inArray(
          w3.reimbursementLinks.participantId,
          parts.map((p) => p.id),
        ),
      )
      .get();
    if (linked) {
      throw new DomainError("CONFLICT", "Bộ chia còn khoản nhận lại. Gỡ liên kết trước khi xóa.");
    }
  }
  await ex.delete(w3.costShares).where(eq(w3.costShares.id, share.id));
  return { splitId, replayed: false };
}

// ---------------------------------------------------------------------------
// Ghi: khoản nhận lại
// ---------------------------------------------------------------------------

export async function linkReimbursement(
  ex: Executor,
  input: { incomeTransactionId: string; links: { participantId: string; amount: number }[] },
): Promise<{ balances: PeopleBalancesVM; replayed: boolean }> {
  const income = await ex
    .select()
    .from(s.transactions)
    .where(eq(s.transactions.id, input.incomeTransactionId))
    .get();
  if (!income || income.deletedAt !== null) {
    throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch thu");
  }
  if (income.type !== "income") {
    throw new DomainError("VALIDATION", "Khoản nhận lại phải là giao dịch thu");
  }
  const ids = input.links.map((l) => l.participantId);
  if (new Set(ids).size !== ids.length) {
    throw new DomainError("VALIDATION", "Mỗi người một dòng");
  }
  const participants = await ex
    .select()
    .from(w3.costShareParticipants)
    .where(inArray(w3.costShareParticipants.id, ids));
  if (participants.length !== ids.length) {
    throw new DomainError("NOT_FOUND", "Không tìm thấy phần chia của người nhận");
  }
  let changed = false;
  const touchedShares = new Set<string>();
  for (const link of input.links) {
    const part = participants.find((p) => p.id === link.participantId)!;
    touchedShares.add(part.costShareId);
    const inserted = await ex
      .insert(w3.reimbursementLinks)
      .values({
        incomeTransactionId: income.id,
        participantId: link.participantId,
        amount: link.amount,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted[0]) {
      changed = true;
    } else {
      const res = await ex
        .update(w3.reimbursementLinks)
        .set({ amount: link.amount })
        .where(
          and(
            eq(w3.reimbursementLinks.incomeTransactionId, income.id),
            eq(w3.reimbursementLinks.participantId, link.participantId),
            sql`${w3.reimbursementLinks.amount} <> ${link.amount}`,
          ),
        )
        .returning({ id: w3.reimbursementLinks.id });
      if (res.length > 0) changed = true;
    }
  }
  // Σ liên kết của khoản thu ≤ số tiền khoản thu.
  const all = await ex
    .select()
    .from(w3.reimbursementLinks)
    .where(eq(w3.reimbursementLinks.incomeTransactionId, income.id));
  const issues = validateReceiptLinks(
    [{ id: income.id, amount: income.amount }],
    all.map((l) => ({
      id: l.id,
      receiptTransactionId: l.incomeTransactionId,
      personId: l.participantId,
      amount: l.amount,
    })),
  );
  if (issues.length > 0) throw new DomainError("VALIDATION", issueMessage(issues));
  const state = await loadSharingState(ex);
  for (const shareId of touchedShares) {
    const share = state.shares.find((x) => x.id === shareId)!;
    computeShare(state, share); // ném VALIDATION nếu bất biến vỡ
  }
  return { balances: peopleBalancesVM(state), replayed: !changed };
}

export async function unlinkReimbursement(
  ex: Executor,
  input: { incomeTransactionId: string; participantId: string },
): Promise<{ balances: PeopleBalancesVM; replayed: boolean }> {
  const deleted = await ex
    .delete(w3.reimbursementLinks)
    .where(
      and(
        eq(w3.reimbursementLinks.incomeTransactionId, input.incomeTransactionId),
        eq(w3.reimbursementLinks.participantId, input.participantId),
      ),
    )
    .returning({ id: w3.reimbursementLinks.id });
  return { balances: peopleBalancesVM(await loadSharingState(ex)), replayed: deleted.length === 0 };
}

// ---------------------------------------------------------------------------
// Ghi: liên kết hoàn tiền
// ---------------------------------------------------------------------------

export async function linkRefund(
  ex: Executor,
  input: {
    refundTransactionId: string;
    originalTransactionId: string;
    originalSplitId?: string | null | undefined;
    amount: number;
  },
): Promise<{ status: RefundStatusVM; replayed: boolean }> {
  const splitId = input.originalSplitId ?? null;
  const [refund, original] = await Promise.all([
    ex.select().from(s.transactions).where(eq(s.transactions.id, input.refundTransactionId)).get(),
    ex
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.id, input.originalTransactionId))
      .get(),
  ]);
  if (!refund || refund.deletedAt !== null)
    throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch hoàn tiền");
  if (!original || original.deletedAt !== null)
    throw new DomainError("NOT_FOUND", "Không tìm thấy giao dịch gốc");
  if (refund.type !== "refund")
    throw new DomainError("VALIDATION", "Đây không phải giao dịch hoàn tiền");
  if (original.type !== "expense")
    throw new DomainError("VALIDATION", "Giao dịch gốc phải là giao dịch chi");
  const lines = await ex
    .select()
    .from(s.transactionSplits)
    .where(eq(s.transactionSplits.transactionId, original.id));
  if (splitId !== null && !lines.some((l) => l.id === splitId)) {
    throw new DomainError("VALIDATION", "Dòng gốc không thuộc giao dịch chi này");
  }

  const inserted = await ex
    .insert(w3.refundLinks)
    .values({
      refundTransactionId: refund.id,
      originalTransactionId: original.id,
      originalSplitId: splitId,
      amount: input.amount,
    })
    .onConflictDoNothing()
    .returning();
  let changed = inserted.length > 0;
  if (!changed) {
    const res = await ex
      .update(w3.refundLinks)
      .set({ amount: input.amount })
      .where(
        and(
          eq(w3.refundLinks.refundTransactionId, refund.id),
          eq(w3.refundLinks.originalTransactionId, original.id),
          splitId === null
            ? isNull(w3.refundLinks.originalSplitId)
            : eq(w3.refundLinks.originalSplitId, splitId),
          sql`${w3.refundLinks.amount} <> ${input.amount}`,
        ),
      )
      .returning({ id: w3.refundLinks.id });
    changed = res.length > 0;
  }

  const state = await loadSharingState(ex);
  // Σ liên kết của khoản hoàn ≤ số tiền hoàn.
  const used = state.refundLinks
    .filter((l) => l.refundTransactionId === refund.id)
    .reduce((a, l) => a + l.amount, 0);
  if (used > refund.amount) {
    const money = (v: number) => formatMoney(v, state.currency);
    throw new DomainError(
      "VALIDATION",
      `Tổng liên kết vượt số tiền hoàn ${money(refund.amount)}.`,
      {
        amount: [`Tối đa ${money(refund.amount - (used - input.amount))}`],
      },
    );
  }
  // Σ hoàn theo dòng gốc ≤ số dòng gốc (không chia tiền: kiểm trực tiếp; có chia tiền: domain cũng kiểm).
  const status = refundStatusVM(state, original.id);
  if (status.lines.some((line) => line.refunded > line.original)) {
    throw new DomainError("VALIDATION", "Số hoàn vượt số tiền của dòng gốc.");
  }
  const totalOriginal = lines.reduce((a, l) => a + l.amount, 0);
  const totalRefunded = state.refundLinks
    .filter((l) => l.originalTransactionId === original.id)
    .filter((l) => state.transactions.get(l.refundTransactionId)?.deletedAt === null)
    .reduce((a, l) => a + l.amount, 0);
  if (totalRefunded > totalOriginal) {
    throw new DomainError("VALIDATION", "Tổng hoàn vượt số tiền giao dịch gốc.");
  }
  for (const sh of state.shares.filter((x) => x.transactionId === original.id))
    computeShare(state, sh);
  return { status, replayed: !changed };
}

export async function unlinkRefund(
  ex: Executor,
  input: {
    refundTransactionId: string;
    originalTransactionId: string;
    originalSplitId?: string | null | undefined;
  },
): Promise<{ status: RefundStatusVM; replayed: boolean }> {
  const splitId = input.originalSplitId ?? null;
  const deleted = await ex
    .delete(w3.refundLinks)
    .where(
      and(
        eq(w3.refundLinks.refundTransactionId, input.refundTransactionId),
        eq(w3.refundLinks.originalTransactionId, input.originalTransactionId),
        splitId === null
          ? isNull(w3.refundLinks.originalSplitId)
          : eq(w3.refundLinks.originalSplitId, splitId),
      ),
    )
    .returning({ id: w3.refundLinks.id });
  const state = await loadSharingState(ex);
  return {
    status: refundStatusVM(state, input.originalTransactionId),
    replayed: deleted.length === 0,
  };
}
