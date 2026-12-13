/**
 * Phân tích CSV theo RFC 4180: ô trong ngoặc kép, `""` là dấu nháy, xuống dòng (CRLF/LF/CR) trong ô.
 * Dấu phân cách `,` `;` hoặc tab, tự nhận dạng được.
 */

export type Delimiter = "," | ";" | "\t";
export const DELIMITERS: readonly Delimiter[] = [",", ";", "\t"];

export interface CsvRecord {
  /** Số dòng vật lý (bắt đầu từ 1) nơi bản ghi bắt đầu. Dùng để báo lỗi "Dòng n". */
  line: number;
  cells: string[];
}

export interface ParseCsvOptions {
  delimiter?: Delimiter;
  /** Dừng phân tích khi đã có hơn chừng này bản ghi (tệp bom nhiều triệu dòng); `truncated` = true. */
  maxRecords?: number;
}

export type CsvStructureErrorCode = "unterminated_quote" | "empty";

export interface CsvStructureError {
  code: CsvStructureErrorCode;
  /** Dòng nơi ngoặc kép mở mà không đóng. */
  line?: number;
  message: string;
}

export interface ParseCsvResult {
  delimiter: Delimiter;
  records: CsvRecord[];
  errors: CsvStructureError[];
  /** Đã dừng sớm vì vượt `maxRecords`. */
  truncated: boolean;
}

/** Đoán dấu phân cách: dấu nào cho số cột ổn định và > 1 trên các dòng đầu (bỏ qua nội dung trong ngoặc kép). */
export function detectDelimiter(text: string, sampleLines = 20): Delimiter {
  let best: Delimiter = ",";
  let bestScore = -1;
  for (const d of DELIMITERS) {
    const counts = countPerLine(text, d, sampleLines);
    if (counts.length === 0) continue;
    const first = counts[0] ?? 0;
    if (first === 0) continue;
    const consistent = counts.filter((c) => c === first).length;
    const score = consistent * 1000 + first;
    if (score > bestScore) {
      best = d;
      bestScore = score;
    }
  }
  return best;
}

function countPerLine(text: string, d: Delimiter, maxLines: number): number[] {
  const counts: number[] = [];
  let inQuotes = false;
  let n = 0;
  let lineHasContent = false;
  for (let i = 0; i < text.length && counts.length < maxLines; i++) {
    const ch = text[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      lineHasContent = true;
    } else if (!inQuotes && (ch === "\n" || ch === "\r")) {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      if (lineHasContent) counts.push(n);
      n = 0;
      lineHasContent = false;
    } else {
      if (!inQuotes && ch === d) n++;
      lineHasContent = true;
    }
  }
  if (lineHasContent && counts.length < maxLines) counts.push(n);
  return counts;
}

export function parseCsv(text: string, options: ParseCsvOptions = {}): ParseCsvResult {
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const records: CsvRecord[] = [];
  const errors: CsvStructureError[] = [];
  const maxRecords = options.maxRecords ?? Infinity;
  let truncated = false;

  let cells: string[] = [];
  let field = "";
  let inQuotes = false;
  /** Ô hiện tại đã mở bằng ngoặc kép (để phân biệt `""` rỗng và không có gì). */
  let quotedField = false;
  let line = 1;
  let recordLine = 1;
  let quoteOpenLine = 1;
  let recordHasContent = false;

  const endField = () => {
    cells.push(field);
    field = "";
    quotedField = false;
  };
  const endRecord = () => {
    endField();
    // Bỏ dòng trống hoàn toàn (một ô rỗng không ngoặc).
    if (recordHasContent) records.push({ line: recordLine, cells });
    if (records.length > maxRecords) truncated = true;
    cells = [];
    recordHasContent = false;
  };

  for (let i = 0; i < text.length && !truncated; i++) {
    const ch = text[i] as string;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === "\n") line++;
        else if (ch === "\r") {
          if (text[i + 1] === "\n") {
            i++;
          }
          line++;
          field += "\n";
          continue;
        }
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === "" && !quotedField) {
      inQuotes = true;
      quotedField = true;
      quoteOpenLine = line;
      recordHasContent = true;
    } else if (ch === delimiter) {
      if (!recordHasContent) recordLine = line;
      recordHasContent = true;
      endField();
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      recordLine = line;
    } else {
      if (!recordHasContent) recordLine = line;
      recordHasContent = true;
      field += ch;
    }
  }
  if (inQuotes && !truncated) {
    errors.push({
      code: "unterminated_quote",
      line: quoteOpenLine,
      message: `Dòng ${quoteOpenLine}: ngoặc kép mở nhưng không đóng.`,
    });
  }
  if (!truncated && (recordHasContent || cells.length > 0)) endRecord();

  if (records.length === 0 && errors.length === 0) {
    errors.push({ code: "empty", message: "Tệp không có dòng dữ liệu." });
  }
  return { delimiter, records, errors, truncated };
}
