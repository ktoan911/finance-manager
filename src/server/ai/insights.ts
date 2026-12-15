import "server-only";

/**
 * D36: AI phân tích sâu số liệu một kỳ (ngày/tuần/tháng/năm) rồi đưa nhận xét và đề xuất.
 * Một request không công cụ, JSON `{ headline, observations[], suggestions[] }`, có suy nghĩ
 * (mức "medium") vì đây là việc chạy nền, không ai chờ. Lỗi/chưa bật AI → nhận xét theo luật.
 */
import type { InsightAnalysis, InsightStats } from "@/contracts/insights";
import {
  allowedInsightNumbers,
  buildInsightSummary,
  parseInsight,
  rulesInsight,
} from "@/domain/insights/analysis";
import type { ChatCompletionFn } from "./chat";
import { createProviderChat, type AiProviderConfig } from "./provider";

export const INSIGHT_MAX_COMPLETION_TOKENS = 1_400;

const SCOPE: Record<InsightStats["kind"], string> = {
  day: "một ngày: nêu điểm đáng chú ý của hôm nay và việc nên làm ngay ngày mai",
  week: "một tuần: nhịp chi theo ngày, danh mục lệch so với tuần trước, kế hoạch tuần tới",
  month:
    "một tháng: cơ cấu chi, xu hướng so với tháng trước, mức để dành, điều chỉnh hạn mức tháng tới",
  year: "một năm: bức tranh cả năm, danh mục tốn nhất, thói quen cần giữ/bỏ, mục tiêu năm tới",
};

const SYSTEM_PROMPT = [
  "Bạn là cố vấn tài chính cá nhân của ứng dụng Sổ Tiền (người dùng sống ở Nhật). Viết tiếng Việt, thẳng thắn, cụ thể, thân thiện.",
  "Phân tích sâu: tìm nguyên nhân, bất thường, xu hướng và rủi ro (ngân sách, khoản sắp chi, tiết kiệm); không chỉ nhắc lại số.",
  "Chỉ dựa trên dữ liệu được cung cấp. KHÔNG tự tính hay bịa số mới: mọi số tiền/phần trăm phải chép đúng từ dữ liệu (giữ nguyên định dạng).",
  "Đề xuất phải làm được ngay trong app (chỉnh hạn mức, chuyển tiền giữa danh mục, bổ sung tiết kiệm, mở sổ, cắt khoản chi cụ thể). Không tư vấn đầu tư cụ thể.",
  'Trả về DUY NHẤT một JSON: {"headline": string (1 câu), "observations": [3-5 chuỗi], "suggestions": [2-4 chuỗi]}.',
].join("\n");

export function createInsightChat(
  config: AiProviderConfig,
  options: { fetchImpl?: typeof fetch } = {},
): ChatCompletionFn {
  const base = createProviderChat(config, { timeoutMs: 45_000, ...options });
  return (request) =>
    base({
      messages: request.messages,
      maxCompletionTokens: INSIGHT_MAX_COMPLETION_TOKENS,
      reasoningEffort: "medium",
      responseFormat: "json_object",
      temperature: 0.4,
    });
}

/** Không bao giờ ném: lỗi/AI tắt/JSON hỏng → nhận xét theo luật (`source: "rules"`). */
export async function analyzeInsight(
  chat: ChatCompletionFn | null,
  stats: InsightStats,
): Promise<{ analysis: InsightAnalysis; source: "ai" | "rules" }> {
  const rules = rulesInsight(stats);
  if (!chat || stats.transactionCount === 0) return { analysis: rules, source: "rules" };
  const summary = buildInsightSummary(stats);
  try {
    const res = await chat({
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        {
          role: "user",
          content: `Phân tích ${SCOPE[stats.kind]}.\n\nDữ liệu:\n${summary}\n\nTrả JSON như hướng dẫn.`,
        },
      ],
    });
    const parsed = res.content
      ? parseInsight(res.content, allowedInsightNumbers(summary, rules), rules)
      : null;
    return parsed ? { analysis: parsed, source: "ai" } : { analysis: rules, source: "rules" };
  } catch (error) {
    console.error("[insights] AI failed", error instanceof Error ? error.message : error);
    return { analysis: rules, source: "rules" };
  }
}
