import { describe, expect, it } from "vitest";
import type { InsightStats } from "@/contracts/insights";
import { asLocalDate as d } from "@/domain/dates";
import { yen } from "@/domain/money";
import {
  allowedInsightNumbers,
  buildInsightSummary,
  parseInsight,
  pctChange,
  rulesInsight,
} from "./analysis";
import {
  endsOn,
  insightPeriod,
  insightsDueOn,
  insightTitle,
  latestDueInsights,
  previousInsightPeriod,
  tokyoHourOf,
} from "./periods";

describe("D36: kỳ nhận xét", () => {
  it("ngày, tuần thứ Hai → Chủ nhật, tháng, năm", () => {
    expect(insightPeriod("day", d("2026-12-15"))).toEqual({
      kind: "day",
      start: "2026-12-15",
      endExclusive: "2026-12-16",
    });
    expect(insightPeriod("week", d("2026-12-15"))).toMatchObject({
      start: "2026-12-14",
      endExclusive: "2026-12-21",
    });
    expect(insightPeriod("week", d("2026-12-20"))).toMatchObject({ start: "2026-12-14" });
    expect(insightPeriod("month", d("2026-02-10"))).toMatchObject({
      start: "2026-02-01",
      endExclusive: "2026-03-01",
    });
    expect(insightPeriod("year", d("2026-07-01"))).toMatchObject({
      start: "2026-01-01",
      endExclusive: "2027-01-01",
    });
    expect(previousInsightPeriod(insightPeriod("month", d("2026-01-15")))).toMatchObject({
      start: "2025-12-01",
    });
  });

  it("đến hạn vào tối ngày cuối kỳ", () => {
    expect(insightsDueOn(d("2026-12-15")).map((p) => p.kind)).toEqual(["day"]);
    expect(insightsDueOn(d("2026-12-20")).map((p) => p.kind)).toEqual(["day", "week"]);
    expect(insightsDueOn(d("2026-11-30")).map((p) => p.kind)).toEqual(["day", "month"]);
    expect(insightsDueOn(d("2026-12-31")).map((p) => p.kind)).toEqual(["day", "month", "year"]);
    expect(insightsDueOn(d("2028-02-29")).map((p) => p.kind)).toEqual(["day", "month"]);
    expect(endsOn("week", d("2027-01-03"))).toBe(true);
  });

  it("kỳ mới nhất đã đến hạn: trước 21:00 lấy kỳ kết thúc hôm qua", () => {
    const before = latestDueInsights(d("2026-12-15"), 10);
    expect(before.map((p) => `${p.kind}:${p.start}`)).toEqual([
      "day:2026-12-14",
      "week:2026-12-07",
      "month:2026-11-01",
      "year:2025-01-01",
    ]);
    expect(latestDueInsights(d("2026-12-15"), 21)[0]).toMatchObject({ start: "2026-12-15" });
    expect(latestDueInsights(d("2026-12-20"), 21)[1]).toMatchObject({ start: "2026-12-14" });
  });

  it("tiêu đề và giờ Tokyo", () => {
    expect(insightTitle(insightPeriod("day", d("2026-12-05")))).toBe("ngày 05/12/2026");
    expect(insightTitle(insightPeriod("week", d("2026-12-31")))).toBe("tuần 28/12–03/01/2027");
    expect(insightTitle(insightPeriod("month", d("2026-12-31")))).toBe("tháng 12/2026");
    expect(insightTitle(insightPeriod("year", d("2026-12-31")))).toBe("năm 2026");
    expect(tokyoHourOf(new Date("2026-12-15T12:05:00Z"))).toBe(21);
    expect(tokyoHourOf(new Date("2026-12-15T15:00:00Z"))).toBe(0);
  });
});

function stats(over: Partial<InsightStats> = {}): InsightStats {
  return {
    kind: "week",
    title: "tuần 07/12–13/12/2026",
    start: d("2026-12-07"),
    endExclusive: d("2026-12-14"),
    asOf: d("2026-12-13"),
    currency: "JPY",
    income: yen(0),
    spent: yen(42_000),
    net: yen(-42_000),
    transactionCount: 9,
    spendDays: 6,
    perDay: yen(6_000),
    previous: { title: "tuần 30/11–06/12/2026", income: yen(277_000), spent: yen(30_000) },
    categories: [
      { name: "Ăn ngoài", amount: yen(18_000), sharePct: 42.9, previous: yen(9_000) },
      { name: "Siêu thị", amount: yen(15_000), sharePct: 35.7, previous: yen(15_000) },
    ],
    topExpenses: [
      { date: d("2026-12-12"), label: "Yakiniku", category: "Ăn ngoài", amount: yen(8_500) },
    ],
    budget: {
      periodStart: d("2026-11-25"),
      periodEndExclusive: d("2026-12-25"),
      limit: yen(150_000),
      spent: yen(120_000),
      remaining: yen(30_000),
      daysLeft: 10,
      overspent: [{ name: "Ăn ngoài", over: yen(2_000) }],
    },
    savings: { freeSavings: yen(95_000), inBooks: yen(0), lentOut: yen(1_000) },
    upcoming: [{ date: d("2026-12-20"), label: "Tiền nhà", amount: yen(65_000), direction: "out" }],
    ...over,
  };
}

describe("D36: phân tích", () => {
  it("chênh lệch phần trăm", () => {
    expect(pctChange(42_000, 30_000)).toBe(40);
    expect(pctChange(1, 0)).toBeNull();
  });

  it("bản tóm tắt chứa số đã tính sẵn", () => {
    const text = buildInsightSummary(stats());
    expect(text).toContain("¥42.000");
    expect(text).toContain("+¥12.000");
    expect(text).toContain("+40%");
    expect(text).toContain("Ăn ngoài | ¥18.000 | 42,9%");
    expect(text).toContain("≈ ¥3.000/ngày");
    expect(text).toContain("Tiền nhà chi ¥65.000");
    expect(text).not.toContain("tạm tính");
    expect(buildInsightSummary(stats({ asOf: d("2026-12-10") }))).toContain(
      "tạm tính đến 10/12/2026",
    );
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });

  it("nhận xét theo luật", () => {
    const r = rulesInsight(stats());
    expect(r.headline).toBe("Chi tuần này ¥42.000, cao hơn tuần trước 40%.");
    expect(r.observations.join(" ")).toContain("Ăn ngoài tăng từ ¥9.000 lên ¥18.000");
    expect(r.suggestions.join(" ")).toContain("vượt hạn mức Ăn ngoài");
    expect(r.suggestions.join(" ")).toContain("¥3.000/ngày");
    expect(rulesInsight(stats({ transactionCount: 0 })).headline).toContain("Chưa có giao dịch");
  });

  it("đọc JSON của AI, bỏ câu có số bịa", () => {
    const s = stats();
    const rules = rulesInsight(s);
    const allowed = allowedInsightNumbers(buildInsightSummary(s), rules);
    const out = parseInsight(
      "```json\n" +
        JSON.stringify({
          headline: "Tuần này chi ¥42.000, tăng 40%.",
          observations: ["Ăn ngoài gấp đôi: ¥18.000.", "Bịa số ¥77.777."],
          suggestions: ["Giữ ¥3.000/ngày đến kỳ lương."],
        }) +
        "\n```",
      allowed,
      rules,
    );
    expect(out).toEqual({
      headline: "Tuần này chi ¥42.000, tăng 40%.",
      observations: ["Ăn ngoài gấp đôi: ¥18.000."],
      suggestions: ["Giữ ¥3.000/ngày đến kỳ lương."],
    });
    expect(parseInsight("không phải JSON", allowed, rules)).toBeNull();
    expect(
      parseInsight(JSON.stringify({ observations: ["x"], suggestions: [] }), allowed, rules),
    ).toBeNull();
    expect(
      parseInsight(
        JSON.stringify({ headline: "¥123.456!", observations: ["a"], suggestions: ["b"] }),
        allowed,
        rules,
      )?.headline,
    ).toBe(rules.headline);
  });
});
