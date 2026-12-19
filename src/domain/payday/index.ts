/**
 * D39: phần thuần của "Nhận lương" — bản tóm tắt phương án gửi AI, giải thích theo luật (dự phòng)
 * và đọc JSON của AI (câu có số lạ bị bỏ). Không I/O.
 */
import type { PaydayExplanation, PaydayPlanVM } from "@/contracts/payday";
import { numberTokens, usesOnlyKnownNumbers } from "@/domain/advisor";
import { extractJson } from "@/domain/insights/analysis";
import { formatMoney, type Currency } from "@/domain/money";

const BUCKET: Record<PaydayPlanVM["categories"][number]["bucket"], string> = {
  fixed: "cố định",
  essential: "thiết yếu",
  flexible: "linh hoạt",
};

export function paydaySummary(p: PaydayPlanVM, currency: Currency): string {
  const m = (n: number) => formatMoney(n, currency);
  const lines = [
    `Lương thực nhận ${m(p.income)}; muốn để dành ${m(p.desiredSavings)}.`,
    `Tổng hạn mức ${m(p.limitsTotal)}; nạp quỹ ${m(p.goalsTotal)}; trả nợ ${m(p.debtTotal)}; phần lương không chia vào hạn mức hay quỹ (nằm lại Tiết kiệm tự do khi lương đã ghi vào tài khoản) ${m(p.toFreeSavings)}.`,
    p.feasible ? "Đạt mục tiêu để dành." : "Không đạt đủ mục tiêu để dành.",
    "Hạn mức [danh mục | nhóm | kỳ trước | trung vị | đề xuất | ghi chú]:",
    ...p.categories.map(
      (c) =>
        `- ${c.name} | ${BUCKET[c.bucket]} | ${m(c.last)} | ${m(c.median)} | ${m(c.proposed)}${
          c.adjustment === "tighten"
            ? " | muốn siết"
            : c.adjustment === "loosen"
              ? " | muốn nới"
              : ""
        }${c.special > 0 ? ` | gồm khoản lớn ${m(c.special)}` : ""}${
          c.overspendDeduct > 0 ? ` | trừ chi lố tháng trước ${m(c.overspendDeduct)}` : ""
        }${
          c.advancedOut > 0
            ? ` | tháng trước đã ứng ${m(c.advancedOut)}, còn dùng ${m(c.proposed - c.advancedOut)}`
            : ""
        }`,
    ),
    ...(p.uncategorizedSpecial > 0
      ? [`Khoản lớn không gắn danh mục: ${m(p.uncategorizedSpecial)}.`]
      : []),
    ...(p.goals.length > 0
      ? [
          "Quỹ mục tiêu:",
          ...p.goals.map(
            (g) => `- ${g.name}: nạp ${m(g.proposed)} (cần ${m(g.neededPerPeriod)}/kỳ)`,
          ),
        ]
      : []),
    ...p.notes.map((n) => `Ghi chú: ${n}`),
  ];
  return lines.join("\n").slice(0, 6_000);
}

export function rulesExplanation(p: PaydayPlanVM, currency: Currency): PaydayExplanation {
  const m = (n: number) => formatMoney(n, currency);
  const tips: string[] = [];
  const tightened = p.categories.filter((c) => c.adjustment === "tighten");
  if (tightened.length > 0)
    tips.push(
      `Đã siết ${tightened.map((c) => c.name).join(", ")}: theo dõi các danh mục này trong tuần đầu.`,
    );
  const over = p.categories.filter((c) => c.last > c.proposed && c.last > 0);
  if (over.length > 0)
    tips.push(
      `${over.map((c) => c.name).join(", ")} kỳ trước chi nhiều hơn hạn mức mới: cần chi ít lại.`,
    );
  const deducted = p.categories.filter((c) => c.overspendDeduct > 0);
  if (deducted.length > 0)
    tips.push(
      `Tháng trước chi lố ${deducted.map((c) => `${c.name} ${m(c.overspendDeduct)}`).join(", ")}: tháng này nhịn phần đó.`,
    );
  const advanced = p.categories.filter((c) => c.advancedOut > 0);
  if (advanced.length > 0)
    tips.push(
      `Tháng trước đã ứng ${advanced.map((c) => `${c.name} ${m(c.advancedOut)}`).join(", ")}: tháng này nhịn phần đó.`,
    );
  if (!p.feasible)
    tips.push("Muốn để dành đủ thì cần giảm thêm các khoản linh hoạt hoặc hạ mục tiêu.");
  if (p.goalsTotal > 0)
    tips.push(`Nạp ${m(p.goalsTotal)} vào quỹ mục tiêu ngay đầu kỳ để không tiêu lẫn.`);
  if (tips.length === 0) tips.push("Giữ các hạn mức này; phần dư cuối kỳ tự về Tiết kiệm tự do.");
  return {
    summary: `Lương ${m(p.income)}: ${m(p.limitsTotal)} cho chi tiêu, ${m(p.goalsTotal)} cho quỹ, ${m(p.toFreeSavings)} vào Tiết kiệm tự do.`,
    tips: tips.slice(0, 4),
    source: "rules",
  };
}

export function parsePaydayExplanation(
  content: string,
  summary: string,
  rules: PaydayExplanation,
): PaydayExplanation | null {
  const raw = extractJson(content) as { summary?: unknown; tips?: unknown } | null;
  if (!raw || typeof raw !== "object") return null;
  const allowed = new Set([
    ...numberTokens(summary),
    ...numberTokens([rules.summary, ...rules.tips].join(" ")),
  ]);
  const clean = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.replace(/\s+/g, " ").trim().slice(0, max) : null;
  const ok = (t: string | null): t is string => t !== null && usesOnlyKnownNumbers(t, allowed);
  const s = clean(raw.summary, 400);
  const tips = (Array.isArray(raw.tips) ? raw.tips : [])
    .slice(0, 6)
    .map((t) => clean(t, 300))
    .filter(ok)
    .slice(0, 5);
  if (!ok(s) || tips.length === 0) return null;
  return { summary: s, tips, source: "ai" };
}
