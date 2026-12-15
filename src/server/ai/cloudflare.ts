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
 * D24b: client Cloudflare Workers AI qua endpoint tương thích OpenAI
 * `POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions`
 * (developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/), gọi bằng `fetch`.
 *
 * Theo tài liệu model `@cf/qwen/qwen3.8-27b`:
 * - `tools`, `tool_choice`, `parallel_tool_calls`, `max_completion_tokens`, `response_format`
 *   (`json_object`), `temperature` như OpenAI; ảnh là phần `image_url` trong tin nhắn người dùng.
 * - Suy nghĩ: `reasoning_effort` chỉ nhận `low | medium | xhigh` (mặc định `xhigh`); tắt hẳn bằng
 *   `chat_template_kwargs: { enable_thinking: false }`.
 * - Prefix caching bật sẵn; header `x-session-affinity` đưa các request cùng phiên về cùng máy để
 *   dùng lại phần đầu prompt (lời dặn + công cụ), token đã cache tính rẻ hơn.
 * - Không có giới hạn token theo phút (Text Generation: 300 request/phút), nên không chờ
 *   trước khi gửi. Gói Free: 10.000 neurons/ngày, reset 00:00 UTC; hết → HTTP 429 mã 3036 (không
 *   chờ, báo người dùng). Hết chỗ tạm thời → HTTP 429 mã 3040 (chờ ngắn rồi thử lại).
 */
export const CLOUDFLARE_API_BASE = "https://api.cloudflare.com/client/v4/accounts";
export const DEFAULT_CLOUDFLARE_MODEL = "@cf/qwen/qwen3.8-27b";
/** Mã lỗi Workers AI (developers.cloudflare.com/workers-ai/platform/errors/). */
export const CF_ERROR_DAILY_QUOTA = 3036;
export const CF_ERROR_CAPACITY = 3040;
/** Một id cố định cho cả app (một người dùng): mọi request cùng phần đầu prompt về cùng máy. */
export const CLOUDFLARE_SESSION_AFFINITY = "so-tien-assistant";

/**
 * Giá model qwen3.8-27b (trang pricing, neurons cho 1 triệu token). Giá token đã cache chỉ ghi
 * theo USD ($0,05/M ≈ 4.545 neurons/M với $0,011/1.000 neurons): dùng để ước tính, không phải số
 * Cloudflare trả về.
 */
export const QWEN38_NEURONS_PER_M = { input: 40_909, cachedInput: 4_545, output: 290_909 };

/**
 * D24d: header chọn AI Gateway. Gateway đặt "Workers AI billing = Unified billing" thì request đi qua
 * nó trừ vào credit nạp trước (developers.cloudflare.com/ai-gateway/features/unified-billing/).
 */
export const CF_GATEWAY_HEADER = "cf-aig-gateway-id";

/** 00:00 UTC kế tiếp: lúc Cloudflare cấp lại 10.000 neurons miễn phí. */
export function nextUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/**
 * D24d: nhớ (trong instance server) là hôm nay đã hết lượt free, để các câu sau đi thẳng vào credit
 * thay vì tốn một request bị từ chối. Mất khi instance khởi động lại: lúc đó chỉ tốn thêm một lần thử.
 */
let freeExhaustedUntil = 0;
export function resetFreeQuotaMemoForTests(): void {
  freeExhaustedUntil = 0;
}

export function cloudflareChatUrl(accountId: string): string {
  return `${CLOUDFLARE_API_BASE}/${encodeURIComponent(accountId)}/ai/v1/chat/completions`;
}

/** Neurons ước tính của một request theo `usage` trả về (để in ở kiểm thử sống). */
export function estimateNeurons(usage: {
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
}): number {
  const cached = Math.min(usage.cachedTokens ?? 0, usage.promptTokens);
  const fresh = usage.promptTokens - cached;
  return Math.ceil(
    (fresh * QWEN38_NEURONS_PER_M.input +
      cached * QWEN38_NEURONS_PER_M.cachedInput +
      usage.completionTokens * QWEN38_NEURONS_PER_M.output) /
      1_000_000,
  );
}

/**
 * Đổi mức suy nghĩ chung của app sang tham số Workers AI. Đã kiểm bằng request thật: model mặc định
 * `xhigh` (một câu ngắn tốn ~115 token ra), `"none"` bị 400 mã 8007; `enable_thinking: false` cho 0
 * token suy nghĩ. Vì vậy KHÔNG BAO GIỜ để mặc định: "default" cũng gửi `low`.
 */
export function cloudflareReasoning(effort: ReasoningEffort): Record<string, unknown> {
  switch (effort) {
    case "none":
      return { chat_template_kwargs: { enable_thinking: false } };
    case "medium":
      return { reasoning_effort: "medium" };
    case "high":
      return { reasoning_effort: "xhigh" };
    case "low":
    case "default":
      return { reasoning_effort: "low" };
  }
}

export interface CloudflareUsage {
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  /** Neurons Cloudflare tính cho request (`usage.neurons` hoặc header `cf-ai-neurons`). */
  neurons: number | null;
  /** D24d: request này dùng lượt miễn phí hay trừ credit nạp trước qua AI Gateway. */
  billing?: "free" | "credits";
}

function numberOrNull(v: unknown): number | null {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

interface CloudflareErrorInfo {
  code: number | null;
  message: string;
}

/**
 * Lỗi Workers AI có thể ở dạng API v4 (`{ errors: [{ code, message }] }`) hoặc kiểu OpenAI
 * (`{ error: { code, message } }` / `{ error: "…" }`); tài liệu không nói rõ endpoint /v1 dùng dạng
 * nào nên đọc cả hai.
 */
async function readError(res: Response): Promise<CloudflareErrorInfo> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return { code: null, message: "" };
  }
  const b = (body ?? {}) as {
    errors?: { code?: unknown; message?: unknown }[];
    error?: unknown;
  };
  const first = Array.isArray(b.errors) ? b.errors[0] : undefined;
  const err =
    typeof b.error === "object" && b.error !== null ? (b.error as Record<string, unknown>) : null;
  const rawCode = first?.code ?? err?.code;
  const code = typeof rawCode === "number" ? rawCode : Number(rawCode) || null;
  const message =
    (typeof first?.message === "string" && first.message) ||
    (typeof err?.message === "string" && err.message) ||
    (typeof b.error === "string" && b.error) ||
    "";
  return { code, message: message.slice(0, 300) };
}

function isDailyQuota(info: CloudflareErrorInfo): boolean {
  return info.code === CF_ERROR_DAILY_QUOTA || /daily free allocation|neurons/i.test(info.message);
}

export interface CloudflareChatOptions {
  accountId: string;
  apiToken: string;
  model: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxCompletionTokens?: number;
  reasoningEffort?: ReasoningEffort;
  /** Tổng thời gian được phép chờ khi Workers AI tạm hết chỗ (3040). */
  maxWaitMs?: number;
  deadline?: number;
  onWait?: (ms: number, reason: "capacity") => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Giá trị header `x-session-affinity` (mặc định một id cố định cho app). */
  sessionAffinity?: string;
  /** Báo usage/neurons của mỗi request thành công (mặc định ghi log server). */
  onUsage?: (usage: CloudflareUsage) => void;
  /**
   * D24d: id AI Gateway trả bằng credit (Unified billing). Có thì: dùng lượt free trước; Cloudflare
   * báo hết lượt free trong ngày (3036) mới gửi lại cùng request qua gateway này để trừ credit.
   */
  creditsGatewayId?: string;
}

const CAPACITY_RETRY_MS = [2_000, 5_000];
const MIN_REQUEST_MS = 8_000;

export function createCloudflareChat(options: CloudflareChatOptions): ChatCompletionFn {
  const doFetch = options.fetchImpl ?? fetch;
  // Đo thật: 9–15 giây mỗi request.
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxCompletion = options.maxCompletionTokens ?? DEFAULT_MAX_COMPLETION_TOKENS;
  const maxWaitMs = options.maxWaitMs ?? 15_000;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const url = cloudflareChatUrl(options.accountId);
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
        ? { tools: request.tools, tool_choice: "auto", parallel_tool_calls: true }
        : {}),
      ...cloudflareReasoning(effort),
      temperature: request.temperature ?? 0.6,
      max_completion_tokens: request.maxCompletionTokens ?? maxCompletion,
      ...(request.responseFormat ? { response_format: { type: request.responseFormat } } : {}),
    });

    const gatewayId = options.creditsGatewayId;
    let useCredits = gatewayId !== undefined && now() < freeExhaustedUntil;
    for (let attempt = 0; ; attempt++) {
      const remainingTime =
        options.deadline === undefined ? timeoutMs : Math.max(1_000, options.deadline - now());
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "POST",
          headers: {
            authorization: `Bearer ${options.apiToken}`,
            "content-type": "application/json",
            "x-session-affinity": options.sessionAffinity ?? CLOUDFLARE_SESSION_AFFINITY,
            // Unified billing cần gateway có xác thực: gửi cùng token (quyền AI Gateway Run).
            ...(useCredits && gatewayId
              ? {
                  [CF_GATEWAY_HEADER]: gatewayId,
                  "cf-aig-authorization": `Bearer ${options.apiToken}`,
                }
              : {}),
          },
          body,
          signal: AbortSignal.timeout(Math.min(timeoutMs, remainingTime)),
          cache: "no-store",
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        throw new AiProviderError(
          timedOut ? "Workers AI phản hồi quá lâu" : "Không gọi được Workers AI",
          null,
          null,
          { provider: "cloudflare" },
        );
      }
      if (!res.ok) {
        const info = await readError(res);
        const detail = `Workers AI trả lỗi ${res.status}${info.code ? ` (${info.code})` : ""}${info.message ? `: ${info.message}` : ""}`;
        if (res.status === 429 && isDailyQuota(info)) {
          if (gatewayId && !useCredits) {
            // Hết lượt free hôm nay: gửi lại đúng request này, trừ vào credit nạp trước.
            freeExhaustedUntil = nextUtcMidnight(now());
            useCredits = true;
            attempt--;
            continue;
          }
          throw new AiProviderError(detail, 429, null, {
            provider: "cloudflare",
            code: info.code ?? CF_ERROR_DAILY_QUOTA,
            dailyQuota: true,
            creditsTried: useCredits,
          });
        }
        if (useCredits && (res.status === 402 || /credit|balance|billing/i.test(info.message))) {
          throw new AiProviderError(detail, res.status, null, {
            provider: "cloudflare",
            code: info.code,
            dailyQuota: true,
            creditsTried: true,
          });
        }
        if (res.status === 429 && attempt < CAPACITY_RETRY_MS.length) {
          const ms = CAPACITY_RETRY_MS[attempt]!;
          if (canWait(ms)) {
            options.onWait?.(ms, "capacity");
            waited += ms;
            await sleep(ms);
            continue;
          }
        }
        throw new AiProviderError(detail, res.status, res.status === 429 ? 30 : null, {
          provider: "cloudflare",
          code: info.code,
        });
      }
      type RawChoices = {
        choices?: {
          message?: { content?: unknown; tool_calls?: unknown };
          finish_reason?: unknown;
        }[];
        usage?: {
          prompt_tokens?: unknown;
          completion_tokens?: unknown;
          neurons?: unknown;
          prompt_tokens_details?: { cached_tokens?: unknown };
        };
      };
      // Endpoint /v1 trả dạng OpenAI; phòng khi bị bọc kiểu API v4 (`{ result: … }`).
      const raw = (await res.json()) as RawChoices & { result?: RawChoices };
      const choice = (raw.choices ?? raw.result?.choices)?.[0];
      const usage = raw.usage ?? raw.result?.usage;
      const report: CloudflareUsage = {
        promptTokens: numberOrNull(usage?.prompt_tokens),
        completionTokens: numberOrNull(usage?.completion_tokens),
        cachedTokens: numberOrNull(usage?.prompt_tokens_details?.cached_tokens),
        neurons: numberOrNull(usage?.neurons) ?? numberOrNull(res.headers.get("cf-ai-neurons")),
        billing: useCredits ? "credits" : "free",
      };
      (options.onUsage ?? ((u) => console.info("[ai] workers-ai usage", JSON.stringify(u))))(
        report,
      );
      const content = typeof choice?.message?.content === "string" ? choice.message.content : null;
      return {
        content: content === null ? null : stripThinking(content),
        toolCalls: parseToolCalls(choice?.message?.tool_calls),
        finishReason: typeof choice?.finish_reason === "string" ? choice.finish_reason : null,
      };
    }
  };
}
