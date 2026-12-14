import "server-only";

/**
 * Diễn giải AI cho đánh giá tháng (D25 §5): MỘT request Groq không công cụ, đầu vào là bản tóm tắt
 * kết quả bộ tính (≤ ~2.000 token), đầu ra JSON ngắn (`max_completion_tokens` 700):
 * `{ title, highlights[3], recommendations[3]{ text, refId } }`.
 *
 * - Parse khoan dung (bỏ code fence, lấy khối `{…}` đầu tiên), cắt độ dài, `refId` lạ → null.
 * - AI không được tạo số mới: câu nào chứa số không có trong bản tóm tắt bị thay bằng câu theo luật.
 * - Lỗi Groq / thiếu key / JSON hỏng → văn bản theo luật (`source: "rules"`), trang vẫn đủ số.
 * - Chỉ dùng `createGroqChat` (không sửa groq.ts): giới hạn token và `response_format` được ghi
 *   đè trong `fetchImpl` bọc quanh request.
 */
import type {
  AdvisorNarrativeVM,
  AllocationPlanVM,
  SpendingAssessmentVM,
} from "@/contracts/advisor";
import { numberTokens, usesOnlyKnownNumbers } from "@/domain/advisor";
import { formatMoney, type Currency } from "@/domain/money";
import { createGroqChat, GroqError, type ChatCompletionFn } from "./groq";

/** Giới hạn ký tự bản tóm tắt (~2.000 token với tiếng Việt + số). */
export const NARRATIVE_SUMMARY_MAX_CHARS = 5_000;
export const NARRATIVE_MAX_COMPLETION_TOKENS = 700;
const MAX_TITLE = 140;
const MAX_ITEM = 260;

export interface NarrativeSource {
  assessment: SpendingAssessmentVM;
  plans: readonly AllocationPlanVM[];
  currency: Currency;
}

/** Id được phép tham chiếu trong khuyến nghị. */
export function allowedRefIds(src: NarrativeSource): Set<string> {
  const ids = new Set<string>(["emergency", "savings"]);
  for (const c of src.assessment.categories) ids.add(c.id);
  for (const p of src.plans) {
    ids.add(p.id);
    for (const c of p.categories) ids.add(c.id);
    for (const g of p.goals) ids.add(g.id);
  }
  return ids;
}

/** Bản tóm tắt gọn gửi cho AI (văn bản dòng, số đã định dạng sẵn). */
export function buildNarrativeSummary(src: NarrativeSource): string {
  const m = (n: number) => formatMoney(n, src.currency);
  const a = src.assessment;
  const lines: string[] = [];
  lines.push(`Kỳ được đánh giá: ${a.period.label} (${a.historyPeriods.length} kỳ lịch sử).`);
  if (a.dataNote) lines.push(a.dataNote);
  lines.push(
    `Thu nhập ${m(a.income.amount)} (${a.income.label}); tổng chi ${m(a.totalSpent)}; trung vị tổng chi ${m(a.medianTotalSpent)}; để dành ${m(a.saved)}${a.savingsRatePct === null ? "" : ` (${String(a.savingsRatePct).replace(".", ",")} %)`}.`,
  );
  lines.push("Danh mục [id | tên | nhóm | kỳ này | trung vị | chênh | xu hướng | hạn mức | cờ]:");
  for (const c of a.categories.slice(0, 10)) {
    lines.push(
      `- ${c.id} | ${c.category.name} | ${c.bucket} | ${m(c.last)} | ${m(c.median)} | ${m(c.deltaVsMedian)} | ${c.trend} | ${c.lastLimit === null ? "-" : m(c.lastLimit)} | ${c.flags.join(",") || "-"}`,
    );
  }
  if (a.flags.length > 0) {
    lines.push("Cờ:");
    for (const f of a.flags.slice(0, 6)) lines.push(`- ${f.refId}: ${f.message}`);
  }
  for (const p of src.plans) {
    lines.push(
      `Phương án ${p.id} (${p.label}) cho kỳ ${p.targetPeriod.label}: thu nhập ${m(p.income.amount)}; tiết kiệm mong muốn ${m(p.desiredSavings)}, đạt ${m(p.achievedSavings)} (${p.feasible ? "khả thi" : `không khả thi, tối đa ${m(p.maxFeasibleSavings)}`}); dự phòng ${m(p.emergency.proposed)} (mục tiêu ${m(p.emergency.targetAmount)}); phần dư ${m(p.leftover)}.`,
    );
    const changed = p.categories
      .filter((c) => c.cut > 0 || c.deltaVsCurrent !== 0)
      .slice(0, 6)
      .map(
        (c) =>
          `${c.id} ${c.category.name} ${m(c.proposed)}${c.cut > 0 ? ` (cắt ${m(c.cut)})` : ""}`,
      );
    if (changed.length > 0) lines.push(`  Hạn mức: ${changed.join("; ")}.`);
    const goals = p.goals
      .filter((g) => g.proposed > 0 || g.neededPerPeriod > 0)
      .slice(0, 5)
      .map(
        (g) =>
          `${g.id} ${g.goal.name} nạp ${m(g.proposed)}/cần ${m(g.neededPerPeriod)}${g.onTrack ? "" : " (chưa kịp hạn)"}`,
      );
    if (goals.length > 0) lines.push(`  Quỹ: ${goals.join("; ")}.`);
  }
  let text = lines.join("\n");
  if (text.length > NARRATIVE_SUMMARY_MAX_CHARS) text = text.slice(0, NARRATIVE_SUMMARY_MAX_CHARS);
  return text;
}

const SYSTEM_PROMPT = [
  "Bạn là cố vấn chi tiêu cá nhân của ứng dụng Sổ Tiền. Viết tiếng Việt, ngắn gọn, thân thiện.",
  "Chỉ dựa trên dữ liệu được cung cấp. KHÔNG tự tính hay bịa số: mọi số tiền/phần trăm phải chép đúng từ dữ liệu (giữ nguyên định dạng).",
  "Không tư vấn đầu tư cụ thể (cổ phiếu, coin).",
  'Trả về DUY NHẤT một JSON: {"title": string, "highlights": [3 chuỗi], "recommendations": [3 đối tượng {"text": string, "refId": string}]}.',
  "refId phải là một id có trong dữ liệu (cat:…, goal:…, plan:…, emergency, savings).",
].join("\n");

/** Bọc `fetch`: ép request về JSON ngắn (giới hạn token, `response_format`), không công cụ. */
export function narrativeFetch(base: typeof fetch = fetch): typeof fetch {
  return async (input, init) => {
    if (init && typeof init.body === "string") {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        body.max_completion_tokens = NARRATIVE_MAX_COMPLETION_TOKENS;
        body.response_format = { type: "json_object" };
        body.temperature = 0.3;
        // Không sinh token suy nghĩ: đã đo Groq nhận "none" với qwen3.8; tránh JSON 700 token bị cắt
        // và tiết kiệm hạn mức OTPM 1.000/phút của gói miễn phí.
        body.reasoning_effort = "none";
        delete body.reasoning_format;
        delete body.tools;
        delete body.tool_choice;
        delete body.parallel_tool_calls;
        return base(input, { ...init, body: JSON.stringify(body) });
      } catch {
        // body không phải JSON: gửi nguyên.
      }
    }
    return base(input, init);
  };
}

export function createNarrativeChat(options: { apiKey: string; model: string }): ChatCompletionFn {
  return createGroqChat({
    apiKey: options.apiKey,
    model: options.model,
    fetchImpl: narrativeFetch(),
    timeoutMs: 30_000,
  });
}

function extractJson(text: string): unknown {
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

/**
 * Đọc JSON của AI một cách khoan dung rồi kiểm số: câu có số lạ → thay bằng câu theo luật cùng vị
 * trí (hoặc bỏ). Không đọc được gì dùng được → null.
 */
export function parseNarrative(
  content: string,
  allowedNumbers: ReadonlySet<string>,
  refIds: ReadonlySet<string>,
  rules: AdvisorNarrativeVM,
): Pick<AdvisorNarrativeVM, "title" | "highlights" | "recommendations"> | null {
  const raw = extractJson(content) as {
    title?: unknown;
    highlights?: unknown;
    recommendations?: unknown;
  } | null;
  if (!raw || typeof raw !== "object") return null;
  const ok = (t: string | null): t is string =>
    t !== null && usesOnlyKnownNumbers(t, allowedNumbers);

  const title = clip(raw.title, MAX_TITLE);
  const highlights: string[] = [];
  const rawHighlights = Array.isArray(raw.highlights) ? raw.highlights.slice(0, 3) : [];
  rawHighlights.forEach((h, i) => {
    const t = clip(h, MAX_ITEM);
    if (ok(t)) highlights.push(t);
    else if (rules.highlights[i]) highlights.push(rules.highlights[i]!);
  });
  const recommendations: AdvisorNarrativeVM["recommendations"] = [];
  const rawRecs = Array.isArray(raw.recommendations) ? raw.recommendations.slice(0, 3) : [];
  rawRecs.forEach((r, i) => {
    const obj = (typeof r === "string" ? { text: r } : r) as { text?: unknown; refId?: unknown };
    const t = clip(obj?.text, MAX_ITEM);
    if (ok(t)) {
      const refId = typeof obj.refId === "string" && refIds.has(obj.refId) ? obj.refId : null;
      recommendations.push({ text: t, refId });
    } else if (rules.recommendations[i]) {
      recommendations.push(rules.recommendations[i]!);
    }
  });
  const aiItems = highlights.length + recommendations.length;
  if (aiItems === 0) return null;
  return {
    title: ok(title) ? title : rules.title,
    highlights: highlights.length > 0 ? highlights : rules.highlights,
    recommendations: recommendations.length > 0 ? recommendations : rules.recommendations,
  };
}

export type NarrativeOutcome = AdvisorNarrativeVM;

function fallback(rules: AdvisorNarrativeVM, reason: string): AdvisorNarrativeVM {
  return { ...rules, source: "rules", model: null, fallbackReason: reason };
}

function groqReason(error: unknown): string {
  if (error instanceof GroqError) {
    if (error.status === 429) return "Groq đang giới hạn lượt gọi; đây là nhận xét theo luật.";
    if (error.status === 401 || error.status === 403)
      return "API key Groq không hợp lệ; đây là nhận xét theo luật.";
    if (error.status === 413) return "Bản tóm tắt quá lớn cho model; đây là nhận xét theo luật.";
  }
  return "Trợ lý AI đang lỗi; đây là nhận xét theo luật.";
}

/**
 * Một request duy nhất. `chat = null` (thiếu GROQ_API_KEY) → văn bản theo luật.
 * Không bao giờ ném: mọi lỗi → `source: "rules"` kèm `fallbackReason`.
 */
export async function narrateReview(options: {
  chat: ChatCompletionFn | null;
  model: string | null;
  source: NarrativeSource;
  rules: AdvisorNarrativeVM;
}): Promise<AdvisorNarrativeVM> {
  const { chat, model, source, rules } = options;
  if (!chat || !model)
    return fallback(rules, "Trợ lý AI chưa bật (thiếu GROQ_API_KEY); đây là nhận xét theo luật.");
  const summary = buildNarrativeSummary(source);
  try {
    const res = await chat({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Dữ liệu tháng:\n${summary}\n\nTrả JSON như hướng dẫn.` },
      ],
    });
    const allowedNumbers = new Set([
      ...numberTokens(summary),
      ...numberTokens(
        [rules.title, ...rules.highlights, ...rules.recommendations.map((r) => r.text)].join(" "),
      ),
    ]);
    const parsed = res.content
      ? parseNarrative(res.content, allowedNumbers, allowedRefIds(source), rules)
      : null;
    if (!parsed)
      return fallback(rules, "AI trả lời không đúng định dạng; đây là nhận xét theo luật.");
    return { source: "ai", model, ...parsed, fallbackReason: null };
  } catch (error) {
    console.error("[advisor] narrative failed", error instanceof Error ? error.message : error);
    return fallback(rules, groqReason(error));
  }
}
