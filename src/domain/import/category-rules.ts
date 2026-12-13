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
  | "large_repeat"
  | "syntax";

/**
 * Regex "an toàn có giới hạn": ngắn, không tham chiếu ngược, không lookaround, không lượng từ lồng nhau
 * (`(a+)+`, `(.*)*`) và số lần lặp ≤ 100. JS không có timeout cho regex nên đây là rào chắn bảo thủ
 * chống ReDoS, cộng với việc cắt đầu vào ở MAX_INPUT_LENGTH ký tự.
 */
export function validateRegexPattern(pattern: string): RegexIssue | null {
  if (pattern === "") return "empty";
  if (pattern.length > MAX_PATTERN_LENGTH) return "too_long";
  if (/\\[1-9]|\\k</.test(pattern)) return "backreference";
  if (/\(\?<?[=!]/.test(pattern)) return "lookaround";
  if (/\([^()]*[+*}][^()]*\)\s*[+*{]/.test(pattern)) return "nested_quantifier";
  for (const m of pattern.matchAll(/\{(\d+)(?:,(\d*))?\}/g)) {
    if (Number(m[1]) > MAX_REPEAT || Number(m[2] || 0) > MAX_REPEAT) return "large_repeat";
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
