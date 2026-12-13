import { describe, expect, it } from "vitest";
import {
  MAX_INPUT_LENGTH,
  orderRules,
  ruleMatches,
  suggestCategory,
  validateRegexPattern,
  type CategoryRule,
} from "./category-rules";

const rule = (over: Partial<CategoryRule> & { id: string }): CategoryRule => ({
  enabled: true,
  matchType: "contains",
  pattern: "x",
  categoryId: "cat",
  ...over,
});

describe("ruleMatches", () => {
  it("contains: normalizes NFKC, whitespace and case, keeps Vietnamese diacritics", () => {
    expect(ruleMatches(rule({ id: "1", pattern: "セブン" }), "ｾﾌﾞﾝ ｲﾚﾌﾞﾝ 渋谷店")).toBe(true); // half-width kana
    expect(ruleMatches(rule({ id: "1", pattern: "セブン" }), "ローソン")).toBe(false);
    expect(ruleMatches(rule({ id: "1", pattern: "lawson" }), "  LAWSON   100 ")).toBe(true);
    expect(ruleMatches(rule({ id: "1", pattern: "phở" }), "PHỞ Hà Nội")).toBe(true);
    expect(ruleMatches(rule({ id: "1", pattern: "pho" }), "Phở Hà Nội")).toBe(false);
  });
  it("startsWith and exact", () => {
    expect(
      ruleMatches(rule({ id: "1", matchType: "startsWith", pattern: "amazon" }), "Amazon.co.jp"),
    ).toBe(true);
    expect(
      ruleMatches(rule({ id: "1", matchType: "startsWith", pattern: "amazon" }), "Buy Amazon"),
    ).toBe(false);
    expect(ruleMatches(rule({ id: "1", matchType: "exact", pattern: "pasmo" }), " PASMO ")).toBe(
      true,
    );
    expect(
      ruleMatches(rule({ id: "1", matchType: "exact", pattern: "pasmo" }), "PASMO charge"),
    ).toBe(false);
  });
  it("blank patterns never match", () => {
    expect(ruleMatches(rule({ id: "1", pattern: "   " }), "anything")).toBe(false);
  });
  it("regex matches case-insensitively", () => {
    const r = rule({ id: "1", matchType: "regex", pattern: "^(lawson|familymart)\\b" });
    expect(ruleMatches(r, "LAWSON 渋谷")).toBe(true);
    expect(ruleMatches(r, "the lawson")).toBe(false);
  });
  it("unsafe or invalid regex never matches", () => {
    expect(
      ruleMatches(
        rule({ id: "1", matchType: "regex", pattern: "(a+)+$" }),
        "aaaaaaaaaaaaaaaaaaaaaaaa!",
      ),
    ).toBe(false);
    expect(ruleMatches(rule({ id: "1", matchType: "regex", pattern: "(" }), "x")).toBe(false);
  });
  it("truncates very long input so matching stays bounded", () => {
    const long = "a".repeat(MAX_INPUT_LENGTH + 500) + "needle";
    expect(ruleMatches(rule({ id: "1", pattern: "needle" }), long)).toBe(false);
    const start = Date.now();
    ruleMatches(rule({ id: "1", matchType: "regex", pattern: "a*b" }), "a".repeat(100_000));
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe("validateRegexPattern", () => {
  it("accepts simple patterns", () => {
    for (const p of ["lawson", "^a|b$", "\\d{1,4}円", "(foo|bar)baz", "[a-z]+x"]) {
      expect(validateRegexPattern(p)).toBeNull();
    }
  });
  it("rejects dangerous or invalid ones", () => {
    expect(validateRegexPattern("")).toBe("empty");
    expect(validateRegexPattern("a".repeat(81))).toBe("too_long");
    expect(validateRegexPattern("(a)\\1")).toBe("backreference");
    expect(validateRegexPattern("(?=a)b")).toBe("lookaround");
    expect(validateRegexPattern("(?<!a)b")).toBe("lookaround");
    expect(validateRegexPattern("(a+)+")).toBe("nested_quantifier");
    expect(validateRegexPattern("(.*)*")).toBe("nested_quantifier");
    expect(validateRegexPattern("(a|b+){2,}")).toBe("nested_quantifier");
    expect(validateRegexPattern("a{1,1000}")).toBe("large_repeat");
    expect(validateRegexPattern("[")).toBe("syntax");
    for (const p of [
      "(a|a)*c",
      "((a+))+c",
      "(.|.)*c",
      "(?:a|a)*c",
      "(foo|fo)*bar",
      "(a*)*",
      "(a+)+$",
    ]) {
      expect(validateRegexPattern(p), p).toBe("nested_quantifier");
    }
    expect(validateRegexPattern(".*a.*b.*c")).toBe("too_complex");
    expect(validateRegexPattern("(a)(b)(c)(d)(e)")).toBe("too_complex");
    expect(validateRegexPattern("a|b|c|d|e|f|g|h|i|j")).toBe("too_complex");
    expect(validateRegexPattern("a**")).toBe("syntax");
    expect(validateRegexPattern("*a")).toBe("nested_quantifier");
  });
  it("chấp nhận mẫu thực tế và chạy nhanh trên đầu vào xấu nhất", () => {
    for (const p of [
      "^(lawson|familymart)\\s*\\d+",
      ".*コンビニ.*",
      "^(?:jr|東京メトロ)",
      "a{2,}b",
      "[a-z]+?x",
      "\\bpasmo\\b",
    ]) {
      expect(validateRegexPattern(p), p).toBeNull();
    }
    const worst = "a".repeat(256);
    for (const p of [".*a.*b", "a*a*b", "[a-z]+[a-z]+!"]) {
      const t0 = performance.now();
      ruleMatches(rule({ id: "1", matchType: "regex", pattern: p }), worst);
      expect(performance.now() - t0, p).toBeLessThan(500);
    }
  });
});

describe("suggestCategory", () => {
  const rules: CategoryRule[] = [
    rule({ id: "r1", name: "Combini", pattern: "lawson", categoryId: "food", priority: 2 }),
    rule({ id: "r2", name: "Mọi thứ Lawson", pattern: "law", categoryId: "misc" }),
    rule({
      id: "r3",
      name: "Tắt",
      pattern: "lawson",
      categoryId: "off",
      enabled: false,
      priority: 0,
    }),
    rule({
      id: "r4",
      name: "Regex",
      matchType: "regex",
      pattern: "^law",
      categoryId: "re",
      priority: 1,
    }),
  ];

  it("orders by priority then array order", () => {
    expect(orderRules(rules).map((r) => r.id)).toEqual(["r3", "r4", "r1", "r2"]);
  });

  it("returns the winning rule, all matched rules, and skips disabled rules", () => {
    const r = suggestCategory("Lawson 渋谷", rules);
    expect(r.suggestion).toMatchObject({ categoryId: "re", rule: { id: "r4", name: "Regex" } });
    expect(r.matched.map((x) => x.id)).toEqual(["r4", "r1", "r2"]);
    expect(r.ignored).toEqual([]);
  });

  it("returns null when nothing matches", () => {
    expect(suggestCategory("Unknown shop", rules)).toEqual({
      suggestion: null,
      matched: [],
      ignored: [],
    });
    expect(suggestCategory("anything", [])).toEqual({ suggestion: null, matched: [], ignored: [] });
  });

  it("ignores rules whose category is archived and falls to the next rule", () => {
    const r = suggestCategory("Lawson", rules, { unavailableCategoryIds: new Set(["re"]) });
    expect(r.suggestion?.rule.id).toBe("r1");
    expect(r.ignored.map((x) => x.id)).toEqual(["r4"]);
  });

  it("gives no suggestion when the only matching category is unavailable", () => {
    const r = suggestCategory("zzz", [rule({ id: "a", pattern: "zzz", categoryId: "gone" })], {
      unavailableCategoryIds: new Set(["gone"]),
    });
    expect(r.suggestion).toBeNull();
    expect(r.ignored).toHaveLength(1);
  });

  it("keeps array order for rules without priority", () => {
    const r = suggestCategory("abc", [
      rule({ id: "first", pattern: "a", categoryId: "1" }),
      rule({ id: "second", pattern: "abc", categoryId: "2" }),
    ]);
    expect(r.suggestion?.rule.id).toBe("first");
  });
});
