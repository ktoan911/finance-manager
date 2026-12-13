/**
 * Quy tắc gợi ý danh mục theo tên giao dịch. Không có AI: thứ tự ưu tiên là quy tắc đầu tiên khớp.
 * So khớp sau khi chuẩn hóa NFKC, gộp khoảng trắng, bỏ khác biệt hoa/thường, giữ dấu tiếng Việt.
 */
import { normalizeDescription } from "./dedupe";

export type RuleMatchType = "contains" | "startsWith" | "exact" | "regex";

export interface CategoryRule {
  id: string;
  /** Tên quy tắc để hiển thị "Gợi ý theo quy tắc {tên}". */
  name?: string;
  enabled: boolean;
  matchType: RuleMatchType;
  pattern: string;
  categoryId: string;
  /** Nhỏ hơn = ưu tiên cao hơn. Bằng nhau hoặc thiếu thì theo thứ tự trong mảng. */
  priority?: number;
}

export const MAX_PATTERN_LENGTH = 80;
export const MAX_INPUT_LENGTH = 256;
const MAX_REPEAT = 100;

export type RegexIssue =
  | "too_long"
  | "empty"
  | "backreference"
  | "lookaround"
  | "nested_quantifier"
  | "too_complex"
  | "large_repeat"
  | "syntax";

/** Tối đa 2 lượng từ "rộng" (`* + {n,m}` với m > 1), 4 nhóm, 8 dấu `|`: đa thức bậc ≤ 2 trên ≤ 256 ký tự. */
const MAX_WIDE_QUANTIFIERS = 2;
const MAX_GROUPS = 4;
const MAX_ALTERNATIONS = 8;

/**
 * Regex "an toàn có giới hạn" bằng một tập con cú pháp mà trình khớp backtracking của JS xử lý trong
 * thời gian đa thức nhỏ, nên không thể bị ReDoS (IMP-1):
 * - lượng từ (`* + ? {n,m}`) chỉ được đặt sau một ký tự, lớp ký tự, escape hoặc `.`, KHÔNG đặt sau nhóm `( … )`
 *   (chặn `(a|a)*c`, `((a+))+c`, `(.|.)*c`);
 * - không tham chiếu ngược, không lookaround, số lần lặp ≤ 100;
 * - tối đa 2 lượng từ rộng, 4 nhóm, 8 dấu `|` và mẫu ≤ 80 ký tự; đầu vào bị cắt ở 256 ký tự.
 */
export function validateRegexPattern(pattern: string): RegexIssue | null {
  if (pattern === "") return "empty";
  if (pattern.length > MAX_PATTERN_LENGTH) return "too_long";
  let wide = 0;
  let groups = 0;
  let alternations = 0;
  /** Token trước có thể mang lượng từ (ký tự/lớp/escape/chấm) — nhóm và neo thì không. */
  let prevQuantifiable = false;
  let prevWasQuantifier = false;
  for (let i = 0; i < pattern.length;) {
    const ch = pattern[i] as string;
    const rest = pattern.slice(i);
    let quantifier: { wide: boolean; len: number } | null = null;
    if (ch === "\\") {
      const next = pattern[i + 1];
      if (next === undefined) return "syntax";
      if (/[1-9k]/.test(next)) return "backreference";
      i += 2;
      prevQuantifiable = true;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === "[") {
      let j = i + 1;
      if (pattern[j] === "^") j++;
      while (j < pattern.length && pattern[j] !== "]") j += pattern[j] === "\\" ? 2 : 1;
      if (j >= pattern.length) return "syntax";
      i = j + 1;
      prevQuantifiable = true;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === "(") {
      if (rest.startsWith("(?")) {
        if (/^\(\?<?[=!]/.test(rest)) return "lookaround";
        if (!rest.startsWith("(?:")) return "syntax";
        i += 3;
      } else i += 1;
      if (++groups > MAX_GROUPS) return "too_complex";
      prevQuantifiable = false;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === ")") {
      i += 1;
      prevQuantifiable = false; // lượng từ ngay sau nhóm bị chặn bên dưới
      prevWasQuantifier = false;
      if (/^[*+?]|^\{\d/.test(pattern.slice(i))) return "nested_quantifier";
      continue;
    }
    if (ch === "|") {
      if (++alternations > MAX_ALTERNATIONS) return "too_complex";
      i += 1;
      prevQuantifiable = false;
      prevWasQuantifier = false;
      continue;
    }
    if (ch === "*" || ch === "+" || ch === "?") {
      quantifier = { wide: ch !== "?", len: 1 };
      // `?` ngay sau lượng từ là chế độ lười, không phải lượng từ mới.
      if (ch === "?" && prevWasQuantifier) {
        i += 1;
        prevWasQuantifier = false;
        continue;
      }
    } else if (ch === "{") {
      const m = /^\{(\d+)(?:,(\d*))?\}/.exec(rest);
      if (m) {
        const lo = Number(m[1]);
        const hi = m[2] === undefined ? lo : m[2] === "" ? Infinity : Number(m[2]);
        if (lo > MAX_REPEAT || (hi !== Infinity && hi > MAX_REPEAT)) return "large_repeat";
        quantifier = { wide: hi === Infinity || hi > 1, len: m[0].length };
      }
    }
    if (quantifier) {
      if (!prevQuantifiable) return prevWasQuantifier ? "syntax" : "nested_quantifier";
      if (quantifier.wide && ++wide > MAX_WIDE_QUANTIFIERS) return "too_complex";
      i += quantifier.len;
      prevQuantifiable = false;
      prevWasQuantifier = true;
      continue;
    }
    i += 1;
    prevQuantifiable = ch !== "^" && ch !== "$";
    prevWasQuantifier = false;
  }
  try {
    new RegExp(pattern, "iu");
  } catch {
    return "syntax";
  }
  return null;
}

const fold = (s: string) => normalizeDescription(s).toLowerCase();

const regexCache = new Map<string, RegExp>();
function compile(pattern: string): RegExp | null {
  if (validateRegexPattern(pattern) !== null) return null;
  let re = regexCache.get(pattern);
  if (!re) {
    re = new RegExp(pattern, "iu");
    if (regexCache.size > 200) regexCache.clear();
    regexCache.set(pattern, re);
  }
  return re;
}

/** Quy tắc có khớp tên không. Regex không hợp lệ/không an toàn không bao giờ khớp. */
export function ruleMatches(rule: CategoryRule, name: string): boolean {
  const text = fold(name).slice(0, MAX_INPUT_LENGTH);
  if (rule.matchType === "regex") {
    const re = compile(rule.pattern);
    return re !== null && re.test(normalizeDescription(name).slice(0, MAX_INPUT_LENGTH));
  }
  const p = fold(rule.pattern);
  if (p === "") return false;
  switch (rule.matchType) {
    case "contains":
      return text.includes(p);
    case "startsWith":
      return text.startsWith(p);
    case "exact":
      return text === p;
  }
}

export interface CategorySuggestion {
  categoryId: string;
  rule: CategoryRule;
}

export interface SuggestOptions {
  /** Danh mục đã lưu trữ/không dùng được: quy tắc trỏ tới đó bị bỏ qua (không thắng). */
  unavailableCategoryIds?: ReadonlySet<string>;
}

export interface SuggestResult {
  /** Quy tắc thắng, hoặc `null` nếu không khớp. */
  suggestion: CategorySuggestion | null;
  /** Mọi quy tắc đang bật cùng khớp, theo thứ tự ưu tiên (để hiện "nhiều quy tắc cùng khớp"). */
  matched: CategoryRule[];
  /** Quy tắc khớp nhưng bị bỏ vì danh mục không dùng được. */
  ignored: CategoryRule[];
}

/** Sắp theo `priority` tăng dần, giữ nguyên thứ tự mảng khi bằng nhau (sắp ổn định). */
export function orderRules(rules: readonly CategoryRule[]): CategoryRule[] {
  return rules
    .map((r, i) => ({ r, i }))
    .sort(
      (a, b) =>
        (a.r.priority ?? Number.MAX_SAFE_INTEGER) - (b.r.priority ?? Number.MAX_SAFE_INTEGER) ||
        a.i - b.i,
    )
    .map((x) => x.r);
}

export function suggestCategory(
  name: string,
  rules: readonly CategoryRule[],
  options: SuggestOptions = {},
): SuggestResult {
  const matched: CategoryRule[] = [];
  const ignored: CategoryRule[] = [];
  for (const rule of orderRules(rules)) {
    if (!rule.enabled || !ruleMatches(rule, name)) continue;
    if (options.unavailableCategoryIds?.has(rule.categoryId)) {
      ignored.push(rule);
      continue;
    }
    matched.push(rule);
  }
  const winner = matched[0];
  return {
    suggestion: winner ? { categoryId: winner.categoryId, rule: winner } : null,
    matched,
    ignored,
  };
}
