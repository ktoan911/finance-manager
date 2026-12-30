import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@/server/ai/chat";
import { groundingReminder, moneyAmounts, unsupportedAmounts } from "@/server/ai/grounding";
import { estimateRequestTokens, fitToBudget } from "@/server/ai/token-budget";

describe("D63: số tiền trong câu trả lời phải có nguồn", () => {
  it("chỉ lấy số tiền, bỏ ngày tháng, phần trăm và ¥0", () => {
    expect(
      moneyAmounts("Kỳ 16/12–15/1: **¥250.000** (25/12), khác ¥0, 1.200.000 ₫, 3,000円, tăng 12%."),
    ).toEqual([250_000, 1_200_000, 3_000]);
    expect(moneyAmounts("Còn 3 khoản, hạn 2026-12-31.")).toEqual([]);
  });

  it("nhận số trong JSON công cụ, chữ có ngăn nghìn, tổng và hiệu hai số", () => {
    const sources = ['{"income":250000,"spending":80000}', "Quỹ ¥15.000"];
    expect(unsupportedAmounts("¥250.000, ¥15.000, ¥330.000, còn ¥170.000", sources)).toEqual([]);
    expect(unsupportedAmounts("Thu ¥500.000", sources)).toEqual([500_000]);
    expect(unsupportedAmounts("Thu ¥250.000", [])).toEqual([250_000]);
  });

  it("cắt cho vừa ngân sách: bỏ tin cũ, giữ câu hỏi thật và kết quả công cụ trước lời nhắc", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "S" },
      { role: "user", content: "cũ ".repeat(400) },
      { role: "assistant", content: "cũ ".repeat(400) },
      { role: "user", content: "Tổng thu?" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "c1", type: "function", function: { name: "x", arguments: "{}" } }],
      },
      { role: "tool", tool_call_id: "c1", content: '{"income":1}' },
      { role: "assistant", content: "¥2" },
      { role: "user", content: groundingReminder([2]) },
    ];
    const kept = [messages[0]!, ...messages.slice(3)];
    const fitted = fitToBudget(messages, undefined, estimateRequestTokens(kept));
    expect(fitted.messages).toEqual(kept);
  });
});
