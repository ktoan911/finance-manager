/** Dựng `ImportPreviewVM` / `ImportResultVM` từ lô đã lưu (draft hoặc committed). */
import { and, asc, eq, inArray } from "drizzle-orm";
import {
  importMappingSchema,
  type ImportDuplicateMatchVM,
  type ImportPreviewVM,
  type ImportResultVM,
  type ImportRowIssueVM,
  type ImportRowVM,
} from "@/contracts/wave3/import";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import type { LocalDate } from "@/domain/dates";
import { DomainError } from "@/domain/errors";
import { yen, type Yen } from "@/domain/money";
import { balanceEffects } from "@/domain/transactions";
import type { Executor } from "./executor";
import { toLedgerTransaction } from "./mappers";
import { accountRef, categoryRef } from "./views/refs";

export type DecodeInfo = ImportPreviewVM["decode"];

const NON_DB_DECODE = (encoding: DecodeInfo["encoding"]): DecodeInfo => ({
  encoding,
  confidence: "certain",
  hadBom: encoding === "utf-8-bom",
  replacementCount: 0,
  alternatives: [],
});

export const dateRangeOf = (
  rows: readonly { date: string | null }[],
): { min: LocalDate; max: LocalDate } | null => {
  const dates = rows.map((r) => r.date).filter((d): d is string => d !== null);
  if (dates.length === 0) return null;
  dates.sort();
  return { min: dates[0] as LocalDate, max: dates[dates.length - 1] as LocalDate };
};

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export async function loadBatch(ex: Executor, batchId: string): Promise<w3.ImportBatchRow> {
  const batch = await ex
    .select()
    .from(w3.importBatches)
    .where(eq(w3.importBatches.id, batchId))
    .get();
  if (!batch) throw new DomainError("NOT_FOUND", "Không tìm thấy lần nhập");
  return batch;
}

export async function buildPreviewVM(
  ex: Executor,
  batchId: string,
  decode?: DecodeInfo,
): Promise<ImportPreviewVM> {
  const batch = await loadBatch(ex, batchId);
  const [rows, account, categories, rules] = await Promise.all([
    ex
      .select()
      .from(w3.importRows)
      .where(eq(w3.importRows.batchId, batchId))
      .orderBy(asc(w3.importRows.line)),
    ex.select().from(s.accounts).where(eq(s.accounts.id, batch.accountId)).get(),
    ex.select().from(s.categories),
    ex.select().from(w3.categoryRules),
  ]);
  if (!account) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  const catById = new Map(categories.map((c) => [c.id, c]));
  const ruleById = new Map(rules.map((r) => [r.id, r]));
  const byLine = new Map(rows.map((r) => [r.line, r]));

  const dupIds = [
    ...new Set(rows.map((r) => r.duplicateOfTransactionId).filter((x): x is string => x !== null)),
  ];
  const dupTx = new Map<string, { date: LocalDate; signedAmount: Yen; description: string }>();
  for (let i = 0; i < dupIds.length; i += 500) {
    const chunk = dupIds.slice(i, i + 500);
    const txs = await ex.select().from(s.transactions).where(inArray(s.transactions.id, chunk));
    for (const t of txs) {
      const effect = balanceEffects(toLedgerTransaction(t, [])).find(
        (e) => e.accountId === batch.accountId,
      );
      dupTx.set(t.id, {
        date: t.date as LocalDate,
        signedAmount: yen(effect?.amount ?? 0),
        description: t.merchant ?? t.note ?? "",
      });
    }
  }

  const rowVMs: ImportRowVM[] = rows.map((r) => {
    const duplicates: ImportDuplicateMatchVM[] = [];
    const by = r.status === "possible_duplicate" ? "fingerprint" : "external_id";
    if (r.duplicateOfTransactionId) {
      const t = dupTx.get(r.duplicateOfTransactionId);
      duplicates.push({
        source: "existing",
        by,
        transactionId: r.duplicateOfTransactionId,
        line: null,
        date: t?.date ?? null,
        signedAmount: t?.signedAmount ?? null,
        description: t?.description ?? null,
      });
    }
    if (r.duplicateOfLine !== null) {
      const other = byLine.get(r.duplicateOfLine);
      duplicates.push({
        source: "file",
        by,
        transactionId: null,
        line: r.duplicateOfLine,
        date: (other?.date as LocalDate | null) ?? null,
        signedAmount: other?.signedAmount === null || !other ? null : yen(other.signedAmount),
        description: other?.description ?? null,
      });
    }
    const cat = r.suggestedCategoryId ? catById.get(r.suggestedCategoryId) : undefined;
    const rule = r.suggestedByRuleId ? ruleById.get(r.suggestedByRuleId) : undefined;
    return {
      line: r.line,
      cells: parseJson<string[]>(r.raw, []),
      status: r.status,
      date: r.date,
      signedAmount: r.signedAmount === null ? null : yen(r.signedAmount),
      description: r.description,
      externalId: r.externalId,
      note: r.note,
      balance: r.balance === null ? null : yen(r.balance),
      issues: parseJson<ImportRowIssueVM[]>(r.errors, []),
      duplicates,
      suggestedCategory: cat ? categoryRef(cat) : null,
      suggestedByRule: rule ? { id: rule.id, name: rule.name } : null,
      decision: r.decision,
    };
  });

  const count = (status: w3.ImportRowRow["status"]) =>
    rows.filter((r) => r.status === status).length;
  const mapping = importMappingSchema.parse(parseJson(batch.mapping, {}));
  return {
    batchId: batch.id,
    idempotencyKey: batch.idempotencyKey,
    account: accountRef(account),
    fileName: batch.fileName,
    decode: decode ?? NON_DB_DECODE(batch.encoding),
    delimiter: batch.delimiter,
    header: mapping.hasHeader ? (mapping.headers ?? null) : null,
    mapping,
    mappingIssues: [],
    rows: rowVMs,
    counts: {
      total: rows.length,
      new: count("new"),
      error: count("error"),
      alreadyExists: count("already_exists"),
      externalIdConflict: count("external_id_conflict"),
      possibleDuplicate: count("possible_duplicate"),
      undecided: rows.filter((r) => r.decision === null).length,
    },
    dateRange: dateRangeOf(rows.filter((r) => r.status !== "error")),
    alreadyImportedBatchId: batch.status === "committed" ? batch.id : null,
  };
}

export async function buildResultVM(ex: Executor, batchId: string): Promise<ImportResultVM> {
  const batch = await loadBatch(ex, batchId);
  if (batch.status !== "committed" || batch.committedAt === null) {
    throw new DomainError("CONFLICT", "Lần nhập chưa được xác nhận");
  }
  const imported = await ex
    .select()
    .from(w3.importRows)
    .where(and(eq(w3.importRows.batchId, batchId)))
    .orderBy(asc(w3.importRows.line));
  const done = imported.filter((r) => r.transactionId !== null);
  return {
    batchId,
    importedCount: batch.importedCount,
    skippedCount: batch.skippedCount,
    keptBothCount: done.filter((r) => r.decision === "keep_both").length,
    transactionIds: done.map((r) => r.transactionId as string),
    dateRange: dateRangeOf(done),
    committedAt: batch.committedAt,
  };
}
