/**
 * D36: phần thuần của nhận xét định kỳ — bản tóm tắt gửi AI, nhận xét theo luật (dự phòng) và đọc
 * JSON của AI. Không I/O.
 */
import type { InsightAnalysis, InsightStats } from "@/contracts/insights";
import { numberTokens, usesOnlyKnownNumbers } from "@/domain/advisor";
import { addDays, parseLocalDate, type LocalDate } from "@/domain/dates";
import { formatMoney } from "@/domain/money";

export const INSIGHT_SUMMARY_MAX_CHARS = 6_000;
const MAX_HEADLINE = 160;
const MAX_ITEM = 320;
const MAX_ITEMS = 5;

const KIND_NOUN: Record<InsightStats["kind"], string> = {
  day: "hôm nay",
  week: "tuần này",
  month: "tháng này",
  year: "năm nay",
};
const PREV_NOUN: Record<InsightStats["kind"], string> = {
  day: "hôm qua",
  week: "tuần trước",
  month: "tháng trước",
  year: "năm trước",
};

/** "15/12/2026" — AI chép lại nguyên dạng nên không đưa ngày ISO vào bản tóm tắt. */
const vd = (d: LocalDate) => {
  const p = parseLocalDate(d);
  return `${String(p.day).padStart(2, "0")}/${String(p.month).padStart(2, "0")}/${p.year}`;
};

/** Phần trăm thay đổi làm tròn số nguyên; kỳ trước bằng 0 → null. */
export function pctChange(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

const pctText = (p: number | null) => (p === null ? "-" : `${p > 0 ? "+" : ""}${p}%`);

/** Bản tóm tắt dạng dòng, số đã định dạng sẵn và kèm các chênh lệch đã tính (AI chỉ chép lại). */
export function buildInsightSummary(s: InsightStats): string {
  const m = (n: number) => formatMoney(n, s.currency);
  const md = (n: number) => formatMoney(n, s.currency, { sign: "always" });
  const lines: string[] = [];
  lines.push(`Kỳ: ${s.title}. So với: ${s.previous.title}.`);
  if (s.asOf < addDays(s.endExclusive, -1)) {
    lines.push(`Kỳ chưa kết thúc: số liệu tạm tính đến ${vd(s.asOf)} (kỳ trước là cả kỳ).`);
  }
  lines.push(
    `Thu ${m(s.income)} (kỳ trước ${m(s.previous.income)}); chi ${m(s.spent)} (kỳ trước ${m(s.previous.spent)}, chênh ${md(s.spent - s.previous.spent)}, ${pctText(pctChange(s.spent, s.previous.spent))}); còn lại ${m(s.net)}.`,
  );
  lines.push(
    `${s.transactionCount} giao dịch; ${s.spendDays} ngày có chi; trung bình ${m(s.perDay)}/ngày.`,
  );
  if (s.categories.length > 0) {
    lines.push("Chi theo danh mục [tên | kỳ này | tỷ trọng | kỳ trước | chênh]:");
    for (const c of s.categories) {
      lines.push(
        `- ${c.name} | ${m(c.amount)} | ${String(c.sharePct).replace(".", ",")}% | ${m(c.previous)} | ${md(c.amount - c.previous)}`,
      );
    }
  }
  if (s.topExpenses.length > 0) {
    lines.push("Khoản chi lớn nhất:");
    for (const t of s.topExpenses)
      lines.push(`- ${vd(t.date)} ${t.label} (${t.category}) ${m(t.amount)}`);
  }
  if (s.budget) {
    const b = s.budget;
    const perDayLeft = b.daysLeft > 0 ? Math.floor(Math.max(0, b.remaining) / b.daysLeft) : 0;
    lines.push(
      `Ngân sách kỳ lương ${vd(b.periodStart)} – ${vd(addDays(b.periodEndExclusive, -1))}: hạn mức ${m(b.limit)}, đã chi ${m(b.spent)}, còn ${m(b.remaining)}, còn ${b.daysLeft} ngày (trung bình ≈ ${m(perDayLeft)}/ngày).`,
    );
    if (b.overspent.length > 0) {
      lines.push(`Vượt hạn mức: ${b.overspent.map((o) => `${o.name} ${m(o.over)}`).join("; ")}.`);
    }
  } else {
    lines.push("Chưa có ngân sách cho kỳ hiện tại.");
  }
  lines.push(
    `Tiết kiệm tự do ${m(s.savings.freeSavings)}; trong sổ ${m(s.savings.inBooks)}; đang cho vay ${m(s.savings.lentOut)}.`,
  );
  if (s.upcoming.length > 0) {
    lines.push("Sắp tới (7 ngày):");
    for (const u of s.upcoming) {
      lines.push(
        `- ${vd(u.date)} ${u.label} ${u.direction === "in" ? "thu" : "chi"} ${m(u.amount)}`,
      );
    }
  }
  const text = lines.join("\n");
  return text.length > INSIGHT_SUMMARY_MAX_CHARS ? text.slice(0, INSIGHT_SUMMARY_MAX_CHARS) : text;
}

/** Nhận xét theo luật: dùng khi AI tắt/lỗi, và để thay câu AI có số lạ. */
export function rulesInsight(s: InsightStats): InsightAnalysis {
  const m = (n: number) => formatMoney(n, s.currency);
  const noun = KIND_NOUN[s.kind];
  const prev = PREV_NOUN[s.kind];
  const observations: string[] = [];
  const suggestions: string[] = [];

  if (s.transactionCount === 0) {
    return {
      headline: `Chưa có giao dịch nào ${noun}.`,
      observations: ["Không có thu hay chi được ghi trong kỳ này."],
      suggestions: ["Nếu có khoản chưa ghi, hãy thêm để báo cáo sát thực tế."],
    };
  }

  const change = pctChange(s.spent, s.previous.spent);
  const headline =
    change === null
      ? `Chi ${noun}: ${m(s.spent)}.`
      : change > 0
        ? `Chi ${noun} ${m(s.spent)}, cao hơn ${prev} ${change}%.`
        : change < 0
          ? `Chi ${noun} ${m(s.spent)}, thấp hơn ${prev} ${-change}%.`
          : `Chi ${noun} ${m(s.spent)}, bằng ${prev}.`;

  if (s.income > 0) observations.push(`Thu ${m(s.income)}, còn lại ${m(s.net)} sau chi tiêu.`);
  const top = s.categories[0];
  if (top) {
    observations.push(
      `Chi nhiều nhất cho ${top.name}: ${m(top.amount)} (${String(top.sharePct).replace(".", ",")}%).`,
    );
  }
  const riser = [...s.categories]
    .filter((c) => c.amount - c.previous > 0)
    .sort((a, b) => b.amount - b.previous - (a.amount - a.previous))[0];
  if (riser && riser.previous > 0) {
    observations.push(`${riser.name} tăng từ ${m(riser.previous)} lên ${m(riser.amount)}.`);
  }
  const big = s.topExpenses[0];
  if (big) observations.push(`Khoản lớn nhất: ${big.label} ${m(big.amount)} (${vd(big.date)}).`);

  if (s.budget) {
    const b = s.budget;
    if (b.overspent.length > 0) {
      suggestions.push(
        `Đã vượt hạn mức ${b.overspent.map((o) => o.name).join(", ")}: chuyển tiền từ danh mục còn dư hoặc giảm chi phần còn lại của kỳ.`,
      );
    }
    if (b.remaining > 0 && b.daysLeft > 0) {
      suggestions.push(
        `Ngân sách còn ${m(b.remaining)} cho ${b.daysLeft} ngày: giữ trung bình khoảng ${m(Math.floor(b.remaining / b.daysLeft))}/ngày, ngày đi làm ít hơn ngày nghỉ.`,
      );
    } else if (b.remaining < 0) {
      suggestions.push(
        `Ngân sách đã âm ${m(-b.remaining)}: tạm dừng các khoản chi không cần thiết.`,
      );
    }
  } else {
    suggestions.push("Lập ngân sách cho kỳ lương để theo dõi mức chi mỗi ngày.");
  }
  if (riser && riser.previous > 0 && suggestions.length < 3) {
    suggestions.push(`Xem lại các khoản ${riser.name} vì danh mục này tăng so với ${prev}.`);
  }
  const outgoing = s.upcoming.filter((u) => u.direction === "out");
  if (outgoing.length > 0) {
    const first = outgoing[0]!;
    suggestions.push(`Chuẩn bị ${m(first.amount)} cho ${first.label} ngày ${vd(first.date)}.`);
  }
  if (suggestions.length === 0) suggestions.push("Giữ nhịp chi tiêu như hiện tại.");
  return { headline, observations, suggestions };
}

export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, "");
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
}

const clip = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** Số được phép xuất hiện trong câu của AI: số trong bản tóm tắt và trong nhận xét theo luật. */
export function allowedInsightNumbers(summary: string, rules: InsightAnalysis): Set<string> {
  return new Set([
    ...numberTokens(summary),
    ...numberTokens([rules.headline, ...rules.observations, ...rules.suggestions].join(" ")),
  ]);
}

/**
 * Đọc JSON của AI khoan dung. Câu có số không có trong dữ liệu bị bỏ (AI không được bịa số).
 * Không còn nhận xét hoặc đề xuất nào dùng được → null (dùng bản theo luật).
 */
export function parseInsight(
  content: string,
  allowed: ReadonlySet<string>,
  rules: InsightAnalysis,
): InsightAnalysis | null {
  const raw = extractJson(content) as {
    headline?: unknown;
    observations?: unknown;
    suggestions?: unknown;
  } | null;
  if (!raw || typeof raw !== "object") return null;
  const ok = (t: string | null): t is string => t !== null && usesOnlyKnownNumbers(t, allowed);
  const list = (v: unknown) =>
    (Array.isArray(v) ? v : [])
      .slice(0, MAX_ITEMS + 2)
      .map((x) => clip(x, MAX_ITEM))
      .filter(ok)
      .slice(0, MAX_ITEMS);
  const observations = list(raw.observations);
  const suggestions = list(raw.suggestions);
  if (observations.length === 0 || suggestions.length === 0) return null;
  const headline = clip(raw.headline, MAX_HEADLINE);
  return { headline: ok(headline) ? headline : rules.headline, observations, suggestions };
}
