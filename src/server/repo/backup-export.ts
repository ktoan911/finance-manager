/**
 * Xuất CSV giao dịch theo bộ lọc (Đợt 3, D13). Lọc ở SQL theo khoảng ngày/tài khoản/loại, phần còn lại
 * (danh mục theo dòng tách, từ khóa) lọc ở bộ nhớ trên tập đã thu hẹp. Không phân trang: toàn bộ kết quả.
 * Nội dung CSV (kể cả chống formula injection) do `exportTransactionsCsv` ở domain dựng.
 */
import { and, asc, eq, gte, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import * as s from "@/db/schema";
import * as w3 from "@/db/import-schema";
import type { ExportTransactionsCsvInput } from "@/contracts/wave3/backup";
import { exportTransactionsCsvInputSchema } from "@/contracts/wave3/backup";
import type { TransactionType } from "@/contracts/enums";
import { defaultTimeFilter, normalizeTimeFilter, resolveTimeFilter } from "@/contracts/time-filter";
import { transactionQueryFromSearchParams } from "@/contracts/transaction-filter";
import { rangeLastDay, type DateRange, type LocalDate } from "@/domain/dates";
import { exportFileName, exportTransactionsCsv, type ExportTransaction } from "@/domain/export";
import type { Executor } from "./executor";
import { toLocalDate } from "./mappers";
import { DEFAULT_SETTINGS, readSettings } from "./settings";

export const TRANSACTION_TYPE_LABELS: Record<TransactionType, string> = {
  income: "Thu nhập",
  expense: "Chi tiêu",
  // UX #20: cùng nhãn với giao diện (TRANSACTION_TYPE_UI).
  transfer: "Chuyển nội bộ",
  refund: "Hoàn tiền",
  adjustment: "Điều chỉnh số dư",
};

export interface CsvExportResult {
  /** Nội dung đã có BOM nếu chọn `utf-8-bom`. */
  body: string;
  fileName: string;
  range: DateRange;
  transactionCount: number;
}

/**
 * Đọc bộ lọc từ query string của route (cùng tên tham số với trang Giao dịch: range, anchor, from, to,
 * account, category, type, q) cộng `enc=utf-8|utf-8-bom`. Thiếu `range` thì dùng kỳ mặc định (D4a).
 * Giá trị sai bị bỏ qua từng trường, giống danh sách giao dịch.
 */
export function exportInputFromSearchParams(
  params: URLSearchParams,
  today: LocalDate,
): ExportTransactionsCsvInput {
  const parsed = transactionQueryFromSearchParams(params, { kind: "payPeriod", anchor: today });
  const { page: _page, pageSize: _pageSize, time, ...rest } = parsed;
  void _page;
  void _pageSize;
  const encoding = params.get("enc") === "utf-8" ? "utf-8" : "utf-8-bom";
  return {
    query: params.has("range") ? { ...rest, time } : rest,
    encoding,
  };
}

async function chunked<T>(ids: readonly string[], run: (part: string[]) => Promise<T[]>) {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 500) out.push(...(await run(ids.slice(i, i + 500))));
  return out;
}

export async function buildTransactionsCsv(
  ex: Executor,
  input: ExportTransactionsCsvInput,
  ctx: { today: LocalDate },
): Promise<CsvExportResult> {
  const data = exportTransactionsCsvInputSchema.parse(input);
  const query = data.query;
  const { payDay, budgetMode, currency } = (await readSettings(ex)) ?? DEFAULT_SETTINGS;
  const time = query.time ?? defaultTimeFilter(ctx.today, budgetMode);
  const range = resolveTimeFilter(normalizeTimeFilter(time, { payDay }), { payDay });

  const conds: SQL[] = [
    isNull(s.transactions.deletedAt),
    gte(s.transactions.date, range.start),
    lt(s.transactions.date, range.endExclusive),
  ];
  if (query.accountId) {
    conds.push(
      or(
        eq(s.transactions.accountId, query.accountId),
        eq(s.transactions.toAccountId, query.accountId),
      )!,
    );
  }
  if (query.type) conds.push(eq(s.transactions.type, query.type));
  let rows = await ex
    .select()
    .from(s.transactions)
    .where(and(...conds))
    .orderBy(asc(s.transactions.date), asc(s.transactions.createdAt), asc(s.transactions.id));

  const ids = rows.map((r) => r.id);
  const splitRows = await chunked(ids, (part) =>
    ex.select().from(s.transactionSplits).where(inArray(s.transactionSplits.transactionId, part)),
  );
  const splitsByTx = new Map<string, s.TransactionSplitRow[]>();
  for (const sp of splitRows) {
    const list = splitsByTx.get(sp.transactionId) ?? [];
    list.push(sp);
    splitsByTx.set(sp.transactionId, list);
  }
  for (const list of splitsByTx.values()) list.sort((a, b) => a.sortOrder - b.sortOrder);

  if (query.categoryId) {
    rows = rows.filter((r) =>
      (splitsByTx.get(r.id) ?? []).some((sp) => sp.categoryId === query.categoryId),
    );
  }
  const q = query.q?.trim().toLocaleLowerCase("vi");
  if (q) {
    rows = rows.filter((r) =>
      `${r.merchant ?? ""} ${r.note ?? ""}`.toLocaleLowerCase("vi").includes(q),
    );
  }

  const [accounts, categories] = await Promise.all([
    ex.select().from(s.accounts),
    ex.select().from(s.categories),
  ]);
  const accountName = new Map(accounts.map((a) => [a.id, a.name]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const keptIds = rows.map((r) => r.id);
  const refundLinks = await chunked(keptIds, (part) =>
    ex
      .select()
      .from(w3.refundLinks)
      .where(inArray(w3.refundLinks.refundTransactionId, part))
      .orderBy(asc(w3.refundLinks.createdAt), asc(w3.refundLinks.id)),
  );
  const originalOf = new Map<string, string>();
  for (const l of refundLinks) {
    if (!originalOf.has(l.refundTransactionId)) {
      originalOf.set(l.refundTransactionId, l.originalTransactionId);
    }
  }

  const exportRows: ExportTransaction[] = rows.map((r) => ({
    id: r.id,
    date: toLocalDate(r.date),
    typeLabel: TRANSACTION_TYPE_LABELS[r.type],
    accountName: accountName.get(r.accountId) ?? "",
    toAccountName: r.toAccountId ? (accountName.get(r.toAccountId) ?? "") : null,
    amount: r.amount,
    merchant: r.merchant,
    note: r.note,
    externalId: r.externalId,
    linkedTransactionId: r.feeOfTransactionId ?? originalOf.get(r.id) ?? null,
    splits: (splitsByTx.get(r.id) ?? []).map((sp) => ({
      categoryName: categoryName.get(sp.categoryId) ?? "",
      amount: sp.amount,
      note: sp.note,
    })),
  }));

  const body = exportTransactionsCsv(exportRows, { bom: data.encoding === "utf-8-bom", currency });
  return {
    body,
    fileName: exportFileName(range.start, rangeLastDay(range)),
    range,
    transactionCount: exportRows.length,
  };
}
