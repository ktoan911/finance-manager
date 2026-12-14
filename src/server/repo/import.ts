/**
 * Nhập CSV (D13.5): xem trước tạo lô `draft` (kiểm từng dòng, nghi trùng, gợi ý danh mục), xác nhận ghi cả lô
 * trong MỘT transaction. Chống trùng chắc chắn dựa vào UNIQUE(account_id, external_id) và
 * UNIQUE(import_batches.idempotency_key); fingerprint chỉ để gợi ý.
 */
import { createHash } from "node:crypto";
import { and, asc, eq, gte, inArray, isNull, lt, lte, ne, or } from "drizzle-orm";
import {
  MAX_IMPORT_ROWS,
  importMappingSchema,
  type CommitImportData,
  type ImportMappingData,
  type ImportPreviewVM,
  type ImportProfileVM,
  type ImportResultVM,
  type PreviewImportData,
  type SaveImportProfileInput,
} from "@/contracts/wave3/import";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import * as planning from "@/db/planning-schema";
import { diffDays, type LocalDate } from "@/domain/dates";
import { DomainError, FieldErrorCollector } from "@/domain/errors";
import {
  classifyDuplicates,
  importIdempotencyKey,
  parseMappingProfile,
  readCsv,
  rebindMappingToHeader,
  suggestMapping,
  validateMapping,
  validateRows,
  type ExistingTransaction,
  type ImportedRow,
  type ImportMapping,
  type RowResult,
} from "@/domain/import";
import {
  assertValidTransactionDraft,
  balanceEffects,
  type AccountInfo,
  type CategoryInfo,
} from "@/domain/transactions";
import type { Executor } from "./executor";
import { isUniqueViolation } from "./executor";
import { toLedgerTransaction } from "./mappers";
import { closedPeriodsContaining } from "./periods";
import * as plannedRepo from "./planned";
import { flagPeriods } from "./review-flags";
import { loadMerchantHistory } from "./import-history";
import { listRuleRows, rulesForAccount, suggestFromRules } from "./rules";
import {
  buildPreviewVM,
  buildResultVM,
  dateRangeOf,
  loadBatch,
  type DecodeInfo,
} from "./import-views";

const CHUNK = 100;
const norm = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

// ---------------------------------------------------------------------------
// Hồ sơ nhập
// ---------------------------------------------------------------------------

function profileVM(row: w3.ImportProfileRow): ImportProfileVM {
  return {
    id: row.id,
    accountId: row.accountId,
    name: row.name,
    mapping: importMappingSchema.parse(JSON.parse(row.mapping)),
    updatedAt: row.updatedAt,
  };
}

export async function listProfiles(ex: Executor, accountId: string): Promise<ImportProfileVM[]> {
  const rows = await ex
    .select()
    .from(w3.importProfiles)
    .where(and(eq(w3.importProfiles.accountId, accountId), isNull(w3.importProfiles.archivedAt)))
    .orderBy(asc(w3.importProfiles.name));
  return rows.map(profileVM);
}

/** Lưu hồ sơ: có `id` thì sửa, không thì tạo; cùng (tài khoản, tên) thì cập nhật hồ sơ đó (upsert). */
export async function saveProfile(
  ex: Executor,
  input: SaveImportProfileInput & { mapping: ImportMappingData },
): Promise<ImportProfileVM> {
  const account = await ex
    .select()
    .from(s.accounts)
    .where(eq(s.accounts.id, input.accountId))
    .get();
  if (!account) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  if (account.archivedAt !== null) throw new DomainError("ARCHIVED", "Tài khoản đã lưu trữ");
  const issues = validateMapping(input.mapping as ImportMapping);
  if (issues.length > 0) {
    throw new DomainError("VALIDATION", "Ánh xạ cột chưa hợp lệ", {
      mapping: issues.map((i) => i.message),
    });
  }
  const json = JSON.stringify(input.mapping);
  const name = input.name.trim();
  if (input.id) {
    const current = await ex
      .select()
      .from(w3.importProfiles)
      .where(eq(w3.importProfiles.id, input.id))
      .get();
    if (!current || current.accountId !== input.accountId) {
      throw new DomainError("NOT_FOUND", "Không tìm thấy hồ sơ nhập");
    }
    try {
      const [row] = await ex
        .update(w3.importProfiles)
        .set({ name, mapping: json, archivedAt: null })
        .where(eq(w3.importProfiles.id, input.id))
        .returning();
      return profileVM(row!);
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "Đã có hồ sơ cùng tên");
      throw error;
    }
  }
  const [row] = await ex
    .insert(w3.importProfiles)
    .values({ accountId: input.accountId, name, mapping: json })
    .onConflictDoUpdate({
      target: [w3.importProfiles.accountId, w3.importProfiles.name],
      set: { mapping: json, archivedAt: null, updatedAt: Date.now() },
    })
    .returning();
  return profileVM(row!);
}

// ---------------------------------------------------------------------------
// Xem trước
// ---------------------------------------------------------------------------

const ZERO_MAPPING: ImportMappingData = {
  version: 1,
  hasHeader: true,
  dateOrder: "auto",
  dateColumn: 0,
  amount: { kind: "signed", column: 1, negativeIs: "outflow" },
};

type CatInfo = s.CategoryRow;
const compatible = (direction: "out" | "in", cat: CatInfo) =>
  direction === "out" ? cat.kind === "expense" : true;

interface ExistingSet {
  existing: ExistingTransaction[];
  /** Chuyển nội bộ đã có chạm tài khoản, theo `ngày|số tiền có dấu` → id (để ghép cặp, tránh nhập hai lần). */
  transfers: Map<string, string>;
}

async function loadExisting(
  ex: Executor,
  accountId: string,
  valid: readonly ImportedRow[],
): Promise<ExistingSet> {
  if (valid.length === 0) return { existing: [], transfers: new Map() };
  const dates = valid.map((r) => r.date).sort();
  const min = dates[0] as LocalDate;
  const max = dates[dates.length - 1] as LocalDate;
  const involves = or(
    eq(s.transactions.accountId, accountId),
    eq(s.transactions.toAccountId, accountId),
  );
  const byDate = await ex
    .select()
    .from(s.transactions)
    .where(
      and(
        involves,
        gte(s.transactions.date, min),
        lte(s.transactions.date, max),
        isNull(s.transactions.deletedAt),
      ),
    );
  const ids = [...new Set(valid.map((r) => r.externalId).filter((x): x is string => x !== null))];
  const rows = new Map(byDate.map((t) => [t.id, t]));
  // UNIQUE(account_id, external_id) áp cả cho giao dịch đã xóa mềm nên tra không lọc `deleted_at`.
  for (let i = 0; i < ids.length; i += 500) {
    const hit = await ex
      .select()
      .from(s.transactions)
      .where(
        and(
          eq(s.transactions.accountId, accountId),
          inArray(s.transactions.externalId, ids.slice(i, i + 500)),
        ),
      );
    for (const t of hit) rows.set(t.id, t);
  }
  const out: ExistingTransaction[] = [];
  const transfers = new Map<string, string>();
  for (const t of rows.values()) {
    const effect = balanceEffects(toLedgerTransaction(t, [])).find(
      (e) => e.accountId === accountId,
    );
    if (!effect) continue;
    if (t.type === "transfer" && t.deletedAt === null) {
      transfers.set(`${t.date}|${effect.amount}`, t.id);
    }
    out.push({
      id: t.id,
      externalId: t.accountId === accountId ? t.externalId : null,
      date: t.date as LocalDate,
      signedAmount: effect.amount,
      description: t.merchant ?? t.note ?? "",
    });
  }
  return { existing: out, transfers };
}

export interface PreviewParams {
  input: PreviewImportData;
  bytes: Uint8Array;
}

type InsertRow = typeof w3.importRows.$inferInsert;
type InsertBatch = typeof w3.importBatches.$inferInsert;

/** Kết quả tính toán (đọc + CPU) của bản xem trước, chưa ghi gì. */
export type PreviewPlan =
  | { kind: "committed"; batchId: string; decode: DecodeInfo }
  | {
      kind: "draft";
      batch: InsertBatch;
      rows: Omit<InsertRow, "batchId">[];
      decode: DecodeInfo;
      mappingIssues: { code: string; message: string }[];
    };

/**
 * Bước 1 của xem trước: đọc tệp, kiểm từng dòng, chống trùng, chạy quy tắc gợi ý. CHỈ ĐỌC DB và chạy CPU, nên
 * gọi NGOÀI `withWriteTransaction` (không giữ khóa ghi trong lúc phân tích/so khớp quy tắc, IMP-1).
 */
export async function planPreview(
  ex: Executor,
  { input, bytes }: PreviewParams,
): Promise<PreviewPlan> {
  const account = await ex
    .select()
    .from(s.accounts)
    .where(eq(s.accounts.id, input.accountId))
    .get();
  if (!account) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  if (account.archivedAt !== null) throw new DomainError("ARCHIVED", "Tài khoản đã lưu trữ");

  // 1. Ánh xạ khởi đầu: truyền vào > hồ sơ > đoán từ tiêu đề.
  let base: ImportMapping | null = (input.mapping as ImportMapping | undefined) ?? null;
  let profileMapping: ImportMapping | null = null;
  if (!base && input.profileId) {
    const p = await ex
      .select()
      .from(w3.importProfiles)
      .where(eq(w3.importProfiles.id, input.profileId))
      .get();
    if (!p || p.accountId !== input.accountId) {
      throw new DomainError("NOT_FOUND", "Không tìm thấy hồ sơ nhập");
    }
    const parsed = parseMappingProfile(p.mapping);
    if (!parsed.ok) throw new DomainError("VALIDATION", parsed.message);
    profileMapping = parsed.mapping;
  }
  const seed = base ?? profileMapping;
  const encoding = input.encoding ?? seed?.encoding;
  const delimiter = input.delimiter ?? seed?.delimiter;
  const read = readCsv(bytes, {
    ...(encoding ? { encoding } : {}),
    ...(delimiter ? { delimiter } : {}),
    ...(seed ? { hasHeader: seed.hasHeader } : {}),
    // Dừng phân tích sớm với tệp bom nhiều triệu dòng (IMP-5): tiêu đề + MAX + 1 bản ghi là đủ để từ chối.
    maxRecords: MAX_IMPORT_ROWS + 2,
  });
  if (read.errors.length > 0) {
    const e = read.errors[0]!;
    throw new DomainError(
      "VALIDATION",
      e.code === "empty"
        ? "Tệp không có dòng dữ liệu."
        : "Không đọc được tệp CSV. Chọn tệp khác hoặc kiểm tra mã hóa.",
      { file: [e.message] },
    );
  }
  if (read.data.length === 0) {
    throw new DomainError("VALIDATION", "Tệp không có dòng dữ liệu.", {
      file: ["Tệp không có dòng dữ liệu."],
    });
  }
  if (read.truncated || read.data.length > MAX_IMPORT_ROWS) {
    throw new DomainError("VALIDATION", `Tệp vượt giới hạn ${MAX_IMPORT_ROWS} dòng.`, {
      file: [`Tệp vượt giới hạn ${MAX_IMPORT_ROWS} dòng.`],
    });
  }
  const headerCells = read.header?.cells;
  if (!base && profileMapping) {
    if (headerCells) {
      const rebound = rebindMappingToHeader(profileMapping, headerCells);
      base = rebound.ok ? rebound.mapping : null;
    } else base = profileMapping;
  }
  if (!base && headerCells) base = suggestMapping(headerCells);

  const resolved = base !== null;
  const mapping: ImportMapping = {
    ...(base ?? { ...ZERO_MAPPING }),
    version: 1,
    encoding: read.decoded.encoding,
    delimiter: read.delimiter,
    hasHeader: read.hasHeader,
    ...(headerCells ? { headers: headerCells.map((h) => h.slice(0, 200)) } : {}),
  };
  if (!headerCells) delete mapping.headers;
  const key = importIdempotencyKey(bytes, input.accountId, mapping);
  const decode: DecodeInfo = {
    encoding: read.decoded.encoding,
    confidence: read.decoded.confidence,
    hadBom: read.decoded.hadBom,
    replacementCount: read.decoded.replacementCount,
    alternatives: read.decoded.alternatives,
  };

  const existingBatch = await ex
    .select()
    .from(w3.importBatches)
    .where(eq(w3.importBatches.idempotencyKey, key))
    .get();
  if (existingBatch?.status === "committed") {
    return { kind: "committed", batchId: existingBatch.id, decode };
  }

  // 2. Kiểm từng dòng (chỉ khi ánh xạ đủ).
  const columnCount = read.header?.cells.length ?? read.data[0]?.cells.length ?? 0;
  const mappingIssues = resolved
    ? validateMapping(mapping, columnCount)
    : [{ code: "missing_date", message: "Chọn cột ngày, tài khoản và số tiền." }];
  const results: RowResult[] =
    mappingIssues.length === 0
      ? validateRows(read.data, mapping, { expectedColumns: columnCount })
      : [];
  const valid = results.flatMap((r) => (r.ok ? [r.row] : []));

  // 3. Chống trùng + gợi ý danh mục.
  const { existing, transfers } = await loadExisting(ex, input.accountId, valid);
  const dups = new Map(
    classifyDuplicates(valid, input.accountId, existing).map((d) => [d.line, d]),
  );
  const cats = new Map((await ex.select().from(s.categories)).map((c) => [c.id, c]));
  const ruleRows = rulesForAccount(await listRuleRows(ex), input.accountId);
  const activeCats = [...cats.values()].filter((c) => c.archivedAt === null);
  // UX #13: sau quy tắc, gợi ý theo lịch sử cửa hàng (tất định, không gọi AI).
  const history = await loadMerchantHistory(ex, new Set(activeCats.map((c) => c.id)));

  const accountsById = new Map((await ex.select().from(s.accounts)).map((a) => [a.id, a]));
  const suggest = (
    row: ImportedRow,
  ): { categoryId: string | null; ruleId: string | null } | null => {
    if (row.categoryName) {
      const n = norm(row.categoryName);
      const hit = activeCats.find((c) => norm(c.name) === n && compatible(row.direction, c));
      if (hit) return { categoryId: hit.id, ruleId: null };
    }
    const found = suggestFromRules(
      row.description,
      ruleRows,
      cats,
      (c) => compatible(row.direction, c),
      accountsById,
    );
    if (found) return { categoryId: found.categoryId, ruleId: found.rule.id };
    const fromHistory = history.suggest(row.description, row.direction);
    const cat = fromHistory ? cats.get(fromHistory) : undefined;
    return cat && compatible(row.direction, cat) ? { categoryId: cat.id, ruleId: null } : null;
  };

  // Dòng đã có chuyển nội bộ cùng ngày/số tiền (ví dụ nhập từ sao kê của tài khoản đối ứng): nghi trùng.
  for (const d of dups.values()) {
    if (d.verdict !== "new") continue;
    const row = valid.find((v) => v.line === d.line);
    const hit = row ? transfers.get(`${row.date}|${row.signedAmount}`) : undefined;
    if (hit) {
      d.verdict = "possible_duplicate";
      d.matches.push({ source: "existing", transactionId: hit, by: "fingerprint" });
    }
  }

  const sha = sha256Hex(bytes);
  const minMax = dateRangeOf(valid);
  const batchValues: InsertBatch = {
    accountId: input.accountId,
    profileId: input.profileId ?? null,
    idempotencyKey: key,
    fileName: input.fileName,
    fileSha256: sha,
    fileSize: bytes.byteLength,
    encoding: read.decoded.encoding,
    delimiter: read.delimiter,
    mapping: JSON.stringify(mapping),
    status: "draft" as const,
    rowCount: results.length,
    importedCount: 0,
    skippedCount: 0,
    errorCount: results.length - valid.length,
    duplicateCount: [...dups.values()].filter((d) => d.verdict !== "new").length,
    minDate: minMax?.min ?? null,
    maxDate: minMax?.max ?? null,
    committedAt: null,
  };
  const rows: Omit<InsertRow, "batchId">[] = results.map((r) => {
    if (!r.ok) {
      return {
        line: r.line,
        raw: JSON.stringify(r.cells),
        status: "error" as const,
        errors: JSON.stringify(r.issues),
        decision: null,
      };
    }
    const row = r.row;
    const d = dups.get(row.line)!;
    const sug = row.externalId !== null && d.verdict === "already_exists" ? null : suggest(row);
    const existingMatch = d.matches.find((m) => m.source === "existing");
    const fileMatch = d.matches.find((m) => m.source === "file");
    return {
      line: row.line,
      raw: JSON.stringify(r.cells),
      date: row.date,
      signedAmount: row.signedAmount,
      description: row.description === "" ? null : row.description.slice(0, 500),
      externalId: row.externalId === null ? null : row.externalId.slice(0, 200),
      note: row.note === "" ? null : row.note.slice(0, 500),
      categoryName: row.categoryName === null ? null : row.categoryName.slice(0, 100),
      balance: row.balance,
      fingerprint: d.fingerprint,
      suggestedCategoryId: sug?.categoryId ?? null,
      suggestedByRuleId: sug?.ruleId ?? null,
      status: d.verdict,
      errors: "[]",
      duplicateOfTransactionId:
        existingMatch?.source === "existing" ? existingMatch.transactionId : null,
      duplicateOfLine: fileMatch?.source === "file" ? fileMatch.line : null,
      decision:
        d.verdict === "new"
          ? ("import" as const)
          : d.verdict === "already_exists"
            ? ("skip" as const)
            : null,
    };
  });
  return {
    kind: "draft",
    batch: batchValues,
    rows,
    decode,
    mappingIssues: mappingIssues.map((i) => ({ code: i.code, message: i.message })),
  };
}

const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Bước 2 của xem trước: ghi lô `draft` + các dòng (hoặc dùng lại lô cùng khóa) rồi dựng VM. Gọi trong
 * `withWriteTransaction`. Cũng dọn rác (IMP-5): dòng của lô đã bỏ và lô nháp quá 7 ngày.
 */
export async function persistPreview(ex: Executor, plan: PreviewPlan): Promise<ImportPreviewVM> {
  if (plan.kind === "committed") return buildPreviewVM(ex, plan.batchId, plan.decode);
  const { batch: batchValues, rows: planned, decode } = plan;
  const existingBatch = await ex
    .select()
    .from(w3.importBatches)
    .where(eq(w3.importBatches.idempotencyKey, batchValues.idempotencyKey))
    .get();
  if (existingBatch?.status === "committed") {
    return buildPreviewVM(ex, existingBatch.id, decode);
  }
  const sha = batchValues.fileSha256;
  const accountId = batchValues.accountId;
  let batchId: string;
  if (existingBatch) {
    batchId = existingBatch.id;
    await ex.delete(w3.importRows).where(eq(w3.importRows.batchId, batchId));
    await ex.update(w3.importBatches).set(batchValues).where(eq(w3.importBatches.id, batchId));
  } else {
    const [row] = await ex.insert(w3.importBatches).values(batchValues).returning();
    batchId = row!.id;
    // Bản nháp cũ của cùng tệp (ánh xạ khác) không còn ý nghĩa.
    await ex
      .update(w3.importBatches)
      .set({ status: "abandoned" })
      .where(
        and(
          eq(w3.importBatches.accountId, accountId),
          eq(w3.importBatches.fileSha256, sha),
          eq(w3.importBatches.status, "draft"),
          ne(w3.importBatches.id, batchId),
        ),
      );
  }

  // Dọn rác (IMP-5): dòng của lô đã bỏ; lô nháp quá hạn (xóa cascade dòng).
  await ex
    .delete(w3.importRows)
    .where(
      inArray(
        w3.importRows.batchId,
        ex
          .select({ id: w3.importBatches.id })
          .from(w3.importBatches)
          .where(eq(w3.importBatches.status, "abandoned")),
      ),
    );
  await ex
    .delete(w3.importBatches)
    .where(
      and(
        eq(w3.importBatches.status, "draft"),
        lt(w3.importBatches.createdAt, Date.now() - DRAFT_TTL_MS),
        ne(w3.importBatches.id, batchId),
      ),
    );

  const insertRows: InsertRow[] = planned.map((r) => ({ ...r, batchId }));
  for (let i = 0; i < insertRows.length; i += CHUNK) {
    await ex.insert(w3.importRows).values(insertRows.slice(i, i + CHUNK));
  }

  const vm = await buildPreviewVM(ex, batchId, decode);
  return { ...vm, mappingIssues: plan.mappingIssues };
}

// ---------------------------------------------------------------------------
// Xác nhận
// ---------------------------------------------------------------------------

export interface CommitOutcome {
  result: ImportResultVM;
  replayed: boolean;
  flaggedPeriodIds: string[];
}

export async function commitImportWrite(
  ex: Executor,
  input: CommitImportData,
  now: number,
): Promise<CommitOutcome> {
  const batch = await loadBatch(ex, input.batchId);
  if (batch.idempotencyKey !== input.idempotencyKey) {
    throw new DomainError("CONFLICT", "Khóa nhập không khớp với lần nhập này.");
  }
  if (batch.status === "committed") {
    return { result: await buildResultVM(ex, batch.id), replayed: true, flaggedPeriodIds: [] };
  }
  if (batch.status === "abandoned") {
    throw new DomainError("CONFLICT", "Lần nhập này đã bị bỏ. Hãy xem trước lại tệp.");
  }

  const account = await ex
    .select()
    .from(s.accounts)
    .where(eq(s.accounts.id, batch.accountId))
    .get();
  if (!account) throw new DomainError("NOT_FOUND", "Không tìm thấy tài khoản");
  if (account.archivedAt !== null) throw new DomainError("ARCHIVED", "Tài khoản đã lưu trữ");

  const rows = await ex
    .select()
    .from(w3.importRows)
    .where(eq(w3.importRows.batchId, batch.id))
    .orderBy(asc(w3.importRows.line));
  const byLine = new Map(rows.map((r) => [r.line, r]));
  const errors = new FieldErrorCollector();
  const key = (line: number) => `decisions.${line}`;

  // Quyết định hiệu lực = quyết định gửi lên, nếu không có thì quyết định đã lưu.
  const given = new Map<number, CommitImportData["decisions"][number]>();
  for (const d of input.decisions) {
    if (!byLine.has(d.line))
      errors.add(key(d.line), `Dòng ${d.line}: không có trong lần nhập này.`);
    else given.set(d.line, d);
  }
  const cats = new Map((await ex.select().from(s.categories)).map((c) => [c.id, c]));
  type Plan = {
    row: w3.ImportRowRow;
    decision: "import" | "keep_both";
    /** null với chuyển nội bộ. */
    categoryId: string | null;
    type: "income" | "expense" | "refund" | "transfer";
    /** Tài khoản đối ứng của chuyển nội bộ. */
    counterId: string | null;
  };
  const accounts = new Map((await ex.select().from(s.accounts)).map((a) => [a.id, a]));
  const ruleById = new Map((await ex.select().from(w3.categoryRules)).map((r) => [r.id, r]));
  const plan: Plan[] = [];
  const skipLines: number[] = [];
  let undecided = 0;

  for (const row of rows) {
    const d = given.get(row.line);
    const decision = d?.decision ?? row.decision;
    if (decision === null) {
      undecided++;
      continue;
    }
    if (decision === "skip") {
      skipLines.push(row.line);
      continue;
    }
    if (row.status === "error") {
      errors.add(
        key(row.line),
        `Dòng ${row.line}: dòng lỗi không nhập được. Sửa hoặc bỏ qua dòng này.`,
      );
      continue;
    }
    if (row.status === "already_exists" || row.status === "external_id_conflict") {
      errors.add(
        key(row.line),
        `Dòng ${row.line}: mã ngoài ${row.externalId ?? ""} đã được dùng, chỉ có thể bỏ qua.`,
      );
      continue;
    }
    if (decision === "keep_both" && row.status !== "possible_duplicate") {
      errors.add(key(row.line), `Dòng ${row.line}: chỉ giữ cả hai khi dòng có thể trùng.`);
      continue;
    }
    const direction: "out" | "in" = (row.signedAmount as number) < 0 ? "out" : "in";
    // Quy tắc loại `transfer` đã gợi ý cho dòng và người dùng không chọn gì khác → nhập thành chuyển nội bộ.
    let transferId = d?.transferAccountId ?? null;
    if (d?.transferAccountId === undefined && !d?.categoryId && row.suggestedByRuleId) {
      const rr = ruleById.get(row.suggestedByRuleId);
      if (rr?.kind === "transfer" && rr.transferAccountId) transferId = rr.transferAccountId;
    }
    if (transferId) {
      // Chuyển nội bộ (D5): không phải chi/thu, không có danh mục.
      const counter = accounts.get(transferId);
      if (!counter || counter.id === account.id) {
        errors.add(key(row.line), `Dòng ${row.line}: cần hai tài khoản khác nhau.`);
      } else if (counter.archivedAt !== null) {
        errors.add(key(row.line), `Dòng ${row.line}: chọn tài khoản đang dùng.`);
      } else {
        plan.push({ row, decision, categoryId: null, type: "transfer", counterId: counter.id });
      }
      continue;
    }
    const categoryId = d?.categoryId ?? row.categoryId ?? row.suggestedCategoryId;
    const cat = categoryId ? cats.get(categoryId) : undefined;
    if (!cat || cat.archivedAt !== null || !compatible(direction, cat)) {
      errors.add(key(row.line), `Dòng ${row.line}: chọn danh mục đang dùng.`);
      continue;
    }
    plan.push({
      row,
      decision,
      categoryId: cat.id,
      type: direction === "out" ? "expense" : cat.kind === "income" ? "income" : "refund",
      counterId: null,
    });
  }
  if (undecided > 0) {
    errors.add("decisions", `Còn ${undecided} dòng cần sửa hoặc quyết định.`);
  }
  if (plan.length === 0 && errors.isEmpty) {
    errors.add("decisions", "Không còn dòng để nhập.");
  }
  errors.throwIfAny("Chưa thể xác nhận nhập");

  /** Tài khoản nguồn/đích của giao dịch sắp ghi: chuyển tiền vào thì nguồn là tài khoản đối ứng. */
  const ends = (p: Plan) => {
    if (p.type !== "transfer") return { from: account.id, to: null as string | null };
    return (p.row.signedAmount as number) < 0
      ? { from: account.id, to: p.counterId }
      : { from: p.counterId as string, to: account.id };
  };
  /**
   * Mã ngoài chỉ gắn vào `account_id` của giao dịch (UNIQUE theo tài khoản): với chuyển nội bộ tiền VÀO,
   * `account_id` là tài khoản đối ứng nên không gắn mã ngoài (chống trùng dựa vào fingerprint + ghép cặp).
   */
  const externalIdOf = (p: Plan) => (ends(p).from === account.id ? p.row.externalId : null);

  // Kiểm lại ở thời điểm ghi: mã ngoài vừa bị dùng bởi giao dịch khác.
  const ext = plan.map(externalIdOf).filter((x): x is string => x !== null);
  for (let i = 0; i < ext.length; i += 500) {
    const hit = await ex
      .select({ externalId: s.transactions.externalId })
      .from(s.transactions)
      .where(
        and(
          eq(s.transactions.accountId, batch.accountId),
          inArray(s.transactions.externalId, ext.slice(i, i + 500)),
        ),
      );
    for (const h of hit) {
      for (const p of plan.filter((x) => externalIdOf(x) === h.externalId)) {
        errors.add(
          key(p.row.line),
          `Dòng ${p.row.line}: mã ngoài ${h.externalId} vừa được dùng. Xem trước lại.`,
        );
      }
    }
  }
  errors.throwIfAny("Dữ liệu đã đổi từ lúc xem trước. Kiểm tra các dòng được đánh dấu.");

  // Kiểm nghiệp vụ D5 một lần cho từng dòng (ngày trước ngày số dư đầu, danh mục…).
  const accountInfos = new Map<string, AccountInfo>(
    [...accounts.values()].map((a) => [
      a.id,
      {
        id: a.id,
        type: a.type,
        openingDate: a.openingDate as LocalDate,
        archived: a.archivedAt !== null,
      },
    ]),
  );
  const catInfo = new Map<string, CategoryInfo>(
    [...cats.values()].map((c) => [
      c.id,
      { id: c.id, kind: c.kind, archived: c.archivedAt !== null },
    ]),
  );
  for (const p of plan) {
    try {
      const amount = Math.abs(p.row.signedAmount as number);
      const { from, to } = ends(p);
      assertValidTransactionDraft(
        {
          type: p.type,
          date: p.row.date as LocalDate,
          amount,
          accountId: from,
          ...(to ? { toAccountId: to } : {}),
          splits: p.categoryId ? [{ categoryId: p.categoryId, amount }] : [],
        },
        { accounts: accountInfos, categories: catInfo },
      );
    } catch (error) {
      if (error instanceof DomainError) {
        for (const msgs of Object.values(error.fieldErrors ?? {})) {
          for (const m of msgs) errors.add(key(p.row.line), `Dòng ${p.row.line}: ${m}.`);
        }
        if (!error.fieldErrors) errors.add(key(p.row.line), `Dòng ${p.row.line}: ${error.message}`);
      } else throw error;
    }
  }
  errors.throwIfAny("Chưa thể xác nhận nhập");

  // Ghi giao dịch + dòng tách theo lô; UNIQUE bắt mọi xung đột còn sót.
  const txIds = plan.map(() => crypto.randomUUID());
  try {
    for (let i = 0; i < plan.length; i += CHUNK) {
      const slice = plan.slice(i, i + CHUNK);
      await ex.insert(s.transactions).values(
        slice.map((p, j) => ({
          id: txIds[i + j] as string,
          type: p.type,
          date: p.row.date as LocalDate,
          amount: Math.abs(p.row.signedAmount as number),
          accountId: ends(p).from,
          toAccountId: ends(p).to,
          merchant: p.row.description,
          note: p.row.note,
          externalId: externalIdOf(p),
          idempotencyKey: `import:${batch.idempotencyKey}:${p.row.line}`,
        })),
      );
      const withSplits = slice
        .map((p, j) => ({ p, id: txIds[i + j] as string }))
        .filter((x) => x.p.categoryId !== null);
      if (withSplits.length > 0) {
        await ex.insert(s.transactionSplits).values(
          withSplits.map(({ p, id }) => ({
            transactionId: id,
            categoryId: p.categoryId as string,
            amount: Math.abs(p.row.signedAmount as number),
            sortOrder: 0,
          })),
        );
      }
    }
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new DomainError(
        "CONFLICT",
        "Dữ liệu đã đổi từ lúc xem trước. Xem trước lại tệp để kiểm tra.",
      );
    }
    throw error;
  }

  // Cờ xem lại cho kỳ đã chốt (D6).
  const dates = [...new Set(plan.map((p) => p.row.date as LocalDate))];
  const closed = await closedPeriodsContaining(ex, dates);
  const flagged = new Set<string>();
  if (closed.length > 0) {
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i] as Plan;
      const periods = closed.filter(
        (c) => c.start <= (p.row.date as string) && (p.row.date as string) < c.endExclusive,
      );
      if (periods.length === 0) continue;
      await flagPeriods(ex, periods, "transaction_created", { transactionId: txIds[i] as string });
      for (const c of periods) flagged.add(c.id);
    }
  }

  // Trả thẻ ↔ kế hoạch trả thẻ (D13.1): khớp chuyển nội bộ tiền ra tới thẻ với khoản kế hoạch của kỳ sao kê.
  const cardPlans = plan.some((p) => p.type === "transfer" && ends(p).from === account.id)
    ? await ex
        .select({ item: s.plannedItems, cardId: planning.cardStatements.cardAccountId })
        .from(s.plannedItems)
        .innerJoin(
          planning.cardStatements,
          eq(planning.cardStatements.plannedItemId, s.plannedItems.id),
        )
        .where(
          and(
            eq(s.plannedItems.accountId, account.id),
            eq(s.plannedItems.status, "planned"),
            eq(s.plannedItems.direction, "out"),
          ),
        )
    : [];
  const usedPlans = new Set<string>();
  for (let i = 0; i < plan.length; i++) {
    const p = plan[i] as Plan;
    if (p.type !== "transfer" || ends(p).from !== account.id) continue;
    const amount = Math.abs(p.row.signedAmount as number);
    let best: (typeof cardPlans)[number] | null = null;
    let bestGap = Infinity;
    for (const c of cardPlans) {
      if (usedPlans.has(c.item.id) || c.cardId !== p.counterId || c.item.amount !== amount)
        continue;
      const gap = Math.abs(diffDays(c.item.date as LocalDate, p.row.date as LocalDate));
      if (gap <= 7 && gap < bestGap) {
        best = c;
        bestGap = gap;
      }
    }
    if (best) {
      usedPlans.add(best.item.id);
      await plannedRepo.matchPlannedItem(ex, best.item.id, txIds[i] as string);
    }
  }

  // Cập nhật dòng + lô.
  for (let i = 0; i < plan.length; i++) {
    const p = plan[i] as Plan;
    await ex
      .update(w3.importRows)
      .set({ decision: p.decision, categoryId: p.categoryId, transactionId: txIds[i] as string })
      .where(eq(w3.importRows.id, p.row.id));
  }
  for (const line of skipLines) {
    await ex
      .update(w3.importRows)
      .set({ decision: "skip" })
      .where(and(eq(w3.importRows.batchId, batch.id), eq(w3.importRows.line, line)));
  }
  const range = dateRangeOf(plan.map((p) => p.row));
  await ex
    .update(w3.importBatches)
    .set({
      status: "committed",
      importedCount: plan.length,
      skippedCount: rows.length - plan.length,
      minDate: range?.min ?? batch.minDate,
      maxDate: range?.max ?? batch.maxDate,
      committedAt: now,
    })
    .where(eq(w3.importBatches.id, batch.id));

  if (input.saveProfileAs) {
    await saveProfile(ex, {
      accountId: batch.accountId,
      name: input.saveProfileAs,
      mapping: importMappingSchema.parse(JSON.parse(batch.mapping)),
    });
  }
  return {
    result: await buildResultVM(ex, batch.id),
    replayed: false,
    flaggedPeriodIds: [...flagged],
  };
}

export async function abandonImportWrite(
  ex: Executor,
  batchId: string,
): Promise<{ batchId: string; status: "abandoned" }> {
  const batch = await loadBatch(ex, batchId);
  if (batch.status === "committed") {
    throw new DomainError("CONFLICT", "Lần nhập đã được xác nhận, không thể bỏ.");
  }
  if (batch.status === "draft") {
    await ex
      .update(w3.importBatches)
      .set({ status: "abandoned" })
      .where(eq(w3.importBatches.id, batchId));
  }
  return { batchId, status: "abandoned" };
}
