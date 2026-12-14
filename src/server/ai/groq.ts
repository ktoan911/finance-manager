import "server-only";

/**
 * Client tối giản cho Groq Chat Completions (API tương thích OpenAI), gọi bằng `fetch`.
 * Không thêm thư viện: chỉ cần chat + gọi công cụ + ảnh.
 *
 * D24a: chịu được giới hạn theo phút của gói miễn phí. Đọc `retry-after` và
 * `x-ratelimit-*-tokens` để (1) chờ trước khi gửi nếu request chắc chắn vượt phần token còn lại,
 * (2) gặp 429 thì chờ rồi thử lại; tổng thời gian chờ có trần (`maxWaitMs`) và không vượt `deadline`
 * (giữ dưới `maxDuration` của trang trợ lý).
 */
export const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";
export const DEFAULT_MAX_COMPLETION_TOKENS = 900;
export const DEFAULT_MAX_WAIT_MS = 60_000;
/** Mức suy nghĩ Groq nhận cho model Qwen; "none" = không sinh token suy nghĩ (D24a đợt 2). */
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
  /** Ước tính token đầu vào (`token-budget.ts`), để chờ trước khi vượt giới hạn theo phút. */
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

export type AiProviderName = "groq" | "cloudflare";

/** Lỗi từ nhà cung cấp AI (Groq hoặc Cloudflare Workers AI, D24b). */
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
    } = {},
  ) {
    super(message);
    this.name = "AiProviderError";
  }
  get provider(): AiProviderName {
    return this.details.provider ?? "groq";
  }
  get dailyQuota(): boolean {
    return this.details.dailyQuota === true;
  }
}
/** Tên cũ (D24); giữ để code và test cũ dùng được. */
export { AiProviderError as GroqError };

interface RawChoice {
  message?: { content?: unknown; tool_calls?: unknown };
  finish_reason?: unknown;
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

/** Khoảng thời gian kiểu Groq ("7.66s", "1m2.5s", "120ms", "2h3m") → ms; sai → null. */
export function parseGroqDuration(value: string | null): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = "";
  for (const m of v.matchAll(re)) {
    const n = Number(m[1]);
    total += m[2] === "h" ? n * 3_600_000 : m[2] === "m" ? n * 60_000 : m[2] === "s" ? n * 1000 : n;
    matched += m[0];
  }
  return matched === v && matched !== "" ? Math.round(total) : null;
}

interface TokenWindow {
  limit: number | null;
  remaining: number;
  /** Thời điểm (ms) bộ đếm token hồi đầy. */
  resetAt: number;
}

/** Giới hạn token theo phút đọc được lần gần nhất, theo model (dùng chung giữa các lượt hỏi). */
const tokenWindows = new Map<string, TokenWindow>();

export function resetGroqRateState() {
  tokenWindows.clear();
}

function readTokenWindow(headers: Headers, now: number): TokenWindow | null {
  const remaining = Number(headers.get("x-ratelimit-remaining-tokens"));
  const reset = parseGroqDuration(headers.get("x-ratelimit-reset-tokens"));
  if (headers.get("x-ratelimit-remaining-tokens") === null || !Number.isFinite(remaining)) {
    return null;
  }
  const limit = Number(headers.get("x-ratelimit-limit-tokens"));
  return {
    limit: Number.isFinite(limit) && limit > 0 ? limit : null,
    remaining,
    resetAt: now + (reset ?? 60_000),
  };
}

/** Chờ bao lâu để có đủ `needed` token (bộ đếm hồi đều theo phút; không quá lúc hồi đầy). */
export function waitForTokens(window: TokenWindow, needed: number, now: number): number {
  if (window.resetAt <= now || needed <= window.remaining) return 0;
  const untilFull = window.resetAt - now;
  if (!window.limit) return untilFull;
  const proportional = Math.ceil(((needed - window.remaining) / window.limit) * 60_000);
  return Math.min(untilFull, proportional + 500);
}

function retryAfterMs(res: Response): number | null {
  const header = res.headers.get("retry-after");
  if (header !== null && /^\d+(\.\d+)?$/.test(header.trim())) {
    return Math.ceil(Number(header) * 1000);
  }
  return parseGroqDuration(res.headers.get("x-ratelimit-reset-tokens"));
}

export interface GroqChatOptions {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxCompletionTokens?: number;
  reasoningEffort?: ReasoningEffort;
  /** Tổng thời gian được phép chờ do giới hạn theo phút, cho cả lượt hỏi. */
  maxWaitMs?: number;
  /** Mốc (ms) phải xong trước; không bắt đầu chờ nếu chờ xong sẽ quá mốc này. */
  deadline?: number;
  /** Báo cho người gọi mỗi lần phải chờ (ghi log). */
  onWait?: (ms: number, reason: "preflight" | "429") => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Ước thời gian một request cần sau khi chờ, để không chờ sát mốc rồi bị cắt ngang. */
const MIN_REQUEST_MS = 8_000;
const MAX_429_RETRIES = 3;

export function createGroqChat(options: GroqChatOptions): ChatCompletionFn {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;
  const maxCompletion = options.maxCompletionTokens ?? DEFAULT_MAX_COMPLETION_TOKENS;
  const maxWaitMs = options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let waited = 0;

  const canWait = (ms: number) =>
    ms > 0 &&
    waited + ms <= maxWaitMs &&
    (options.deadline === undefined || now() + ms + MIN_REQUEST_MS <= options.deadline);

  async function wait(ms: number, reason: "preflight" | "429") {
    options.onWait?.(ms, reason);
    waited += ms;
    await sleep(ms);
  }

  return async (request) => {
    const body = JSON.stringify({
      model: options.model,
      messages: request.messages,
      ...(request.tools && request.tools.length > 0
        ? { tools: request.tools, tool_choice: "auto", parallel_tool_calls: true }
        : {}),
      // Token suy nghĩ tính vào giới hạn đầu ra/phút; ẩn phần suy nghĩ, chỉ lấy câu trả lời cuối.
      reasoning_effort:
        request.reasoningEffort ?? options.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
      reasoning_format: "hidden",
      temperature: request.temperature ?? 0.6,
      max_completion_tokens: request.maxCompletionTokens ?? maxCompletion,
      ...(request.responseFormat ? { response_format: { type: request.responseFormat } } : {}),
    });

    // Chờ trước nếu chắc chắn vượt phần token còn lại trong phút này.
    const window = tokenWindows.get(options.model);
    if (window && request.estimatedInputTokens) {
      const ms = waitForTokens(window, request.estimatedInputTokens, now());
      if (canWait(ms)) await wait(ms, "preflight");
    }

    for (let attempt = 0; ; attempt++) {
      const remainingTime =
        options.deadline === undefined ? timeoutMs : Math.max(1_000, options.deadline - now());
      let res: Response;
      try {
        res = await doFetch(GROQ_CHAT_URL, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiKey}`,
            "content-type": "application/json",
          },
          body,
          signal: AbortSignal.timeout(Math.min(timeoutMs, remainingTime)),
          cache: "no-store",
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        throw new AiProviderError(timedOut ? "Groq phản hồi quá lâu" : "Không gọi được Groq", null);
      }
      const tw = readTokenWindow(res.headers, now());
      if (tw) tokenWindows.set(options.model, tw);

      if (res.status === 429) {
        const ms = retryAfterMs(res) ?? 10_000;
        if (attempt < MAX_429_RETRIES && canWait(ms)) {
          await wait(ms, "429");
          continue;
        }
        const detail = await errorDetail(res);
        throw new AiProviderError(
          `Groq trả lỗi 429${detail ? `: ${detail}` : ""}`,
          429,
          Math.ceil(ms / 1000),
        );
      }
      if (!res.ok) {
        const detail = await errorDetail(res);
        throw new AiProviderError(
          `Groq trả lỗi ${res.status}${detail ? `: ${detail}` : ""}`,
          res.status,
        );
      }
      const data = (await res.json()) as { choices?: RawChoice[] };
      const choice = data.choices?.[0];
      const content = typeof choice?.message?.content === "string" ? choice.message.content : null;
      return {
        content: content === null ? null : stripThinking(content),
        toolCalls: parseToolCalls(choice?.message?.tool_calls),
        finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
      };
    }
  };
}

async function errorDetail(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: unknown } };
    if (typeof body.error?.message === "string") return body.error.message.slice(0, 300);
  } catch {
    // bỏ qua: body không phải JSON
  }
  return "";
}
