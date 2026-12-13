/**
 * Xuất giao dịch theo bộ lọc. Mỗi dòng tách là một dòng CSV mang cùng `Mã giao dịch` (một giao dịch có thể
 * xuất hiện trên nhiều dòng); giao dịch không có dòng tách (chuyển, điều chỉnh) là một dòng, cột danh mục trống.
 * Tiền là số nguyên không có `¥`, luôn dương với chi/thu/hoàn/chuyển (cột Loại cho biết chiều), có dấu với điều chỉnh.
 */
import type { LocalDate } from "../dates";
import { DEFAULT_CURRENCY, type Currency } from "../money";
import { integer, text, writeCsv, type WriteCsvOptions, type CsvCell } from "./csv";

export interface ExportSplit {
  categoryName: string;
  amount: number;
  note?: string | null;
}

export interface ExportTransaction {
  id: string;
  date: LocalDate;
  /** Nhãn hiển thị tiếng Việt của loại (ví dụ "Chi tiêu"). Backend truyền vào để domain không phụ thuộc UI. */
  typeLabel: string;
  accountName: string;
  toAccountName?: string | null;
  amount: number;
  merchant?: string | null;
  note?: string | null;
  externalId?: string | null;
  /** Mã giao dịch liên kết (hoàn tiền → chi gốc, phí → giao dịch chuyển). */
  linkedTransactionId?: string | null;
  splits?: readonly ExportSplit[];
}

export const exportColumns = (currency: Currency) =>
  [
    "Mã giao dịch",
    "Ngày",
    "Loại",
    "Tài khoản",
    "Tài khoản nhận",
    "Danh mục",
    `Số tiền dòng (${currency})`,
    `Tổng giao dịch (${currency})`,
    "Nội dung",
    "Ghi chú",
    "Mã ngoài",
    "Mã liên kết",
  ] as const;

export const EXPORT_COLUMNS = exportColumns(DEFAULT_CURRENCY);

export interface ExportPreview {
  columns: readonly string[];
  transactionCount: number;
  /** Số dòng dữ liệu CSV (≥ số giao dịch khi có dòng tách). */
  rowCount: number;
  hasSplitRows: boolean;
}

function rowsFor(t: ExportTransaction): CsvCell[][] {
  const base = (
    category: string | null,
    lineAmount: number,
    lineNote: string | null | undefined,
  ): CsvCell[] => [
    text(t.id),
    text(t.date),
    text(t.typeLabel),
    text(t.accountName),
    text(t.toAccountName),
    text(category),
    integer(lineAmount),
    integer(t.amount),
    text(t.merchant),
    text([t.note, lineNote].filter((x) => x).join(" · ") || null),
    text(t.externalId),
    text(t.linkedTransactionId),
  ];
  const splits = t.splits ?? [];
  if (splits.length === 0) return [base(null, t.amount, null)];
  return splits.map((s) => base(s.categoryName, s.amount, s.note));
}

export function previewExport(
  transactions: readonly ExportTransaction[],
  currency: Currency = DEFAULT_CURRENCY,
): ExportPreview {
  const rows = transactions.reduce((n, t) => n + Math.max(1, t.splits?.length ?? 0), 0);
  return {
    columns: exportColumns(currency),
    transactionCount: transactions.length,
    rowCount: rows,
    hasSplitRows: transactions.some((t) => (t.splits?.length ?? 0) > 1),
  };
}

/** Giữ đúng thứ tự `transactions` (backend đã sắp theo ngày). Không giới hạn trang. */
export function exportTransactionsCsv(
  transactions: readonly ExportTransaction[],
  { currency = DEFAULT_CURRENCY, ...options }: WriteCsvOptions & { currency?: Currency } = {},
): string {
  return writeCsv(exportColumns(currency), transactions.flatMap(rowsFor), options);
}

/** Tên tệp gợi ý, chỉ ký tự an toàn: `so-tien-giao-dich_2026-11-25_2026-12-24.csv`. */
export function exportFileName(firstDay: LocalDate, lastDay: LocalDate): string {
  return `so-tien-giao-dich_${firstDay}_${lastDay}.csv`;
}
