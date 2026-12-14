import "server-only";
import {
  DEFAULT_GROQ_INPUT_TOKEN_BUDGET,
  DEFAULT_GROQ_MAX_COMPLETION_TOKENS,
  DEFAULT_GROQ_MAX_WAIT_SECONDS,
  DEFAULT_GROQ_MODEL,
  DEFAULT_CLOUDFLARE_AI_MODEL,
  DEFAULT_GROQ_REASONING_EFFORT,
} from "@/server/env-schema";
import { createCloudflareChat } from "./cloudflare";
import {
  AiProviderError,
  createGroqChat,
  REASONING_EFFORTS,
  type AiProviderName,
  type ChatCompletionFn,
  type ReasoningEffort,
} from "./groq";

/**
 * D24b: lớp nhà cung cấp AI. Trợ lý, hóa đơn và diễn giải đánh giá tháng chỉ thấy
 * `ChatCompletionFn`; chọn Groq hay Cloudflare Workers AI bằng env:
 * - `AI_PROVIDER=groq|cloudflare` nếu đặt (thiếu biến của nhà cung cấp đó → coi như chưa bật);
 * - bỏ trống: Cloudflare nếu có đủ `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_API_TOKEN`, không thì
 *   Groq nếu có `GROQ_API_KEY`, không thì chưa bật.
 */
export type AiProviderConfig =
  | { provider: "groq"; apiKey: string; model: string }
  | { provider: "cloudflare"; accountId: string; apiToken: string; model: string };

/** Phần env liên quan (mọi trường tùy chọn để test bơm env giả gọn). */
export interface AiEnv {
  AI_PROVIDER?: AiProviderName | undefined;
  GROQ_API_KEY?: string | undefined;
  GROQ_MODEL?: string | undefined;
  CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  CLOUDFLARE_AI_API_TOKEN?: string | undefined;
  CLOUDFLARE_AI_MODEL?: string | undefined;
  AI_INPUT_TOKEN_BUDGET?: number | undefined;
  AI_MAX_COMPLETION_TOKENS?: number | undefined;
  AI_MAX_WAIT_SECONDS?: number | undefined;
  AI_REASONING_EFFORT?: ReasoningEffort | undefined;
  GROQ_INPUT_TOKEN_BUDGET?: number | undefined;
  GROQ_MAX_COMPLETION_TOKENS?: number | undefined;
  GROQ_MAX_WAIT_SECONDS?: number | undefined;
  GROQ_REASONING_EFFORT?: ReasoningEffort | undefined;
}

export const AI_PROVIDER_LABEL: Record<AiProviderName, string> = {
  groq: "Groq",
  cloudflare: "Cloudflare Workers AI",
};

export function resolveAiProvider(env: AiEnv): AiProviderConfig | null {
  const groq = (): AiProviderConfig | null =>
    env.GROQ_API_KEY
      ? { provider: "groq", apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL || DEFAULT_GROQ_MODEL }
      : null;
  const cloudflare = (): AiProviderConfig | null =>
    env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_AI_API_TOKEN
      ? {
          provider: "cloudflare",
          accountId: env.CLOUDFLARE_ACCOUNT_ID,
          apiToken: env.CLOUDFLARE_AI_API_TOKEN,
          model: env.CLOUDFLARE_AI_MODEL || DEFAULT_CLOUDFLARE_AI_MODEL,
        }
      : null;
  if (env.AI_PROVIDER === "groq") return groq();
  if (env.AI_PROVIDER === "cloudflare") return cloudflare();
  return cloudflare() ?? groq();
}

export function isAiEnabled(env: AiEnv): boolean {
  return resolveAiProvider(env) !== null;
}

export interface AiSettings {
  inputTokenBudget: number;
  maxCompletionTokens: number;
  maxWaitSeconds: number;
  reasoningEffort: ReasoningEffort;
}

/** Cấu hình chung: `AI_*` → `GROQ_*` (tương thích D24a) → mặc định gói miễn phí. */
export function aiSettings(env: AiEnv): AiSettings {
  const effort = env.AI_REASONING_EFFORT ?? env.GROQ_REASONING_EFFORT;
  return {
    inputTokenBudget:
      env.AI_INPUT_TOKEN_BUDGET ?? env.GROQ_INPUT_TOKEN_BUDGET ?? DEFAULT_GROQ_INPUT_TOKEN_BUDGET,
    maxCompletionTokens:
      env.AI_MAX_COMPLETION_TOKENS ??
      env.GROQ_MAX_COMPLETION_TOKENS ??
      DEFAULT_GROQ_MAX_COMPLETION_TOKENS,
    maxWaitSeconds:
      env.AI_MAX_WAIT_SECONDS ?? env.GROQ_MAX_WAIT_SECONDS ?? DEFAULT_GROQ_MAX_WAIT_SECONDS,
    reasoningEffort: REASONING_EFFORTS.find((e) => e === effort) ?? DEFAULT_GROQ_REASONING_EFFORT,
  };
}

export interface ProviderChatOptions {
  maxCompletionTokens?: number;
  reasoningEffort?: ReasoningEffort;
  maxWaitMs?: number;
  deadline?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onWait?: (ms: number, reason: string) => void;
}

/** Tạo hàm chat cho nhà cung cấp đã chọn (Groq có chờ theo giới hạn phút; Cloudflare thì không). */
export function createProviderChat(
  config: AiProviderConfig,
  options: ProviderChatOptions = {},
): ChatCompletionFn {
  const common = {
    model: config.model,
    ...(options.maxCompletionTokens !== undefined
      ? { maxCompletionTokens: options.maxCompletionTokens }
      : {}),
    ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(options.maxWaitMs !== undefined ? { maxWaitMs: options.maxWaitMs } : {}),
    ...(options.deadline !== undefined ? { deadline: options.deadline } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.onWait ? { onWait: options.onWait } : {}),
  };
  return config.provider === "cloudflare"
    ? createCloudflareChat({ accountId: config.accountId, apiToken: config.apiToken, ...common })
    : createGroqChat({ apiKey: config.apiKey, ...common });
}

const NO_RULES_LOST = "Các số theo luật trong app vẫn dùng được.";

function waitText(seconds: number | null): string {
  if (seconds === null) return "một lát";
  if (seconds < 90) return `khoảng ${Math.max(1, seconds)} giây`;
  if (seconds < 3_600) return `khoảng ${Math.ceil(seconds / 60)} phút`;
  return `khoảng ${Math.ceil(seconds / 3_600)} giờ (có thể đã hết lượt trong ngày)`;
}

/** Thông báo thân thiện cho người dùng theo lỗi của nhà cung cấp. */
export function providerErrorMessage(error: AiProviderError, tooLarge: string): string {
  const label = AI_PROVIDER_LABEL[error.provider];
  if (error.dailyQuota) {
    // 10.000 neurons/ngày, reset 00:00 UTC = 9:00 sáng giờ Tokyo.
    return `Đã hết lượt AI miễn phí hôm nay (${label}). Lượt mới có lúc 9:00 sáng giờ Tokyo. ${NO_RULES_LOST}`;
  }
  if (error.status === 401 || error.status === 403)
    return `API key/token ${label} không hợp lệ, đã bị thu hồi hoặc thiếu quyền.`;
  if (error.status === 429)
    return `${label} đang giới hạn lượt gọi. Thử lại sau ${waitText(error.retryAfterSeconds)}.`;
  if (error.status === 413) return tooLarge;
  if (error.status === null) return `${error.message}. Thử lại nhé.`;
  return `Trợ lý AI (${label}) đang gặp lỗi. Thử lại sau ít phút.`;
}

/** Lý do ngắn khi diễn giải đánh giá tháng phải dùng văn bản theo luật. */
export function providerFallbackReason(error: unknown): string {
  if (error instanceof AiProviderError) {
    const label = AI_PROVIDER_LABEL[error.provider];
    if (error.dailyQuota)
      return `Đã hết lượt AI miễn phí hôm nay (${label}, lượt mới lúc 9:00 giờ Tokyo); đây là nhận xét theo luật.`;
    if (error.status === 429) return `${label} đang giới hạn lượt gọi; đây là nhận xét theo luật.`;
    if (error.status === 401 || error.status === 403)
      return `API key/token ${label} không hợp lệ; đây là nhận xét theo luật.`;
    if (error.status === 413) return "Bản tóm tắt quá lớn cho model; đây là nhận xét theo luật.";
  }
  return "Trợ lý AI đang lỗi; đây là nhận xét theo luật.";
}
