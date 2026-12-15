import "server-only";

/**
 * Kiểu và tiện ích chung cho lời gọi model chat (API tương thích OpenAI). D24e: DeepInfra
 * (`deepinfra.ts`) là nhà cung cấp chính khi có key, Cloudflare Workers AI (`cloudflare.ts`) dự phòng.
 */
export const DEFAULT_MAX_COMPLETION_TOKENS = 900;
/**
 * Mức suy nghĩ chung của app; `cloudflare.ts` đổi sang tham số Workers AI ("none" →
 * `enable_thinking: false`, "high" → `xhigh`, "default" → `low`).
 */
export const REASONING_EFFORTS = ["none", "low", "medium", "high", "default"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = "low";

export type ChatContentPart =
  { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };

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
  /** Ước tính token đầu vào (`token-budget.ts`), để ghi log/so với usage thật. */
  estimatedInputTokens?: number;
  /** Ghi đè `max_completion_tokens` cho request này. */
  maxCompletionTokens?: number;
  /** Ghi đè mức suy nghĩ cho request này (đọc hóa đơn luôn "none"). */
  reasoningEffort?: ReasoningEffort;
  /** Ép model trả một object JSON (`response_format: json_object`). */
  responseFormat?: "json_object";
  /** Ghi đè `temperature` (mặc định 0,6). */
  temperature?: number;
}

export interface ChatCompletionResult {
  content: string | null;
  toolCalls: ChatToolCall[];
  finishReason: string | null;
}

/** Hàm gọi model; tách ra để test bơm bản giả. */
export type ChatCompletionFn = (request: ChatCompletionRequest) => Promise<ChatCompletionResult>;

export type AiProviderName = "cloudflare" | "deepinfra";

/** Lỗi từ nhà cung cấp AI (DeepInfra D24e, Cloudflare Workers AI D24b). */
export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    /** Nhà cung cấp bảo chờ bao lâu (giây) khi bị giới hạn mà không chờ được nữa. */
    readonly retryAfterSeconds: number | null = null,
    readonly details: {
      provider?: AiProviderName;
      /** Mã lỗi nội bộ của nhà cung cấp (Cloudflare: 3036 hết neurons trong ngày, 3040 hết chỗ). */
      code?: number | null;
      /** Hết hạn mức miễn phí trong ngày (Cloudflare 3036): không chờ, báo người dùng. */
      dailyQuota?: boolean;
      /** D24d: đã thử trả bằng credit nạp trước (AI Gateway) mà vẫn không được. */
      creditsTried?: boolean;
    } = {},
  ) {
    super(message);
    this.name = "AiProviderError";
  }
  get provider(): AiProviderName {
    return this.details.provider ?? "cloudflare";
  }
  get dailyQuota(): boolean {
    return this.details.dailyQuota === true;
  }
  get creditsTried(): boolean {
    return this.details.creditsTried === true;
  }
}
export function parseToolCalls(raw: unknown): ChatToolCall[] {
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
