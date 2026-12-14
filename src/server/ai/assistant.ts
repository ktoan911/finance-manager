import "server-only";
import { AppError } from "@/contracts";
import type { AssistantMessage, AssistantProposal, AssistantReply } from "@/contracts/assistant";
import type { ChatCompletionFn, ChatMessage, ChatToolDefinition } from "./groq";
import { READ_TOOLS } from "./read-tools";
import { buildSystemPrompt } from "./system-prompt";
import { ToolArgumentError, type AssistantContext, type AssistantTool } from "./tool-types";
import { WRITE_TOOLS } from "./write-tools";

export const ALL_TOOLS: AssistantTool[] = [...READ_TOOLS, ...WRITE_TOOLS];

/** Số vòng gọi công cụ tối đa mỗi lượt hỏi. */
export const MAX_TOOL_ROUNDS = 6;
/** Kết quả công cụ dài quá thì cắt (giữ ngữ cảnh model gọn). */
export const MAX_TOOL_RESULT_CHARS = 16_000;
export const MAX_PROPOSALS = 10;

export function toolDefinitions(tools: AssistantTool[]): ChatToolDefinition[] {
  return tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

export function serializeToolResult(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  return text.length <= MAX_TOOL_RESULT_CHARS
    ? text
    : `${text.slice(0, MAX_TOOL_RESULT_CHARS)}… (đã cắt bớt, hãy lọc hẹp hơn)`;
}

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw || "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export interface RunAssistantOptions {
  chat: ChatCompletionFn;
  ctx: AssistantContext;
  messages: AssistantMessage[];
  /** Ảnh (data URL) gửi kèm tin nhắn cuối. */
  image?: string | undefined;
  tools?: AssistantTool[];
  newId?: () => string;
}

/**
 * Một lượt hỏi: model gọi công cụ đọc (chạy ngay) và công cụ ghi (chỉ tạo đề xuất) qua nhiều vòng,
 * rồi trả lời. Không công cụ nào ở đây ghi dữ liệu.
 */
export async function runAssistant(options: RunAssistantOptions): Promise<AssistantReply> {
  const tools = options.tools ?? ALL_TOOLS;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const definitions = toolDefinitions(tools);
  const newId = options.newId ?? (() => crypto.randomUUID());

  const history: ChatMessage[] = options.messages.map((m, i) => {
    const isLast = i === options.messages.length - 1;
    if (m.role === "user" && isLast && options.image) {
      return {
        role: "user",
        content: [
          { type: "text", text: m.content || "Đọc hóa đơn này và ghi giúp mình." },
          { type: "image_url", image_url: { url: options.image } },
        ],
      };
    }
    return m.role === "user"
      ? { role: "user", content: m.content }
      : { role: "assistant", content: m.content };
  });
  const messages: ChatMessage[] = [
    { role: "system", content: buildSystemPrompt(options.ctx) },
    ...history,
  ];

  const proposals: AssistantProposal[] = [];
  const toolsUsed = new Set<string>();

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const lastRound = round === MAX_TOOL_ROUNDS;
    const res = await options.chat({ messages, tools: lastRound ? undefined : definitions });
    if (res.toolCalls.length === 0 || lastRound) {
      return {
        message: res.content?.trim() || "Mình chưa có câu trả lời. Bạn thử hỏi lại nhé.",
        proposals,
        toolsUsed: [...toolsUsed],
      };
    }
    messages.push({ role: "assistant", content: res.content, tool_calls: res.toolCalls });
    for (const call of res.toolCalls) {
      const tool = byName.get(call.function.name);
      let result: unknown;
      const args = parseArgs(call.function.arguments);
      if (!tool) {
        result = { error: `Không có công cụ ${call.function.name}` };
      } else if (args === null) {
        result = { error: "Đối số không phải JSON object hợp lệ" };
      } else {
        try {
          if (tool.kind === "read") {
            result = await tool.run(args, options.ctx);
            toolsUsed.add(tool.name);
          } else if (proposals.length >= MAX_PROPOSALS) {
            result = { error: `Tối đa ${MAX_PROPOSALS} đề xuất mỗi lượt` };
          } else {
            const proposal = { id: newId(), ...(await tool.propose(args, options.ctx)) };
            proposals.push(proposal);
            result = {
              status: "proposed",
              proposalId: proposal.id,
              title: proposal.title,
              note: "Chưa ghi. Người dùng sẽ bấm Xác nhận trên thẻ đề xuất.",
            };
          }
        } catch (error) {
          if (error instanceof ToolArgumentError || error instanceof AppError) {
            result = { error: error.message };
          } else {
            console.error("[assistant] tool failed", call.function.name, error);
            result = { error: "Công cụ gặp lỗi khi chạy" };
          }
        }
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: serializeToolResult(result) });
    }
  }
  /* c8 ignore next */
  return { message: "", proposals, toolsUsed: [...toolsUsed] };
}
