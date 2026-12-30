import { describe, expect, it, vi } from "vitest";
import { AiProviderError } from "@/server/ai/chat";
import {
  DEEPINFRA_CHAT_URL,
  createDeepInfraChat,
  deepInfraReasoning,
  effectiveDeepInfraEffort,
} from "@/server/ai/deepinfra";
import {
  createProviderChat,
  providerErrorMessage,
  resolveAiProvider,
  withFallback,
} from "@/server/ai/provider";

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const OK = {
  choices: [
    {
      message: {
        content: "<think>nháp</think>Xin chào",
        tool_calls: [{ id: "c1", type: "function", function: { name: "lookup", arguments: "{}" } }],
      },
      finish_reason: "tool_calls",
    },
  ],
  usage: { prompt_tokens: 2800, completion_tokens: 250, estimated_cost: 0.000258 },
};

const okFetch = () => vi.fn(async () => json(OK));

function callOf(fetchImpl: ReturnType<typeof vi.fn>, call = 0) {
  const [url, init] = fetchImpl.mock.calls[call] as unknown as [string, RequestInit];
  return {
    url,
    headers: new Headers(init.headers),
    body: JSON.parse(String(init.body)) as Record<string, unknown>,
  };
}

const chatWith = (fetchImpl: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) =>
  createDeepInfraChat({
    apiKey: "test-deepinfra-key",
    model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
    fetchImpl: fetchImpl as unknown as typeof fetch,
    sleep: async () => {},
    onUsage: () => {},
    ...extra,
  });

describe("D24e: client DeepInfra", () => {
  it("gửi đúng endpoint, key, model, công cụ, mức suy nghĩ; đọc tool_calls, bỏ <think>", async () => {
    const fetchImpl = okFetch();
    const res = await chatWith(fetchImpl)({
      messages: [{ role: "user", content: "chào" }],
      tools: [{ type: "function", function: { name: "lookup", description: "d", parameters: {} } }],
      maxCompletionTokens: 300,
      responseFormat: "json_object",
    });
    expect(res).toEqual({
      content: "Xin chào",
      toolCalls: [{ id: "c1", type: "function", function: { name: "lookup", arguments: "{}" } }],
      finishReason: "tool_calls",
    });
    const call = callOf(fetchImpl);
    expect(call.url).toBe(DEEPINFRA_CHAT_URL);
    expect(call.url).toBe("https://api.deepinfra.com/v1/openai/chat/completions");
    expect(call.headers.get("authorization")).toBe("Bearer test-deepinfra-key");
    expect(call.body).toMatchObject({
      model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
      tool_choice: "auto",
      reasoning_effort: "low",
      max_tokens: 300 + 1_024,
      response_format: { type: "json_object" },
    });
    expect(call.body).not.toHaveProperty("chat_template_kwargs");
  });

  it("mức suy nghĩ: none giữ none, default → low", () => {
    expect(deepInfraReasoning("none")).toBe("none");
    expect(deepInfraReasoning("default")).toBe("low");
    expect(deepInfraReasoning("high")).toBe("high");
  });

  it("D24f: mức sàn suy luận nâng cả request xin none (hóa đơn), cộng ngân sách token suy nghĩ", async () => {
    expect(effectiveDeepInfraEffort("none", "medium")).toBe("medium");
    expect(effectiveDeepInfraEffort("high", "medium")).toBe("high");
    expect(effectiveDeepInfraEffort("default", undefined)).toBe("low");
    expect(effectiveDeepInfraEffort("low", "none")).toBe("low");
    const fetchImpl = okFetch();
    await chatWith(fetchImpl, { reasoningFloor: "medium" })({
      messages: [],
      reasoningEffort: "none",
      maxCompletionTokens: 700,
    });
    expect(callOf(fetchImpl).body).toMatchObject({ reasoning_effort: "medium", max_tokens: 4_796 });
    const off = okFetch();
    await chatWith(off, { reasoningFloor: "none" })({
      messages: [],
      reasoningEffort: "none",
      maxCompletionTokens: 700,
    });
    expect(callOf(off).body).toMatchObject({ reasoning_effort: "none", max_tokens: 700 });
  });

  it("ghi usage kèm chi phí ước tính", async () => {
    const seen: unknown[] = [];
    await chatWith(okFetch(), { onUsage: (u: unknown) => seen.push(u) })({ messages: [] });
    expect(seen).toEqual([
      {
        promptTokens: 2800,
        completionTokens: 250,
        cachedTokens: null,
        reasoningTokens: null,
        estimatedCost: 0.000258,
      },
    ]);
  });

  it("429 → chờ ngắn rồi thử lại; 402 (hết số dư) → AiProviderError, báo rõ", async () => {
    const limited = vi
      .fn()
      .mockResolvedValueOnce(json({ error: { message: "rate limited" } }, 429))
      .mockImplementation(async () => json(OK));
    const waits: number[] = [];
    await chatWith(limited, { onWait: (ms: number) => waits.push(ms) })({ messages: [] });
    expect(limited).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([2_000]);

    const broke = vi.fn(async () => json({ detail: { error: "Insufficient balance" } }, 402));
    const error = await chatWith(broke)({ messages: [] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AiProviderError);
    expect(error).toMatchObject({ status: 402, provider: "deepinfra" });
    expect((error as Error).message).toContain("Insufficient balance");
    expect((error as Error).message).not.toContain("test-deepinfra-key");
    expect(providerErrorMessage(error as AiProviderError, "x")).toContain(
      "Tài khoản DeepInfra đã hết số dư",
    );
  });
});

describe("D24e: chọn nhà cung cấp và dự phòng", () => {
  const CF = { CLOUDFLARE_ACCOUNT_ID: "acc123", CLOUDFLARE_AI_API_TOKEN: "test-cf-token" };

  it("có DEEPINFRA_API_KEY → DeepInfra chính, Cloudflare dự phòng; không có → Cloudflare", () => {
    expect(resolveAiProvider({ DEEPINFRA_API_KEY: "test-di", ...CF })).toMatchObject({
      provider: "deepinfra",
      apiKey: "test-di",
      model: "deepseek-ai/DeepSeek-V4.1-Flash-1214",
      reasoningFloor: "medium",
      fallback: { provider: "cloudflare", accountId: "acc123" },
    });
    expect(
      resolveAiProvider({ DEEPINFRA_API_KEY: "test-di", DEEPINFRA_MODEL: "Qwen/Other" }),
    ).toEqual({
      provider: "deepinfra",
      apiKey: "test-di",
      model: "Qwen/Other",
      reasoningFloor: "medium",
    });
    expect(resolveAiProvider(CF)).toMatchObject({ provider: "cloudflare" });
    expect(resolveAiProvider(CF)).not.toHaveProperty("fallback");
    expect(resolveAiProvider({})).toBeNull();
  });

  it("DeepInfra lỗi → gửi lại đúng request sang Cloudflare", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ detail: { error: "Insufficient balance" } }, 402))
      .mockImplementation(async () => json(OK));
    const config = resolveAiProvider({ DEEPINFRA_API_KEY: "test-di", ...CF })!;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await createProviderChat(config, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })({ messages: [{ role: "user", content: "chào" }] });
    warn.mockRestore();
    info.mockRestore();
    expect(res.content).toBe("Xin chào");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(callOf(fetchImpl, 0).url).toBe(DEEPINFRA_CHAT_URL);
    expect(callOf(fetchImpl, 1).url).toContain("api.cloudflare.com");
    expect(callOf(fetchImpl, 1).body.messages).toEqual(callOf(fetchImpl, 0).body.messages);
  });

  it("413 (quá dài) không chuyển nhà cung cấp: để nơi gọi tự cắt rồi thử lại", async () => {
    const tooLarge = new AiProviderError("x", 413, null, { provider: "deepinfra" });
    const secondary = vi.fn();
    const chat = withFallback(async () => {
      throw tooLarge;
    }, secondary);
    await expect(chat({ messages: [] })).rejects.toBe(tooLarge);
    expect(secondary).not.toHaveBeenCalled();
  });

  it("lỗi không phải của nhà cung cấp thì không nuốt", async () => {
    const boom = new Error("bug");
    const secondary = vi.fn();
    const chat = withFallback(async () => {
      throw boom;
    }, secondary);
    await expect(chat({ messages: [] })).rejects.toBe(boom);
    expect(secondary).not.toHaveBeenCalled();
  });
});
