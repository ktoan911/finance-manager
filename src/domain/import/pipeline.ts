/** Ghép các bước thuần thành một lượt xem trước: bytes → giải mã → phân tích → kiểm dòng → chống trùng. */
import { type ImportedRow, type RowResult, validateRows } from "./rows";
import { type CsvRecord, type CsvStructureError, type Delimiter, parseCsv } from "./csv";
import { decodeCsvBytes, type CsvEncoding, type DecodeResult } from "./encoding";
import { classifyDuplicates, type DuplicateResult, type ExistingTransaction } from "./dedupe";
import { type ImportMapping, detectHeader, validateMapping, type MappingIssue } from "./mapping";

export interface ReadCsvResult {
  decoded: DecodeResult;
  delimiter: Delimiter;
  hasHeader: boolean;
  header: CsvRecord | undefined;
  data: CsvRecord[];
  errors: CsvStructureError[];
  /** Dừng sớm vì vượt `maxRecords`. */
  truncated: boolean;
}

/** Bước 1: đọc tệp, tự nhận dạng mã hóa/dấu phân cách/tiêu đề (đều ép chọn được). */
export function readCsv(
  bytes: Uint8Array,
  options: {
    encoding?: CsvEncoding;
    delimiter?: Delimiter;
    hasHeader?: boolean;
    maxRecords?: number;
  } = {},
): ReadCsvResult {
  const decoded = decodeCsvBytes(bytes, options.encoding ? { encoding: options.encoding } : {});
  const parsed = parseCsv(decoded.text, {
    ...(options.delimiter ? { delimiter: options.delimiter } : {}),
    ...(options.maxRecords !== undefined ? { maxRecords: options.maxRecords } : {}),
  });
  const hasHeader = options.hasHeader ?? detectHeader(parsed.records);
  return {
    decoded,
    delimiter: parsed.delimiter,
    hasHeader,
    header: hasHeader ? parsed.records[0] : undefined,
    data: hasHeader ? parsed.records.slice(1) : parsed.records,
    errors: parsed.errors,
    truncated: parsed.truncated,
  };
}

export interface PreviewResult {
  mappingIssues: MappingIssue[];
  rows: RowResult[];
  valid: ImportedRow[];
  invalid: Extract<RowResult, { ok: false }>[];
  duplicates: DuplicateResult[];
}

/** Bước 3: kiểm tra từng dòng và chống trùng. Nếu ánh xạ sai thì `rows` rỗng. */
export function previewImport(
  read: ReadCsvResult,
  mapping: ImportMapping,
  accountId: string,
  existing: readonly ExistingTransaction[] = [],
): PreviewResult {
  const columnCount = read.header?.cells.length ?? read.data[0]?.cells.length;
  const mappingIssues = validateMapping(mapping, columnCount);
  if (mappingIssues.length > 0) {
    return { mappingIssues, rows: [], valid: [], invalid: [], duplicates: [] };
  }
  const rows = validateRows(
    read.data,
    mapping,
    columnCount === undefined ? {} : { expectedColumns: columnCount },
  );
  const valid = rows.flatMap((r) => (r.ok ? [r.row] : []));
  const invalid = rows.filter((r): r is Extract<RowResult, { ok: false }> => !r.ok);
  return {
    mappingIssues,
    rows,
    valid,
    invalid,
    duplicates: classifyDuplicates(valid, accountId, existing),
  };
}
