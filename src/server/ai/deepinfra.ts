import "server-only";
import {
  AiProviderError,
  DEFAULT_MAX_COMPLETION_TOKENS,
  DEFAULT_REASONING_EFFORT,
  parseToolCalls,
  stripThinking,
  type ChatCompletionFn,
  type ReasoningEffort,
} from "./chat";

/**
 * D24e: client DeepInfra qua endpoint tương thích OpenAI
 * `POST https://api.deepinfra.com/v1/openai/chat/completions` (docs.deepinfra.com/chat/overview),
 * gọi bằng `fetch`, `Authorization: Bearer <DEEPINFRA_API_KEY>`.
 *
 * Model mặc định `Qwen/Qwen4-35B-A3B` (MoE 35B/3B, nhận ảnh, gọi hàm, JSON; $0,06/M vào, $0,36/M
 * ra). Trả theo token, không có lượt miễn phí theo ngày. Suy nghĩ chỉnh bằng `reasoning_effort`
 * (`none | low | medium | high`, docs.deepinfra.com/chat/reasoning).
 */
export const DEEPINFRA_CHAT_URL = "https://api.deepinfra.com/v1/openai/chat/completions";
export const DEFAULT_DEEPINFRA_MODEL = "Qwen/Qwen4-35B-A3B";

/** Mức suy nghĩ chung của app → `reasoning_effort` của DeepInfra ("default" cũng giữ ở `low`). */
export function deepInfraReasoning(effort: ReasoningEffort): "none" | "low" | "medium" | "high" {
  return effort === "default" ? "low" : effort;
}

export interface DeepInfraUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  /** Chi phí DeepInfra ước tính cho request (USD, `usage.estimated_cost`). */
  estimatedCost: number | null;
}

function numberOrNull(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

/** Lỗi DeepInfra: kiểu OpenAI (`{ error: { message, code } }`) hoặc `{ detail: … }`. */
async function readErrorMessage(res: Response): Promise<string> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return "";
  }
  const b = (body ?? {}) as { error?: unknown; detail?: unknown };
  const err =
    typeof b.error === "object" && b.error !== null ? (b.error as Record<string, unknown>) : null;
  const detail =
    typeof b.detail === "object" && b.detail !== null
      ? (b.detail as Record<string, unknown>)
      : null;
  const message =
    (typeof err?.message === "string" && err.message) ||
    (typeof b.error === "string" && b.error) ||
    (typeof b.detail === "string" && b.detail) ||
    (typeof detail?.error === "string" && detail.error) ||
    "";
  return message.slice(0, 300);
}

function retryAfterSeconds(res: Response): number | null {
  const v = Number(res.headers.get("retry-after"));
  return Number.isFinite(v) && v > 0 ? Math.ceil(v) : null;
}

export interface DeepInfraChatOptions {
  apiKey: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxCompletionTokens?: number;
  reasoningEffort?: ReasoningEffort;
  /** Tổng thời gian được phép chờ khi bị giới hạn tốc độ (429). */
  maxWaitMs?: number;
  deadline?: number;
  onWait?: (ms: number, reason: "capacity") => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Báo usage của mỗi request thành công (mặc định ghi log server). */
  onUsage?: (usage: DeepInfraUsage) => void;
}

const RATE_RETRY_MS = [2_000, 5_000];
const MIN_REQUEST_MS = 8_000;

export function createDeepInfraChat(options: DeepInfraChatOptions): ChatCompletionFn {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxCompletion = options.maxCompletionTokens ?? DEFAULT_MAX_COMPLETION_TOKENS;
  const maxWaitMs = options.maxWaitMs ?? 15_000;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  let waited = 0;
  const canWait = (ms: number) =>
    waited + ms <= maxWaitMs &&
    (options.deadline === undefined || now() + ms + MIN_REQUEST_MS <= options.deadline);

  return async (request) => {
    const effort = request.reasoningEffort ?? options.reasoningEffort ?? DEFAULT_REASONING_EFFORT;
    const body = JSON.stringify({
      model: options.model,
      messages: request.messages,
      ...(request.tools && request.tools.length > 0
        ? { tools: request.tools, tool_choice: "auto" }
        : {}),
      reasoning_effort: deepInfraReasoning(effort),
      temperature: request.temperature ?? 0.6,
      max_tokens: request.maxCompletionTokens ?? maxCompletion,
      ...(request.responseFormat ? { response_format: { type: request.responseFormat } } : {}),
    });

    for (let attempt = 0; ; attempt++) {
      const remainingTime =
        options.deadline === undefined ? timeoutMs : Math.max(1_000, options.deadline - now());
      let res: Response;
      try {
        res = await doFetch(DEEPINFRA_CHAT_URL, {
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
        throw new AiProviderError(
          timedOut ? "DeepInfra phản hồi quá lâu" : "Không gọi được DeepInfra",
          null,
          null,
          { provider: "deepinfra" },
        );
      }
      if (!res.ok) {
        const message = await readErrorMessage(res);
        const detail = `DeepInfra trả lỗi ${res.status}${message ? `: ${message}` : ""}`;
        if (res.status === 429 && attempt < RATE_RETRY_MS.length) {
          const ms = Math.max(RATE_RETRY_MS[attempt]!, (retryAfterSeconds(res) ?? 0) * 1000);
          if (canWait(ms)) {
            options.onWait?.(ms, "capacity");
            waited += ms;
            await sleep(ms);
            continue;
          }
        }
        throw new AiProviderError(
          detail,
          res.status,
          res.status === 429 ? (retryAfterSeconds(res) ?? 30) : null,
          { provider: "deepinfra" },
        );
      }
      type Raw = {
        choices?: {
          message?: { content?: unknown; tool_calls?: unknown };
          finish_reason?: unknown;
        }[];
        usage?: {
          prompt_tokens?: unknown;
          completion_tokens?: unknown;
          estimated_cost?: unknown;
          prompt_tokens_details?: { cached_tokens?: unknown };
        };
      };
      const raw = (await res.json()) as Raw;
      const choice = raw.choices?.[0];
      const report: DeepInfraUsage = {
        promptTokens: numberOrNull(raw.usage?.prompt_tokens),
        completionTokens: numberOrNull(raw.usage?.completion_tokens),
        cachedTokens: numberOrNull(raw.usage?.prompt_tokens_details?.cached_tokens),
        estimatedCost: numberOrNull(raw.usage?.estimated_cost),
      };
      (options.onUsage ?? ((u) => console.info("[ai] deepinfra usage", JSON.stringify(u))))(report);
      const content = typeof choice?.message?.content === "string" ? choice.message.content : null;
      return {
        content: content === null ? null : stripThinking(content),
        toolCalls: parseToolCalls(choice?.message?.tool_calls),
        finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
      };
    }
  };
}
