import "server-only";

/**
 * Client tối giản cho Groq Chat Completions (API tương thích OpenAI), gọi bằng `fetch`.
 * Không thêm thư viện: chỉ cần chat + gọi công cụ + ảnh.
 */
export const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ChatContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ChatToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ChatToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ChatCompletionRequest {
  messages: ChatMessage[];
  tools?: ChatToolDefinition[];
}

export interface ChatCompletionResult {
  content: string | null;
  toolCalls: ChatToolCall[];
  finishReason: string | null;
}

/** Hàm gọi model; tách ra để test bơm bản giả. */
export type ChatCompletionFn = (request: ChatCompletionRequest) => Promise<ChatCompletionResult>;

export class GroqError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
    this.name = "GroqError";
  }
}

interface RawChoice {
  message?: { content?: unknown; tool_calls?: unknown };
  finish_reason?: unknown;
}

function parseToolCalls(raw: unknown): ChatToolCall[] {
  if (!Array.isArray(raw)) return [];
  const calls: ChatToolCall[] = [];
  for (const item of raw) {
    const c = item as { id?: unknown; function?: { name?: unknown; arguments?: unknown } };
    if (typeof c?.id !== "string" || typeof c.function?.name !== "string") continue;
    const args = typeof c.function.arguments === "string" ? c.function.arguments : "{}";
    calls.push({
      id: c.id,
      type: "function",
      function: { name: c.function.name, arguments: args },
    });
  }
  return calls;
}

/** Bỏ phần suy nghĩ `<think>…</think>` nếu model trả kèm trong nội dung. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

export function createGroqChat(options: {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): ChatCompletionFn {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;
  return async (request) => {
    let res: Response;
    try {
      res = await doFetch(GROQ_CHAT_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: options.model,
          messages: request.messages,
          ...(request.tools && request.tools.length > 0
            ? { tools: request.tools, tool_choice: "auto", parallel_tool_calls: true }
            : {}),
          // Suy nghĩ ít cho nhanh và ẩn phần suy nghĩ; chỉ lấy câu trả lời cuối.
          reasoning_effort: "low",
          reasoning_format: "hidden",
          temperature: 0.6,
          max_completion_tokens: 4_096,
        }),
        signal: AbortSignal.timeout(timeoutMs),
        cache: "no-store",
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      throw new GroqError(timedOut ? "Groq phản hồi quá lâu" : "Không gọi được Groq", null);
    }
    if (!res.ok) {
      let detail = "";
      try {
        const body = (await res.json()) as { error?: { message?: unknown } };
        if (typeof body.error?.message === "string") detail = body.error.message.slice(0, 300);
      } catch {
        // bỏ qua: body không phải JSON
      }
      throw new GroqError(`Groq trả lỗi ${res.status}${detail ? `: ${detail}` : ""}`, res.status);
    }
    const data = (await res.json()) as { choices?: RawChoice[] };
    const choice = data.choices?.[0];
    const content = typeof choice?.message?.content === "string" ? choice.message.content : null;
    return {
      content: content === null ? null : stripThinking(content),
      toolCalls: parseToolCalls(choice?.message?.tool_calls),
      finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
    };
  };
}
