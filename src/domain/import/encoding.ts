/**
 * Giải mã byte của tệp CSV (UTF-8, UTF-8 có BOM, Shift-JIS/CP932).
 * `TextDecoder('shift_jis')` của Node theo WHATWG chính là Windows-31J (CP932), nên không cần iconv-lite.
 */

export type CsvEncoding = "utf-8" | "utf-8-bom" | "shift_jis";

export const CSV_ENCODINGS: readonly CsvEncoding[] = ["utf-8", "utf-8-bom", "shift_jis"];

export type EncodingConfidence = "certain" | "high" | "medium" | "low";

export interface DecodeOptions {
  /** Người dùng ép chọn. Bỏ trống = tự nhận dạng. */
  encoding?: CsvEncoding;
}

export interface DecodeResult {
  text: string;
  /** Mã hóa đã dùng (kể cả khi người dùng ép chọn). */
  encoding: CsvEncoding;
  /** `true` nếu mã hóa do tự nhận dạng, `false` nếu do người dùng ép. */
  detected: boolean;
  confidence: EncodingConfidence;
  /** Số ký tự thay thế U+FFFD trong kết quả: > 0 nghĩa là chữ bị lỗi, nên gợi ý đổi mã hóa. */
  replacementCount: number;
  /** Có BOM UTF-8 ở đầu tệp (đã bỏ khỏi `text`). */
  hadBom: boolean;
  /** Các mã hóa khác cũng giải mã được sạch, để UI gợi ý "Chữ hiển thị bị lỗi? Thử mã hóa khác". */
  alternatives: CsvEncoding[];
}

const UTF8_BOM = [0xef, 0xbb, 0xbf] as const;

export function hasUtf8Bom(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && UTF8_BOM.every((b, i) => bytes[i] === b);
}

function isAscii(bytes: Uint8Array): boolean {
  for (const b of bytes) if (b > 0x7f) return false;
  return true;
}

function decodeStrictUtf8(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function decodeStrictSjis(bytes: Uint8Array): string | null {
  try {
    return new TextDecoder("shift_jis", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

function countReplacement(text: string): number {
  let n = 0;
  for (const ch of text) if (ch === "�") n++;
  return n;
}

/** Số ký tự "đáng ngờ" khi giải mã nhầm: ký tự điều khiển C1, vùng dùng riêng. */
function suspiciousCount(text: string): number {
  const m = text.match(/[\u0080-\u009F-]/g);
  return m ? m.length : 0;
}

function stripLeadingBom(bytes: Uint8Array): Uint8Array {
  return hasUtf8Bom(bytes) ? bytes.subarray(3) : bytes;
}

export function decodeCsvBytes(bytes: Uint8Array, options: DecodeOptions = {}): DecodeResult {
  const hadBom = hasUtf8Bom(bytes);
  const body = stripLeadingBom(bytes);
  const utf8 = decodeStrictUtf8(body);
  const sjis = decodeStrictSjis(body);

  const alternatives = (used: CsvEncoding): CsvEncoding[] => {
    const alts: CsvEncoding[] = [];
    if (used !== "shift_jis" && sjis !== null && !isAscii(body)) alts.push("shift_jis");
    if (used === "shift_jis" && utf8 !== null && !isAscii(body)) alts.push("utf-8");
    return alts;
  };

  if (options.encoding) {
    const enc = options.encoding;
    let text: string;
    if (enc === "shift_jis") {
      // Ép Shift-JIS: không bỏ BOM vì byte EF BB BF là chữ (ｿ･ｿ) trong CP932.
      text = new TextDecoder("shift_jis", { ignoreBOM: true }).decode(bytes);
      return {
        text,
        encoding: enc,
        detected: false,
        confidence: "certain",
        replacementCount: countReplacement(text),
        hadBom: false,
        alternatives: alternatives(enc).filter((a) => utf8 !== null && a === "utf-8"),
      };
    }
    text = utf8 ?? new TextDecoder("utf-8", { ignoreBOM: true }).decode(body);
    return {
      text,
      encoding: enc,
      detected: false,
      confidence: "certain",
      replacementCount: countReplacement(text),
      hadBom,
      alternatives: alternatives(enc),
    };
  }

  if (hadBom) {
    const text = utf8 ?? new TextDecoder("utf-8", { ignoreBOM: true }).decode(body);
    const replacementCount = countReplacement(text);
    return {
      text,
      encoding: "utf-8-bom",
      detected: true,
      confidence: replacementCount === 0 ? "certain" : "medium",
      replacementCount,
      hadBom: true,
      alternatives: [],
    };
  }

  if (utf8 !== null) {
    const ascii = isAscii(body);
    return {
      text: utf8,
      encoding: "utf-8",
      detected: true,
      // ASCII thuần giải mã giống nhau ở cả ba loại; còn lại UTF-8 hợp lệ có nhiều byte cao là bằng chứng mạnh.
      confidence: ascii ? "medium" : "high",
      replacementCount: 0,
      hadBom: false,
      alternatives: alternatives("utf-8"),
    };
  }

  if (sjis !== null) {
    const sus = suspiciousCount(sjis);
    return {
      text: sjis,
      encoding: "shift_jis",
      detected: true,
      confidence: sus === 0 ? "high" : "medium",
      replacementCount: 0,
      hadBom: false,
      alternatives: [],
    };
  }

  // Không mã nào sạch: dùng UTF-8 lỏng, độ tin cậy thấp.
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(body);
  return {
    text,
    encoding: "utf-8",
    detected: true,
    confidence: "low",
    replacementCount: countReplacement(text),
    hadBom: false,
    alternatives: [],
  };
}
