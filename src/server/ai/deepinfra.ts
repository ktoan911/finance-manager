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
 * Model mặc định `deepseek-ai/DeepSeek-V4.1-Flash-1214` (D65; nhận ảnh, gọi hàm, JSON; $0,098/M
 * vào, $0,294/M ra). Trả theo token, không có lượt miễn phí theo ngày. Suy nghĩ chỉnh bằng `reasoning_effort`
 * (`none | low | medium | high`, docs.deepinfra.com/chat/reasoning).
 */
export const DEEPINFRA_CHAT_URL = "https://api.deepinfra.com/v1/openai/chat/completions";
export const DEFAULT_DEEPINFRA_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1214";

type DeepInfraEffort = "none" | "low" | "medium" | "high";

/** Mức suy nghĩ chung của app → `reasoning_effort` của DeepInfra ("default" cũng giữ ở `low`). */
export function deepInfraReasoning(effort: ReasoningEffort): DeepInfraEffort {
  return effort === "default" ? "low" : effort;
}

const EFFORT_RANK: Record<DeepInfraEffort, number> = { none: 0, low: 1, medium: 2, high: 3 };

/**
 * D24f: mức suy nghĩ thật = cao hơn giữa mức request xin và mức sàn của DeepInfra
 * (`DEEPINFRA_REASONING_EFFORT`, mặc định medium). Nhờ vậy cả đọc hóa đơn, gợi ý danh mục và diễn
 * giải tháng (vốn xin "none" để tiết kiệm neurons Cloudflare) cũng được suy luận khi chạy DeepInfra.
 */
export function effectiveDeepInfraEffort(
  requested: ReasoningEffort,
  floor: ReasoningEffort | undefined,
): DeepInfraEffort {
  const a = deepInfraReasoning(requested);
  if (floor === undefined) return a;
  const b = deepInfraReasoning(floor);
  return EFFORT_RANK[b] > EFFORT_RANK[a] ? b : a;
}

/**
 * Token suy nghĩ tính vào `max_tokens`; cộng thêm phần này để câu trả lời không bị cắt mất khi model
 * nghĩ lâu (`maxCompletionTokens` của app vẫn là độ dài câu trả lời).
 */
export const REASONING_TOKEN_BUDGET: Record<DeepInfraEffort, number> = {
  none: 0,
  low: 1_024,
  medium: 4_096,
  high: 8_192,
};

export interface DeepInfraUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  /** Token suy nghĩ (`usage.completion_tokens_details.reasoning_tokens`). */
  reasoningTokens: number | null;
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
  /** D24f: mức suy nghĩ tối thiểu cho mọi request (bỏ trống = theo request). */
  reasoningFloor?: ReasoningEffort;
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
    const effort = effectiveDeepInfraEffort(
      request.reasoningEffort ?? options.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
      options.reasoningFloor,
    );
    const body = JSON.stringify({
      model: options.model,
      messages: request.messages,
      ...(request.tools && request.tools.length > 0
        ? { tools: request.tools, tool_choice: "auto" }
        : {}),
      reasoning_effort: effort,
      temperature: request.temperature ?? 0.6,
      max_tokens: (request.maxCompletionTokens ?? maxCompletion) + REASONING_TOKEN_BUDGET[effort],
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
          completion_tokens_details?: { reasoning_tokens?: unknown };
        };
      };
      const raw = (await res.json()) as Raw;
      const choice = raw.choices?.[0];
      const report: DeepInfraUsage = {
        promptTokens: numberOrNull(raw.usage?.prompt_tokens),
        completionTokens: numberOrNull(raw.usage?.completion_tokens),
        cachedTokens: numberOrNull(raw.usage?.prompt_tokens_details?.cached_tokens),
        reasoningTokens: numberOrNull(raw.usage?.completion_tokens_details?.reasoning_tokens),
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
