import "server-only";
import {
  DEFAULT_AI_INPUT_TOKEN_BUDGET,
  DEFAULT_AI_MAX_COMPLETION_TOKENS,
  DEFAULT_AI_MAX_WAIT_SECONDS,
  DEFAULT_AI_REASONING_EFFORT,
  DEFAULT_CLOUDFLARE_AI_MODEL,
} from "@/server/env-schema";
import { AiProviderError, type ChatCompletionFn, type ReasoningEffort } from "./chat";
import { createCloudflareChat } from "./cloudflare";

/**
 * D24b: nhà cung cấp AI. Từ đợt 2 (thiết kế 2026-12-15 §6) chỉ còn Cloudflare Workers AI; trợ lý,
 * hóa đơn và diễn giải đánh giá tháng chỉ thấy `ChatCompletionFn`. Trợ lý bật khi có đủ
 * `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_API_TOKEN` (chỉ ở server).
 */
export interface AiProviderConfig {
  provider: "cloudflare";
  accountId: string;
  apiToken: string;
  model: string;
  /** D24d: AI Gateway trả bằng credit nạp trước, chỉ dùng khi hết lượt free trong ngày. */
  creditsGatewayId?: string;
}

/** Phần env liên quan (mọi trường tùy chọn để test bơm env giả gọn). */
export interface AiEnv {
  CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  CLOUDFLARE_AI_API_TOKEN?: string | undefined;
  CLOUDFLARE_AI_MODEL?: string | undefined;
  CLOUDFLARE_AI_GATEWAY_ID?: string | undefined;
  AI_INPUT_TOKEN_BUDGET?: number | undefined;
  AI_MAX_COMPLETION_TOKENS?: number | undefined;
  AI_MAX_WAIT_SECONDS?: number | undefined;
  AI_REASONING_EFFORT?: ReasoningEffort | undefined;
}

export const AI_PROVIDER_LABEL = "Cloudflare Workers AI";

export function resolveAiProvider(env: AiEnv): AiProviderConfig | null {
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_AI_API_TOKEN) return null;
  return {
    provider: "cloudflare",
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    apiToken: env.CLOUDFLARE_AI_API_TOKEN,
    model: env.CLOUDFLARE_AI_MODEL || DEFAULT_CLOUDFLARE_AI_MODEL,
    ...(env.CLOUDFLARE_AI_GATEWAY_ID ? { creditsGatewayId: env.CLOUDFLARE_AI_GATEWAY_ID } : {}),
  };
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

/** Cấu hình chung `AI_*`, bỏ trống thì mặc định gói miễn phí. */
export function aiSettings(env: AiEnv): AiSettings {
  return {
    inputTokenBudget: env.AI_INPUT_TOKEN_BUDGET ?? DEFAULT_AI_INPUT_TOKEN_BUDGET,
    maxCompletionTokens: env.AI_MAX_COMPLETION_TOKENS ?? DEFAULT_AI_MAX_COMPLETION_TOKENS,
    maxWaitSeconds: env.AI_MAX_WAIT_SECONDS ?? DEFAULT_AI_MAX_WAIT_SECONDS,
    reasoningEffort: env.AI_REASONING_EFFORT ?? DEFAULT_AI_REASONING_EFFORT,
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

export function createProviderChat(
  config: AiProviderConfig,
  options: ProviderChatOptions = {},
): ChatCompletionFn {
  return createCloudflareChat({
    accountId: config.accountId,
    apiToken: config.apiToken,
    model: config.model,
    ...(config.creditsGatewayId ? { creditsGatewayId: config.creditsGatewayId } : {}),
    ...(options.maxCompletionTokens !== undefined
      ? { maxCompletionTokens: options.maxCompletionTokens }
      : {}),
    ...(options.reasoningEffort ? { reasoningEffort: options.reasoningEffort } : {}),
    ...(options.maxWaitMs !== undefined ? { maxWaitMs: options.maxWaitMs } : {}),
    ...(options.deadline !== undefined ? { deadline: options.deadline } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    ...(options.onWait ? { onWait: options.onWait } : {}),
  });
}

const NO_RULES_LOST = "Các số theo luật trong app vẫn dùng được.";

function waitText(seconds: number | null): string {
  if (seconds === null) return "một lát";
  if (seconds < 90) return `khoảng ${Math.max(1, seconds)} giây`;
  if (seconds < 3_600) return `khoảng ${Math.ceil(seconds / 60)} phút`;
  return `khoảng ${Math.ceil(seconds / 3_600)} giờ`;
}

/** Thông báo thân thiện cho người dùng theo lỗi của nhà cung cấp. */
export function providerErrorMessage(error: AiProviderError, tooLarge: string): string {
  if (error.dailyQuota && error.creditsTried) {
    return `Đã hết lượt AI miễn phí hôm nay và chưa trừ được credit nạp trước (${AI_PROVIDER_LABEL}): kiểm tra số dư credit và gateway đặt Unified billing. Lượt miễn phí mới có lúc 9:00 sáng giờ Tokyo. ${NO_RULES_LOST}`;
  }
  if (error.dailyQuota) {
    // 10.000 neurons/ngày, reset 00:00 UTC = 9:00 sáng giờ Tokyo.
    return `Đã hết lượt AI miễn phí hôm nay (${AI_PROVIDER_LABEL}). Lượt mới có lúc 9:00 sáng giờ Tokyo. ${NO_RULES_LOST}`;
  }
  if (error.status === 401 || error.status === 403)
    return `API token ${AI_PROVIDER_LABEL} không hợp lệ, đã bị thu hồi hoặc thiếu quyền.`;
  if (error.status === 429)
    return `${AI_PROVIDER_LABEL} đang quá tải. Thử lại sau ${waitText(error.retryAfterSeconds)}.`;
  if (error.status === 413) return tooLarge;
  if (error.status === null) return `${error.message}. Thử lại nhé.`;
  return `Trợ lý AI (${AI_PROVIDER_LABEL}) đang gặp lỗi. Thử lại sau ít phút.`;
}

/** Lý do ngắn khi diễn giải đánh giá tháng phải dùng văn bản theo luật. */
export function providerFallbackReason(error: unknown): string {
  if (error instanceof AiProviderError) {
    if (error.dailyQuota)
      return `Đã hết lượt AI miễn phí hôm nay (${AI_PROVIDER_LABEL}, lượt mới lúc 9:00 giờ Tokyo); đây là nhận xét theo luật.`;
    if (error.status === 429)
      return `${AI_PROVIDER_LABEL} đang quá tải; đây là nhận xét theo luật.`;
    if (error.status === 401 || error.status === 403)
      return `API token ${AI_PROVIDER_LABEL} không hợp lệ; đây là nhận xét theo luật.`;
    if (error.status === 413) return "Bản tóm tắt quá lớn cho model; đây là nhận xét theo luật.";
  }
  return "Trợ lý AI đang lỗi; đây là nhận xét theo luật.";
}
