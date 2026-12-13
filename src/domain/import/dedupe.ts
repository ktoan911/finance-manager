/**
 * Chống trùng (D13.5).
 * - Có mã ngoài: khóa chắc chắn (UNIQUE(account_id, external_id) ở DB). Ở đây phân loại để xem trước.
 * - Không có mã ngoài: dấu vân tay (tài khoản, ngày, số tiền, mô tả chuẩn hóa) chỉ để **gợi ý** trùng,
 *   gồm cả hai dòng hợp lệ giống hệt nhau trong cùng tệp (người dùng có thể "Giữ cả hai").
 * - `importIdempotencyKey` khóa lần xác nhận nhập: cùng tệp + tài khoản + ánh xạ → cùng khóa.
 */
import { createHash } from "node:crypto";
import { type LocalDate } from "../dates";
import { type ImportMapping } from "./mapping";
import { type ImportedRow } from "./rows";

/** NFKC, gộp mọi khoảng trắng thành một dấu cách, cắt hai đầu. Không đổi hoa/thường. */
export function normalizeDescription(s: string): string {
  return s.normalize("NFKC").replace(/\s+/g, " ").trim();
}

export interface FingerprintInput {
  accountId: string;
  date: LocalDate;
  /** Số tiền có dấu (tác động lên số dư). */
  signedAmount: number;
  description: string;
}

/** Dấu vân tay ổn định (sha256 hex) của các trường đã chuẩn hóa. */
export function fingerprint(input: FingerprintInput): string {
  const payload = JSON.stringify([
    input.accountId,
    input.date,
    input.signedAmount,
    normalizeDescription(input.description),
  ]);
  return createHash("sha256").update(payload).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * sha256 hex của (sha256(nội dung tệp), accountId, ánh xạ chuẩn hóa thứ tự khóa).
 * Mã hóa/dấu phân cách ép chọn nằm trong ánh xạ nên cũng đổi khóa; `headers` (ảnh chụp) thì bỏ qua.
 */
export function importIdempotencyKey(
  fileBytes: Uint8Array,
  accountId: string,
  mapping: ImportMapping,
): string {
  const fileHash = createHash("sha256").update(fileBytes).digest("hex");
  const { headers: _headers, ...rest } = mapping;
  return createHash("sha256")
    .update(canonicalJson([fileHash, accountId, rest]))
    .digest("hex");
}

/** Giao dịch đã có trong DB của đúng tài khoản đang nhập (backend lọc theo tài khoản). */
export interface ExistingTransaction {
  id: string;
  externalId: string | null;
  date: LocalDate;
  signedAmount: number;
  description: string;
}

export type DuplicateVerdict =
  /** Không thấy gì trùng. */
  | "new"
  /** Cùng mã ngoài và chi tiết khớp (hoặc lặp lại y hệt trong tệp). Mặc định bỏ qua: khóa chắc chắn. */
  | "already_exists"
  /** Cùng mã ngoài nhưng ngày/số tiền/mô tả khác. Khóa dòng, cần xem đối chiếu. */
  | "external_id_conflict"
  /** Chỉ là gợi ý: cùng dấu vân tay với giao dịch đã có hoặc dòng khác trong tệp. Cho "Giữ cả hai". */
  | "possible_duplicate";

export type DuplicateMatch =
  | { source: "existing"; transactionId: string; by: "external_id" | "fingerprint" }
  | { source: "file"; line: number; by: "external_id" | "fingerprint" };

export interface DuplicateResult {
  line: number;
  verdict: DuplicateVerdict;
  matches: DuplicateMatch[];
  /** Dấu vân tay của dòng (kể cả dòng có mã ngoài). */
  fingerprint: string;
}

const detailsEqual = (
  a: { date: LocalDate; signedAmount: number; description: string },
  b: { date: LocalDate; signedAmount: number; description: string },
) =>
  a.date === b.date &&
  a.signedAmount === b.signedAmount &&
  normalizeDescription(a.description) === normalizeDescription(b.description);

/**
 * Phân loại trùng cho các dòng hợp lệ (theo thứ tự trong tệp). Dòng đầu tiên của một nhóm trong tệp
 * không bị đánh dấu; các dòng sau mới được đánh dấu trùng với dòng đó.
 */
export function classifyDuplicates(
  rows: readonly ImportedRow[],
  accountId: string,
  existing: readonly ExistingTransaction[],
): DuplicateResult[] {
  const existingByExternal = new Map<string, ExistingTransaction>();
  const existingByFp = new Map<string, ExistingTransaction[]>();
  for (const t of existing) {
    if (t.externalId) existingByExternal.set(t.externalId, t);
    const fp = fingerprint({
      accountId,
      date: t.date,
      signedAmount: t.signedAmount,
      description: t.description,
    });
    const list = existingByFp.get(fp) ?? [];
    list.push(t);
    existingByFp.set(fp, list);
  }
  const fileByExternal = new Map<string, ImportedRow>();
  const fileByFp = new Map<string, ImportedRow>();

  return rows.map((row): DuplicateResult => {
    const fp = fingerprint({
      accountId,
      date: row.date,
      signedAmount: row.signedAmount,
      description: row.description,
    });
    const matches: DuplicateMatch[] = [];
    let verdict: DuplicateVerdict = "new";

    if (row.externalId !== null) {
      const ex = existingByExternal.get(row.externalId);
      const inFile = fileByExternal.get(row.externalId);
      if (ex) {
        matches.push({ source: "existing", transactionId: ex.id, by: "external_id" });
        verdict = detailsEqual(row, ex) ? "already_exists" : "external_id_conflict";
      } else if (inFile) {
        matches.push({ source: "file", line: inFile.line, by: "external_id" });
        verdict = detailsEqual(row, inFile) ? "already_exists" : "external_id_conflict";
      } else {
        fileByExternal.set(row.externalId, row);
        // Mã ngoài mới: chỉ gợi ý nếu trùng vân tay với giao dịch đã có (có thể nhập tay trước đó).
        const hits = existingByFp.get(fp) ?? [];
        if (hits.length > 0) {
          for (const h of hits)
            matches.push({ source: "existing", transactionId: h.id, by: "fingerprint" });
          verdict = "possible_duplicate";
        }
      }
      return { line: row.line, verdict, matches, fingerprint: fp };
    }

    const hits = existingByFp.get(fp) ?? [];
    for (const h of hits)
      matches.push({ source: "existing", transactionId: h.id, by: "fingerprint" });
    const first = fileByFp.get(fp);
    if (first) matches.push({ source: "file", line: first.line, by: "fingerprint" });
    else fileByFp.set(fp, row);
    if (matches.length > 0) verdict = "possible_duplicate";
    return { line: row.line, verdict, matches, fingerprint: fp };
  });
}
