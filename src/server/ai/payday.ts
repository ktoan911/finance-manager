import "server-only";

/**
 * D39: AI giải thích phương án Nhận lương (số do bộ tính đưa ra; AI không tự tính số). Một request
 * không công cụ, JSON, suy nghĩ "low" để trả lời nhanh khi người dùng đang chờ. Lỗi → theo luật.
 */
import type { PaydayExplanation, PaydayPlanVM } from "@/contracts/payday";
import type { Currency } from "@/domain/money";
import { paydaySummary, parsePaydayExplanation, rulesExplanation } from "@/domain/payday";
import { createProviderChat, resolveAiProvider } from "./provider";
import { getServerEnv } from "@/server/env";

const SYSTEM = [
  "Bạn là cố vấn tài chính cá nhân của Sổ Tiền (người dùng sống ở Nhật). Tiếng Việt, ngắn, cụ thể.",
  "Người dùng vừa nhận lương; app đã chia hạn mức từng danh mục, nạp quỹ và phần vào Tiết kiệm tự do.",
  "Giải thích vì sao chia như vậy (dựa trên chi kỳ trước, trung vị, siết/nới, khoản lớn) và đưa 2–4 lời khuyên làm được ngay.",
  "KHÔNG tự tính hay bịa số: mọi số tiền phải chép đúng từ dữ liệu (giữ định dạng).",
  'Trả về DUY NHẤT JSON: {"summary": string (1–2 câu), "tips": [2–4 chuỗi]}.',
].join("\n");

export async function explainPayday(
  plan: PaydayPlanVM,
  currency: Currency,
): Promise<PaydayExplanation> {
  const rules = rulesExplanation(plan, currency);
  const provider = resolveAiProvider(getServerEnv());
  if (!provider) return rules;
  const summary = paydaySummary(plan, currency);
  try {
    const chat = createProviderChat(provider, { timeoutMs: 30_000 });
    const res = await chat({
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Dữ liệu:\n${summary}\n\nTrả JSON như hướng dẫn.` },
      ],
      maxCompletionTokens: 700,
      reasoningEffort: "low",
      responseFormat: "json_object",
      temperature: 0.3,
    });
    return (res.content && parsePaydayExplanation(res.content, summary, rules)) || rules;
  } catch (error) {
    console.error("[payday] AI failed", error instanceof Error ? error.message : error);
    return rules;
  }
}
