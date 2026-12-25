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

/** D57: chiến thuật gửi tiền của chủ (đưa vào lời dặn AI). */
export const STRATEGY_TEXT = [
  "- Mỗi tháng, bấm Nhận lương xong (thường ngày 15) thì trong 4 ngày gửi cả số mỗi tháng (mặc định",
  "  15 man) trong MỘT lệnh DCOM; chưa bấm Nhận lương thì chưa gửi;",
  "  không chia nhỏ, không gom tháng, không chờ tỷ giá (yên lên hay xuống vẫn gửi đúng lịch).",
  "- Trước khi bấm chỉ so tỷ giá DCOM với giá giữa thị trường: khoảng cách trong ngưỡng thì gửi",
  "  luôn; rộng hơn hẳn thì chờ 1–2 ngày, tới ngày cuối khung vẫn gửi.",
  "- Tiền thưởng: gửi ngay một lệnh riêng; nếu tháng này chưa gửi thì gộp vào lệnh tháng cho đỡ phí.",
  "  Phí DCOM theo bậc (≤ 25 man ¥1.000, ≤ 100 man ¥1.750).",
  "- Tiền về Việt Nam là gửi tiết kiệm tái tục cả gốc lẫn lãi; cần tiền thì dùng quỹ yên trước.",
].join("\n");

const STRATEGY_SYSTEM = [
  "Bạn là cố vấn tài chính cho người Việt làm việc ở Nhật. Người dùng đã có chiến thuật gửi tiền:",
  STRATEGY_TEXT,
  "Dựa vào dữ liệu tháng này, nói ngắn gọn họ nên làm gì bây giờ theo đúng chiến thuật (gửi ngay,",
  "chờ tới khung ngày, kiểm khoảng cách tỷ giá rồi gửi, hay đã gửi xong) và lưu ý về sức gửi, quỹ",
  "khẩn cấp. Không khuyên chờ tỷ giá, không dự đoán tỷ giá, không khuyên chia nhỏ hay gom tháng.",
  "KHÔNG tự tính hay bịa số: mọi con số phải chép đúng từ dữ liệu.",
  'Trả về DUY NHẤT JSON: {"summary": string (1–2 câu), "tips": [3–5 chuỗi]}.',
].join("\n");

/** D57: "Nhờ AI xem lại" trên trang Gửi về nhà, theo chiến thuật của chủ. */
export async function explainRemitStrategy(
  facts: string,
  rules: PaydayExplanation,
): Promise<PaydayExplanation> {
  const provider = resolveAiProvider(getServerEnv());
  if (!provider) return rules;
  try {
    const chat = createProviderChat(provider, { timeoutMs: 30_000 });
    const res = await chat({
      messages: [
        { role: "system", content: STRATEGY_SYSTEM },
        { role: "user", content: `Dữ liệu:\n${facts}\n\nTrả JSON như hướng dẫn.` },
      ],
      maxCompletionTokens: 800,
      reasoningEffort: "low",
      responseFormat: "json_object",
      temperature: 0.3,
    });
    return (res.content && parsePaydayExplanation(res.content, facts, rules)) || rules;
  } catch (error) {
    console.error("[remit] strategy AI failed", error instanceof Error ? error.message : error);
    return rules;
  }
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
            "muốn biết có THẬT SỰ nên gửi lần này không. Đánh giá THEO CHIẾN THUẬT CỦA HỌ:",
            STRATEGY_TEXT,
            "Đưa nhận định thẳng thắn: gửi ngay / chờ 1–2 ngày vì khoảng cách tỷ giá rộng / đổi nguồn",
            "tiền (không rút sổ trước hạn, không đụng quỹ khẩn cấp). Không khuyên chờ tỷ giá lên, không",
            "khuyên chia nhỏ hay gom tháng. Người dùng tự quyết định cuối cùng.",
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
