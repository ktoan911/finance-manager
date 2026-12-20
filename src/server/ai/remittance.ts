import "server-only";

/**
 * D52: AI diễn giải gợi ý gửi tiền về nhà. Số do bộ tính đưa ra (tỷ giá 6 tháng, lịch sử gửi, năng
 * lực, tiền hiện có, phí); AI chỉ giải thích và khuyên, không tự tính số — câu nào có số lạ bị bỏ.
 * Lỗi hoặc chưa bật AI → lời giải thích theo luật.
 */
import type { PaydayExplanation } from "@/contracts/payday";
import { parsePaydayExplanation } from "@/domain/payday";
import type { RemitAdvice } from "@/domain/remittance/advisor";
import type { SendSummary } from "@/domain/remittance/send";
import { getServerEnv } from "@/server/env";
import { createProviderChat, resolveAiProvider } from "./provider";

const SYSTEM = [
  "Bạn là cố vấn tài chính cho người Việt đi làm ở Nhật; mục tiêu chính của họ là gửi tiền về nhà.",
  "Dựa vào dữ liệu (tỷ giá 6 tháng, lịch sử gửi, thu chi, tiền dư, phí gửi, dịp sắp tới), giải thích",
  "ngắn gọn nên gửi lúc nào, bao nhiêu, gửi một lần hay chia, và 3–5 lời khuyên làm được ngay.",
  "Không dự đoán tỷ giá tương lai; nói rõ chỉ so với quá khứ. Tiếng Việt, cụ thể, thân thiện.",
  "KHÔNG tự tính hay bịa số: mọi con số phải chép đúng từ dữ liệu (giữ định dạng).",
  'Trả về DUY NHẤT JSON: {"summary": string (1–2 câu), "tips": [3–5 chuỗi]}.',
].join("\n");

export function remitFacts(a: RemitAdvice): string {
  return [`Kết luận của bộ tính: ${a.headline}`, ...a.reasons.map((r) => `- ${r.text}`)].join("\n");
}

export function remitRules(a: RemitAdvice): PaydayExplanation {
  return {
    summary: a.headline,
    tips: a.reasons
      .filter((r) => r.tone !== "good")
      .concat(a.reasons.filter((r) => r.tone === "good"))
      .slice(0, 4)
      .map((r) => r.text),
    source: "rules",
  };
}

export async function explainRemitAdvice(a: RemitAdvice): Promise<PaydayExplanation> {
  const rules = remitRules(a);
  const provider = resolveAiProvider(getServerEnv());
  if (!provider) return rules;
  const facts = remitFacts(a);
  try {
    const chat = createProviderChat(provider, { timeoutMs: 30_000 });
    const res = await chat({
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Dữ liệu:\n${facts}\n\nTrả JSON như hướng dẫn.` },
      ],
      maxCompletionTokens: 800,
      reasoningEffort: "low",
      responseFormat: "json_object",
      temperature: 0.3,
    });
    return (res.content && parsePaydayExplanation(res.content, facts, rules)) || rules;
  } catch (error) {
    console.error("[remit] AI failed", error instanceof Error ? error.message : error);
    return rules;
  }
}

/** D53: AI đánh giá một lần gửi cụ thể (nguồn tiền, lãi mất, quỹ khẩn cấp, tỷ giá, phí). */
export async function explainRemitSend(
  summary: SendSummary,
  advice: RemitAdvice | null,
  fmt: (n: number) => string,
): Promise<PaydayExplanation> {
  const vnd = (n: number) => `${new Intl.NumberFormat("vi-VN").format(n)} ₫`;
  const head = `${summary.verdictLabel}: gửi ${fmt(summary.totalJpy)}, nhà nhận ≈ ${vnd(summary.receiveVnd)} sau phí ${fmt(summary.feeJpy)}.`;
  const rules: PaydayExplanation = {
    summary: head,
    tips: summary.reasons.map((r) => r.text).slice(0, 5),
    source: "rules",
  };
  const provider = resolveAiProvider(getServerEnv());
  if (!provider) return rules;
  const facts = [
    `Đánh giá theo luật: ${head}`,
    `Nguồn: Tiết kiệm tự do ${fmt(summary.fromFree)}, rút sổ ${fmt(summary.fromBooks)}, rút quỹ ${fmt(summary.fromGoals)}, ngân sách gửi về nhà đã dành ${fmt(summary.fromBudget)}.`,
    `Lãi mất do rút sổ sớm ${fmt(summary.interestLost)}; lấn quỹ khẩn cấp ${fmt(summary.intoReserve)} (quỹ ${fmt(summary.reserve)}).`,
    ...summary.reasons.map((r) => `- ${r.text}`),
    ...(advice ? [remitFacts(advice)] : []),
  ].join("\n");
  try {
    const chat = createProviderChat(provider, { timeoutMs: 30_000 });
    const res = await chat({
      messages: [
        {
          role: "system",
          content: [
            "Bạn là cố vấn tài chính cho người Việt làm việc ở Nhật. Người dùng sắp gửi tiền về nhà và",
            "muốn biết có THẬT SỰ nên gửi lần này không. Dựa vào dữ liệu, đưa nhận định thẳng thắn:",
            "nên gửi / nên chờ / nên đổi nguồn tiền (ví dụ không rút sổ trước hạn, không đụng quỹ khẩn",
            "cấp), và nếu gửi thì gửi bao nhiêu. Người dùng tự quyết định cuối cùng.",
            "KHÔNG tự tính hay bịa số: mọi con số phải chép đúng từ dữ liệu. Không dự đoán tỷ giá.",
            'Trả về DUY NHẤT JSON: {"summary": string (1–2 câu nhận định), "tips": [3–5 chuỗi]}.',
          ].join("\n"),
        },
        { role: "user", content: `Dữ liệu:\n${facts}\n\nTrả JSON như hướng dẫn.` },
      ],
      maxCompletionTokens: 800,
      reasoningEffort: "low",
      responseFormat: "json_object",
      temperature: 0.3,
    });
    return (res.content && parsePaydayExplanation(res.content, facts, rules)) || rules;
  } catch (error) {
    console.error("[remit] send AI failed", error instanceof Error ? error.message : error);
    return rules;
  }
}
