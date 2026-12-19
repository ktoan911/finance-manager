/** Đọc ô ngày và ô số tiền trong sao kê Nhật/Việt. Thuần, không phụ thuộc múi giờ máy (D4, D3). */
import { isBusinessDate, isLocalDate, makeLocalDate, type LocalDate } from "../dates";
import { parseYenInput, type ParseYenError, type Yen } from "../money";

/** Chuyển chữ số, dấu `／－：` và khoảng trắng full-width sang ASCII. */
export function normalizeWidth(input: string): string {
  return input
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/　/g, " ");
}

// ---------------------------------------------------------------------------
// Ngày
// ---------------------------------------------------------------------------

/**
 * Thứ tự ngày khi ô chỉ có ba số.
 * - `auto`: năm 4 chữ số ở đầu → ymd; năm 4 chữ số ở cuối → dmy nếu số đầu > 12, mdy nếu số giữa > 12,
 *   còn lại là **mơ hồ**; năm 2 chữ số luôn mơ hồ. Dạng `年月日` và niên hiệu luôn rõ ràng.
 */
export type DateOrder = "auto" | "ymd" | "dmy" | "mdy";

export type DateParseError = "empty" | "invalid" | "ambiguous";

export type DateParseResult = { ok: true; value: LocalDate } | { ok: false; error: DateParseError };

/** Năm gốc (năm dương lịch − số năm niên hiệu) và ngày bắt đầu/kết thúc thật của từng niên hiệu. */
const ERAS: Record<string, { base: number; from: string; to: string }> = {
  令和: { base: 2018, from: "2019-05-01", to: "9999-12-31" },
  平成: { base: 1988, from: "1989-01-08", to: "2019-04-30" },
  昭和: { base: 1925, from: "1926-12-25", to: "1989-01-07" },
};
ERAS.R = ERAS["令和"]!;
ERAS.H = ERAS["平成"]!;
ERAS.S = ERAS["昭和"]!;

function build(y: number, m: number, d: number): DateParseResult {
  const raw = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  // D4b: ngày nghiệp vụ nằm trong 2000–2100 (cũng loại ngày không có thật).
  if (!isLocalDate(raw) || !isBusinessDate(raw)) return { ok: false, error: "invalid" };
  return { ok: true, value: makeLocalDate(y, m, d) };
}

/** `2026-12-13T20:30:00Z` / `…+05:00` → ngày ở Tokyo (UTC+9, không có giờ mùa hè). */
function tokyoDateOfZoned(s: string): DateParseResult | null {
  const m =
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|([+-])(\d{2}):?(\d{2}))$/.exec(
      s,
    );
  if (!m) return null;
  const local = build(Number(m[1]), Number(m[2]), Number(m[3]));
  if (!local.ok) return local;
  const offsetMin =
    m[7] === "Z" ? 0 : (m[8] === "-" ? -1 : 1) * (Number(m[9]) * 60 + Number(m[10]));
  const utc =
    Date.UTC(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4]),
      Number(m[5]),
      Number(m[6] ?? 0),
    ) -
    offsetMin * 60_000;
  const tokyo = new Date(utc + 9 * 3_600_000);
  return build(tokyo.getUTCFullYear(), tokyo.getUTCMonth() + 1, tokyo.getUTCDate());
}

const expandYear = (y: string): number => (y.length <= 2 ? 2000 + Number(y) : Number(y));

export function parseDateCell(input: string, order: DateOrder = "auto"): DateParseResult {
  let s = normalizeWidth(input).trim();
  if (s === "") return { ok: false, error: "empty" };
  // D46: dấu thời gian ISO có múi giờ (Z, +hh:mm) ⇒ quy về ngày giờ Tokyo, không cắt ngày UTC.
  const zoned = tokyoDateOfZoned(s);
  if (zoned) return zoned;
  // Bỏ phần giờ: "2026/12/13 10:30", "2026-12-13T10:30:00".
  s = s.replace(/[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/, "").trim();

  // Niên hiệu: 令和8年12月13日, R8.12.13, 令和元年5月1日.
  const era =
    /^(令和|平成|昭和|[RHS])\s*(元|\d{1,2})\s*(?:年|[./-])\s*(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?$/.exec(
      s,
    );
  if (era) {
    const spec = ERAS[era[1] as string] as { base: number; from: string; to: string };
    const eraYear = era[2] === "元" ? 1 : Number(era[2]);
    if (eraYear < 1) return { ok: false, error: "invalid" };
    const result = build(spec.base + eraYear, Number(era[3]), Number(era[4]));
    // Ngày phải thuộc đúng niên hiệu (平成31年5月1日 là 令和元年, không phải Heisei).
    if (result.ok && (result.value < spec.from || result.value > spec.to)) {
      return { ok: false, error: "invalid" };
    }
    return result;
  }

  // 2026年12月13日 / 26年12月13日
  const kanji = /^(\d{2,4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日?$/.exec(s);
  if (kanji) return build(expandYear(kanji[1] as string), Number(kanji[2]), Number(kanji[3]));

  // Dạng 8 chữ số liền: 20261213
  const compact = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
  if (compact) return build(Number(compact[1]), Number(compact[2]), Number(compact[3]));

  const parts = /^(\d{1,4})([/\-.])(\d{1,2})\2(\d{1,4})$/.exec(s);
  if (!parts) return { ok: false, error: "invalid" };
  const [a, , b, c] = [parts[1] as string, parts[2], parts[3] as string, parts[4] as string];

  let o = order;
  if (o === "auto") {
    if (a.length === 4) o = "ymd";
    else if (c.length === 4) {
      if (Number(a) > 12) o = "dmy";
      else if (Number(b) > 12) o = "mdy";
      else return { ok: false, error: "ambiguous" };
    } else return { ok: false, error: "ambiguous" };
  }
  if (o === "ymd") {
    if (c.length === 4) return { ok: false, error: "invalid" };
    return build(expandYear(a), Number(b), Number(c));
  }
  // dmy / mdy: năm phải đứng cuối
  if (a.length === 4) return { ok: false, error: "invalid" };
  const year = expandYear(c);
  return o === "dmy" ? build(year, Number(b), Number(a)) : build(year, Number(a), Number(b));
}

// ---------------------------------------------------------------------------
// Số tiền
// ---------------------------------------------------------------------------

export type AmountParseError = ParseYenError | "decimal";
export type AmountParseResult = { ok: true; value: Yen } | { ok: false; error: AmountParseError };

/**
 * Đọc số tiền có dấu. Ngoài các dạng `parseYenInput` hỗ trợ (`¥`, `￥`, `,`, `.`, `円`, full-width, `−`),
 * còn nhận `△1,200` / `▲1,200` (âm theo kế toán Nhật), `(1,200)` và `1,200-` (dấu trừ đặt sau).
 */
export function parseAmountCell(input: string): AmountParseResult {
  let s = normalizeWidth(input).trim();
  if (s === "") return { ok: false, error: "empty" };
  let negative = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) {
    negative = true;
    s = (paren[1] as string).trim();
  }
  if (/^[△▲]/.test(s)) {
    negative = true;
    s = s.slice(1).trim();
  }
  if (/-$/.test(s) && !/^[-+−]/.test(s)) {
    negative = true;
    s = s.slice(0, -1).trim();
  }
  // Phần lẻ kiểu 1,200.50 hoặc 1200.5: JPY không có phần lẻ.
  if (/^[+\-−]?[¥￥\\]?\d[\d,]*\.\d{1,2}(円)?$/.test(s) && !/\.\d{3}(円)?$/.test(s)) {
    return { ok: false, error: "decimal" };
  }
  const r = parseYenInput(s, { allowNegative: true });
  if (!r.ok) return r;
  if (negative) {
    if (r.value < 0) return { ok: false, error: "invalid" };
    return { ok: true, value: (r.value === 0 ? 0 : -r.value) as Yen };
  }
  return r;
}
