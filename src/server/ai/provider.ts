import "server-only";
import {
  DEEPINFRA_INPUT_TOKEN_BUDGET,
  DEFAULT_AI_INPUT_TOKEN_BUDGET,
  DEFAULT_AI_MAX_COMPLETION_TOKENS,
  DEFAULT_AI_MAX_WAIT_SECONDS,
  DEFAULT_AI_REASONING_EFFORT,
  DEFAULT_CLOUDFLARE_AI_MODEL,
  DEFAULT_DEEPINFRA_MODEL,
  DEFAULT_DEEPINFRA_REASONING_EFFORT,
} from "@/server/env-schema";
import {
  AiProviderError,
  type AiProviderName,
  type ChatCompletionFn,
  type ReasoningEffort,
} from "./chat";
import { createCloudflareChat } from "./cloudflare";
import { createDeepInfraChat } from "./deepinfra";

/**
 * D24b/D24e: nhà cung cấp AI. Trợ lý, hóa đơn và diễn giải đánh giá tháng chỉ thấy
 * `ChatCompletionFn`.
 * - Có `DEEPINFRA_API_KEY`: DeepInfra (`DEEPINFRA_MODEL`, mặc định
 *   `deepseek-ai/DeepSeek-V4.1-Flash-1214`) là nhà cung cấp chính; nếu cũng có Cloudflare thì Cloudflare làm dự phòng khi DeepInfra lỗi.
 * - Không có: chỉ Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_API_TOKEN`).
 * Mọi khóa chỉ ở server.
 */
export type AiProviderConfig = (
  | {
      provider: "deepinfra";
      apiKey: string;
      model: string;
      /** D24f: mức suy nghĩ tối thiểu (mặc định medium). */
      reasoningFloor?: ReasoningEffort;
    }
  | {
      provider: "cloudflare";
      accountId: string;
      apiToken: string;
      model: string;
      /** D24d: AI Gateway trả bằng credit nạp trước, chỉ dùng khi hết lượt free trong ngày. */
      creditsGatewayId?: string;
    }
) & {
  /** D24e: nhà cung cấp dự phòng khi nhà cung cấp chính lỗi. */
  fallback?: AiProviderConfig;
};

/** Phần env liên quan (mọi trường tùy chọn để test bơm env giả gọn). */
export interface AiEnv {
  DEEPINFRA_API_KEY?: string | undefined;
  DEEPINFRA_MODEL?: string | undefined;
  DEEPINFRA_REASONING_EFFORT?: ReasoningEffort | undefined;
  CLOUDFLARE_ACCOUNT_ID?: string | undefined;
  CLOUDFLARE_AI_API_TOKEN?: string | undefined;
  CLOUDFLARE_AI_MODEL?: string | undefined;
  CLOUDFLARE_AI_GATEWAY_ID?: string | undefined;
  AI_INPUT_TOKEN_BUDGET?: number | undefined;
  AI_MAX_COMPLETION_TOKENS?: number | undefined;
  AI_MAX_WAIT_SECONDS?: number | undefined;
  AI_REASONING_EFFORT?: ReasoningEffort | undefined;
}

export const PROVIDER_LABELS: Record<AiProviderName, string> = {
  deepinfra: "DeepInfra",
  cloudflare: "Cloudflare Workers AI",
};
/** Tên nhà cung cấp mặc định để hiển thị (giữ cho chỗ cũ dùng). */
export const AI_PROVIDER_LABEL = PROVIDER_LABELS.cloudflare;

function resolveCloudflare(env: AiEnv): AiProviderConfig | null {
  if (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_AI_API_TOKEN) return null;
  return {
    provider: "cloudflare",
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    apiToken: env.CLOUDFLARE_AI_API_TOKEN,
    model: env.CLOUDFLARE_AI_MODEL || DEFAULT_CLOUDFLARE_AI_MODEL,
    ...(env.CLOUDFLARE_AI_GATEWAY_ID ? { creditsGatewayId: env.CLOUDFLARE_AI_GATEWAY_ID } : {}),
  };
}

export function resolveAiProvider(env: AiEnv): AiProviderConfig | null {
  const cloudflare = resolveCloudflare(env);
  if (env.DEEPINFRA_API_KEY) {
    return {
      provider: "deepinfra",
      apiKey: env.DEEPINFRA_API_KEY,
      model: env.DEEPINFRA_MODEL || DEFAULT_DEEPINFRA_MODEL,
      reasoningFloor: env.DEEPINFRA_REASONING_EFFORT ?? DEFAULT_DEEPINFRA_REASONING_EFFORT,
      ...(cloudflare ? { fallback: cloudflare } : {}),
    };
  }
  return cloudflare;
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
    // D61: DeepInfra trả theo token (ngữ cảnh rộng) nên không cắt kết quả công cụ như gói miễn phí.
    inputTokenBudget:
      env.AI_INPUT_TOKEN_BUDGET ??
      (env.DEEPINFRA_API_KEY ? DEEPINFRA_INPUT_TOKEN_BUDGET : DEFAULT_AI_INPUT_TOKEN_BUDGET),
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

function createSingleChat(
  config: AiProviderConfig,
  options: ProviderChatOptions,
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
  if (config.provider === "deepinfra") {
    return createDeepInfraChat({
      apiKey: config.apiKey,
      ...(config.reasoningFloor ? { reasoningFloor: config.reasoningFloor } : {}),
      ...common,
    });
  }
  return createCloudflareChat({
    accountId: config.accountId,
    apiToken: config.apiToken,
    ...(config.creditsGatewayId ? { creditsGatewayId: config.creditsGatewayId } : {}),
    ...common,
  });
}

/**
 * D24e: gọi nhà cung cấp chính; lỗi (trừ 413 quá dài, nơi gọi tự cắt rồi thử lại) thì gửi lại đúng
 * request đó cho nhà cung cấp dự phòng. Cả hai cùng lỗi thì báo lỗi của nhà dự phòng.
 */
export function withFallback(
  primary: ChatCompletionFn,
  secondary: ChatCompletionFn,
  onFallback: (error: AiProviderError) => void = (error) =>
    console.warn("[ai] fallback", error.provider, error.status, error.message),
): ChatCompletionFn {
  return async (request) => {
    try {
      return await primary(request);
    } catch (error) {
      if (!(error instanceof AiProviderError) || error.status === 413) throw error;
      onFallback(error);
      return secondary(request);
    }
  };
}

export function createProviderChat(
  config: AiProviderConfig,
  options: ProviderChatOptions = {},
): ChatCompletionFn {
  const primary = createSingleChat(config, options);
  return config.fallback
    ? withFallback(primary, createProviderChat(config.fallback, options))
    : primary;
}

const NO_RULES_LOST = "Các số theo luật trong app vẫn dùng được.";
/**
 * D24e: đo thật 2026-12-15 — Cloudflare chặn khi tổng neurons của 24 giờ gần nhất vượt 10.000, không
 * reset đúng 00:00 UTC như tài liệu ghi; lượt quay lại dần khi lượt dùng cũ ra khỏi khung 24 giờ.
 */
const QUOTA_BACK = "Lượt miễn phí được trả lại dần khi lượt dùng cũ quá 24 giờ.";

function waitText(seconds: number | null): string {
  if (seconds === null) return "một lát";
  if (seconds < 90) return `khoảng ${Math.max(1, seconds)} giây`;
  if (seconds < 3_600) return `khoảng ${Math.ceil(seconds / 60)} phút`;
  return `khoảng ${Math.ceil(seconds / 3_600)} giờ`;
}

/** Thông báo thân thiện cho người dùng theo lỗi của nhà cung cấp. */
export function providerErrorMessage(error: AiProviderError, tooLarge: string): string {
  const label = PROVIDER_LABELS[error.provider];
  if (error.dailyQuota && error.creditsTried) {
    return `Đã hết lượt AI miễn phí và chưa trừ được credit nạp trước (${label}): kiểm tra số dư credit và gateway đặt Unified billing. ${QUOTA_BACK} ${NO_RULES_LOST}`;
  }
  if (error.dailyQuota) {
    return `Đã hết lượt AI miễn phí (${label}). ${QUOTA_BACK} ${NO_RULES_LOST}`;
  }
  if (error.status === 402)
    return `Tài khoản ${label} đã hết số dư. Nạp thêm để dùng tiếp trợ lý. ${NO_RULES_LOST}`;
  if (error.status === 401 || error.status === 403)
    return `API token ${label} không hợp lệ, đã bị thu hồi hoặc thiếu quyền.`;
  if (error.status === 429)
    return `${label} đang quá tải. Thử lại sau ${waitText(error.retryAfterSeconds)}.`;
  if (error.status === 413) return tooLarge;
  if (error.status === null) return `${error.message}. Thử lại nhé.`;
  return `Trợ lý AI (${label}) đang gặp lỗi. Thử lại sau ít phút.`;
}

/** Lý do ngắn khi diễn giải đánh giá tháng phải dùng văn bản theo luật. */
export function providerFallbackReason(error: unknown): string {
  if (error instanceof AiProviderError) {
    const label = PROVIDER_LABELS[error.provider];
    if (error.dailyQuota)
      return `Đã hết lượt AI miễn phí (${label}, lượt được trả lại dần trong 24 giờ); đây là nhận xét theo luật.`;
    if (error.status === 402) return `Tài khoản ${label} hết số dư; đây là nhận xét theo luật.`;
    if (error.status === 429) return `${label} đang quá tải; đây là nhận xét theo luật.`;
    if (error.status === 401 || error.status === 403)
      return `API token ${label} không hợp lệ; đây là nhận xét theo luật.`;
    if (error.status === 413) return "Bản tóm tắt quá lớn cho model; đây là nhận xét theo luật.";
  }
  return "Trợ lý AI đang lỗi; đây là nhận xét theo luật.";
}
