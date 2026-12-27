import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CF_GATEWAY_HEADER,
  CLOUDFLARE_SESSION_AFFINITY,
  cloudflareChatUrl,
  createCloudflareChat,
  estimateNeurons,
  nextUtcMidnight,
  resetFreeQuotaMemoForTests,
} from "@/server/ai/cloudflare";
import { AiProviderError, stripThinking } from "@/server/ai/chat";
import {
  aiSettings,
  createProviderChat,
  isAiEnabled,
  providerErrorMessage,
  providerFallbackReason,
  resolveAiProvider,
} from "@/server/ai/provider";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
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
  usage: { prompt_tokens: 2800, completion_tokens: 250 },
};

function bodyOf(fetchImpl: ReturnType<typeof vi.fn>, call = 0): Record<string, unknown> {
  const [, init] = fetchImpl.mock.calls[call] as unknown as [string, RequestInit];
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

const CF = { CLOUDFLARE_ACCOUNT_ID: "acc123", CLOUDFLARE_AI_API_TOKEN: "cf-secret" };

describe("D24b: nhà cung cấp (chỉ Cloudflare Workers AI)", () => {
  it("đủ CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_AI_API_TOKEN thì bật, thiếu thì chưa bật", () => {
    expect(resolveAiProvider(CF)).toEqual({
      provider: "cloudflare",
      accountId: "acc123",
      apiToken: "cf-secret",
      model: "@cf/qwen/qwen3.8-27b",
    });
    expect(resolveAiProvider({ ...CF, CLOUDFLARE_AI_MODEL: "@cf/x/y" })).toMatchObject({
      model: "@cf/x/y",
    });
    expect(resolveAiProvider({ CLOUDFLARE_ACCOUNT_ID: "acc123" })).toBeNull();
    expect(isAiEnabled({})).toBe(false);
  });

  it("cấu hình chung AI_*, bỏ trống thì mặc định gói miễn phí", () => {
    expect(aiSettings({})).toEqual({
      inputTokenBudget: 6_600,
      maxCompletionTokens: 900,
      maxWaitSeconds: 60,
      reasoningEffort: "low",
    });
    // D61: DeepInfra trả theo token nên ngân sách rộng hơn; biến môi trường vẫn được ưu tiên.
    expect(aiSettings({ DEEPINFRA_API_KEY: "k" }).inputTokenBudget).toBe(12_000);
    expect(
      aiSettings({ DEEPINFRA_API_KEY: "k", AI_INPUT_TOKEN_BUDGET: 7_000 }).inputTokenBudget,
    ).toBe(7_000);
    expect(
      aiSettings({
        AI_INPUT_TOKEN_BUDGET: 8_000,
        AI_REASONING_EFFORT: "none",
        AI_MAX_WAIT_SECONDS: 10,
      }),
    ).toMatchObject({ inputTokenBudget: 8_000, reasoningEffort: "none", maxWaitSeconds: 10 });
  });

  it("createProviderChat gọi endpoint Workers AI", async () => {
    const fetchImpl = vi.fn(async () => json(OK));
    await createProviderChat(
      { provider: "cloudflare", accountId: "acc123", apiToken: "t", model: "@cf/qwen/qwen3.8-27b" },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    )({ messages: [] });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions",
    );
  });

  it("stripThinking bỏ phần <think>", () => {
    expect(stripThinking("<think>a\nb</think>  xin chào ")).toBe("xin chào");
    expect(stripThinking("không có")).toBe("không có");
  });
});

describe("D24b: client Cloudflare Workers AI", () => {
  const chatWith = (fetchImpl: ReturnType<typeof vi.fn>, extra = {}) =>
    createCloudflareChat({
      accountId: "acc123",
      apiToken: "cf-secret",
      model: "@cf/qwen/qwen3.8-27b",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async () => {},
      onUsage: () => {},
      ...extra,
    });

  it("gửi đúng endpoint, token, session affinity, công cụ; đọc tool_calls, bỏ <think>", async () => {
    const fetchImpl = vi.fn(async () => json(OK));
    const res = await chatWith(fetchImpl)({
      messages: [
        {
          role: "user",
          content: [{ type: "image_url", image_url: { url: "data:image/jpeg;base64,AA" } }],
        },
      ],
      tools: [{ type: "function", function: { name: "lookup", description: "d", parameters: {} } }],
    });
    expect(res).toEqual({
      content: "Xin chào",
      toolCalls: [{ id: "c1", type: "function", function: { name: "lookup", arguments: "{}" } }],
      finishReason: "tool_calls",
    });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(cloudflareChatUrl("acc123"));
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toBe("Bearer cf-secret");
    expect(headers.get("x-session-affinity")).toBe(CLOUDFLARE_SESSION_AFFINITY);
    const body = bodyOf(fetchImpl);
    expect(body).toMatchObject({
      model: "@cf/qwen/qwen3.8-27b",
      tool_choice: "auto",
      parallel_tool_calls: true,
      max_completion_tokens: 900,
      reasoning_effort: "low",
    });
    expect(body).not.toHaveProperty("reasoning_format");
    expect(body).not.toHaveProperty("chat_template_kwargs");
    expect(JSON.stringify(body.messages)).toContain("data:image/jpeg;base64,AA");
  });

  it("mức suy nghĩ: none → enable_thinking false; high → xhigh; default → low (không để mặc định xhigh)", async () => {
    const fetchImpl = vi.fn(async () => json(OK));
    const chat = chatWith(fetchImpl);
    await chat({ messages: [], reasoningEffort: "none", responseFormat: "json_object" });
    await chat({ messages: [], reasoningEffort: "high" });
    await chat({ messages: [], reasoningEffort: "default" });
    expect(bodyOf(fetchImpl, 0)).toMatchObject({
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_object" },
    });
    expect(bodyOf(fetchImpl, 0)).not.toHaveProperty("reasoning_effort");
    expect(bodyOf(fetchImpl, 1)).toMatchObject({ reasoning_effort: "xhigh" });
    expect(bodyOf(fetchImpl, 2)).toMatchObject({ reasoning_effort: "low" });
    expect(bodyOf(fetchImpl, 2)).not.toHaveProperty("chat_template_kwargs");
    // Mọi request đều có đúng một tham số suy nghĩ; không bao giờ gửi "none" (400 mã 8007).
    for (let i = 0; i < 3; i++) {
      const b = bodyOf(fetchImpl, i);
      expect("reasoning_effort" in b !== "chat_template_kwargs" in b).toBe(true);
      expect(b.reasoning_effort).not.toBe("none");
    }
  });

  it("ghi usage: neurons từ usage.neurons, không có thì header cf-ai-neurons", async () => {
    const seen: unknown[] = [];
    const withUsage = vi.fn(async () =>
      json({
        ...OK,
        usage: {
          prompt_tokens: 1_239,
          completion_tokens: 300,
          neurons: 137.9,
          prompt_tokens_details: { cached_tokens: 0 },
        },
      }),
    );
    await chatWith(withUsage, { onUsage: (u: unknown) => seen.push(u) })({ messages: [] });
    const headerOnly = vi.fn(
      async () =>
        new Response(JSON.stringify({ choices: OK.choices }), {
          headers: { "content-type": "application/json", "cf-ai-neurons": "2.7" },
        }),
    );
    await chatWith(headerOnly, { onUsage: (u: unknown) => seen.push(u) })({ messages: [] });
    expect(seen).toEqual([
      {
        promptTokens: 1_239,
        completionTokens: 300,
        cachedTokens: 0,
        neurons: 137.9,
        billing: "free",
      },
      {
        promptTokens: null,
        completionTokens: null,
        cachedTokens: null,
        neurons: 2.7,
        billing: "free",
      },
    ]);
  });

  it("đọc cả kết quả bọc kiểu API v4 ({ result })", async () => {
    const fetchImpl = vi.fn(async () => json({ success: true, result: OK }));
    expect((await chatWith(fetchImpl)({ messages: [] })).content).toBe("Xin chào");
  });

  it("429 mã 3036 (hết 10.000 neurons/ngày) → lỗi hết lượt, không thử lại", async () => {
    for (const body of [
      {
        success: false,
        errors: [
          { code: 3036, message: "You have used up your daily free allocation of 10,000 neurons." },
        ],
      },
      { error: { code: 3036, message: "Account limited" } },
    ]) {
      const fetchImpl = vi.fn(async () => json(body, 429));
      const error = await chatWith(fetchImpl)({ messages: [] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AiProviderError);
      expect(error).toMatchObject({ status: 429, provider: "cloudflare", dailyQuota: true });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect((error as Error).message).not.toContain("cf-secret");
    }
  });

  it("429 mã 3040 (tạm hết chỗ) → chờ ngắn rồi thử lại; hết lượt chờ thì báo lỗi", async () => {
    const responses = [
      json({ errors: [{ code: 3040, message: "Capacity temporarily exceeded" }] }, 429),
      json(OK),
    ];
    const fetchImpl = vi.fn(async () => responses.shift()!);
    const waits: number[] = [];
    const res = await chatWith(fetchImpl, { onWait: (ms: number) => waits.push(ms) })({
      messages: [],
    });
    expect(res.content).toBe("Xin chào");
    expect(waits).toEqual([2_000]);

    const always = vi.fn(async () => json({ errors: [{ code: 3040, message: "busy" }] }, 429));
    const error = await chatWith(always)({ messages: [] }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 429, dailyQuota: false, details: { code: 3040 } });
    expect(always).toHaveBeenCalledTimes(3);
  });

  it("401 / lỗi mạng → AiProviderError theo nhà cung cấp", async () => {
    const unauthorized = vi.fn(async () =>
      json({ errors: [{ code: 10000, message: "Authentication error" }] }, 401),
    );
    await expect(chatWith(unauthorized)({ messages: [] })).rejects.toMatchObject({
      status: 401,
      provider: "cloudflare",
    });
    const offline = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(chatWith(offline)({ messages: [] })).rejects.toMatchObject({
      status: null,
      message: "Không gọi được Workers AI",
    });
  });

  it("neurons ước tính theo giá qwen3.8-27b (40.909 vào, 290.909 ra mỗi triệu token)", () => {
    expect(estimateNeurons({ promptTokens: 2_800, completionTokens: 250 })).toBe(188);
    // Phần đầu prompt đã cache tính rẻ hơn.
    expect(
      estimateNeurons({ promptTokens: 2_800, completionTokens: 250, cachedTokens: 2_300 }),
    ).toBe(104);
  });
});

describe("D24b: thông báo lỗi trung lập theo nhà cung cấp", () => {
  const tooLarge = "quá dài";
  it("hết lượt miễn phí: trả lại dần trong 24 giờ, số theo luật vẫn dùng được", () => {
    const quota = new AiProviderError("x", 429, null, { provider: "cloudflare", dailyQuota: true });
    const text = providerErrorMessage(quota, tooLarge);
    expect(text).toContain("hết lượt AI miễn phí (Cloudflare Workers AI)");
    expect(text).toContain("24 giờ");
    expect(text).toContain("theo luật");
    expect(providerFallbackReason(quota)).toContain("hết lượt AI miễn phí");
  });
  it("giới hạn, key sai, quá lớn: nêu đúng tên nhà cung cấp đang dùng", () => {
    const cf429 = new AiProviderError("x", 429, 30, { provider: "cloudflare" });
    expect(providerErrorMessage(cf429, tooLarge)).toBe(
      "Cloudflare Workers AI đang quá tải. Thử lại sau khoảng 30 giây.",
    );
    expect(providerErrorMessage(new AiProviderError("x", 401), tooLarge)).toContain(
      "API token Cloudflare Workers AI",
    );
    expect(providerErrorMessage(new AiProviderError("x", 413), tooLarge)).toBe(tooLarge);
    expect(providerFallbackReason(new Error("x"))).toBe(
      "Trợ lý AI đang lỗi; đây là nhận xét theo luật.",
    );
  });
});

describe("D24d: hết lượt free mới trừ credit nạp trước (AI Gateway Unified billing)", () => {
  const QUOTA = {
    success: false,
    errors: [
      { code: 3036, message: "You have used up your daily free allocation of 10,000 neurons." },
    ],
  };
  const headersOf = (fetchImpl: ReturnType<typeof vi.fn>, call: number) => {
    const [, init] = fetchImpl.mock.calls[call] as unknown as [string, RequestInit];
    return new Headers(init.headers);
  };
  let clock = Date.UTC(2026, 11, 15, 1, 0, 0);
  const chatWith = (fetchImpl: ReturnType<typeof vi.fn>, extra: Record<string, unknown> = {}) =>
    createCloudflareChat({
      accountId: "acc123",
      apiToken: "cf-secret",
      model: "@cf/qwen/qwen3.8-27b",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async () => {},
      now: () => clock,
      onUsage: () => {},
      creditsGatewayId: "so-tien",
      ...extra,
    });

  beforeEach(() => {
    resetFreeQuotaMemoForTests();
    clock = Date.UTC(2026, 11, 15, 1, 0, 0);
  });

  it("còn lượt free: không gửi header gateway, ghi billing free", async () => {
    const usages: unknown[] = [];
    const fetchImpl = vi.fn(async () => json(OK));
    await chatWith(fetchImpl, { onUsage: (u: unknown) => usages.push(u) })({ messages: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(headersOf(fetchImpl, 0).get(CF_GATEWAY_HEADER)).toBeNull();
    expect(usages[0]).toMatchObject({ billing: "free" });
  });

  it("3036 → gửi lại đúng request qua gateway (credit); các câu sau trong ngày đi thẳng credit", async () => {
    const usages: unknown[] = [];
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(QUOTA, 429))
      .mockImplementation(async () => json(OK));
    const chat = chatWith(fetchImpl, { onUsage: (u: unknown) => usages.push(u) });
    const res = await chat({ messages: [{ role: "user", content: "hi" }] });
    expect(res.content).toBe("Xin chào");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(headersOf(fetchImpl, 0).get(CF_GATEWAY_HEADER)).toBeNull();
    expect(headersOf(fetchImpl, 1).get(CF_GATEWAY_HEADER)).toBe("so-tien");
    expect(headersOf(fetchImpl, 1).get("cf-aig-authorization")).toBe("Bearer cf-secret");
    expect(headersOf(fetchImpl, 0).get("cf-aig-authorization")).toBeNull();
    expect(bodyOf(fetchImpl, 1)).toEqual(bodyOf(fetchImpl, 0));
    expect(usages).toEqual([expect.objectContaining({ billing: "credits" })]);

    // Câu hỏi sau, cùng ngày UTC: không tốn request bị từ chối nữa.
    await chatWith(fetchImpl)({ messages: [] });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(headersOf(fetchImpl, 2).get(CF_GATEWAY_HEADER)).toBe("so-tien");

    // Sang ngày UTC mới (9:00 Tokyo): quay lại dùng lượt free trước.
    clock = nextUtcMidnight(clock) + 1;
    await chatWith(fetchImpl)({ messages: [] });
    expect(headersOf(fetchImpl, 3).get(CF_GATEWAY_HEADER)).toBeNull();
  });

  it("không cấu hình gateway: hết free thì báo hết lượt như cũ, không thử credit", async () => {
    const fetchImpl = vi.fn(async () => json(QUOTA, 429));
    const error = await chatWith(fetchImpl, { creditsGatewayId: undefined })({
      messages: [],
    }).catch((e: unknown) => e);
    expect(error).toMatchObject({ dailyQuota: true, creditsTried: false });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("credit cũng không trả được (gateway chưa Unified billing / hết số dư) → báo rõ, không lặp", async () => {
    for (const second of [
      json(QUOTA, 429),
      json({ error: { message: "Insufficient credit balance" } }, 402),
    ]) {
      resetFreeQuotaMemoForTests();
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(json(QUOTA, 429))
        .mockResolvedValueOnce(second);
      const error = await chatWith(fetchImpl)({ messages: [] }).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(AiProviderError);
      expect(error).toMatchObject({ dailyQuota: true, creditsTried: true });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      const text = providerErrorMessage(error as AiProviderError, "x");
      expect(text).toContain("credit nạp trước");
      expect(text).toContain("Unified billing");
    }
  });

  it("env: CLOUDFLARE_AI_GATEWAY_ID truyền xuống client", async () => {
    const config = resolveAiProvider({ ...CF, CLOUDFLARE_AI_GATEWAY_ID: "so-tien" });
    expect(config).toMatchObject({ creditsGatewayId: "so-tien" });
    expect(resolveAiProvider(CF)).not.toHaveProperty("creditsGatewayId");
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json(QUOTA, 429))
      .mockImplementation(async () => json(OK));
    await createProviderChat(config!, { fetchImpl: fetchImpl as unknown as typeof fetch })({
      messages: [],
    });
    expect(headersOf(fetchImpl, 1).get(CF_GATEWAY_HEADER)).toBe("so-tien");
  });

  it("nextUtcMidnight: 00:00 UTC hôm sau (= 9:00 Tokyo)", () => {
    expect(new Date(nextUtcMidnight(Date.UTC(2026, 11, 15, 23, 59))).toISOString()).toBe(
      "2026-12-16T00:00:00.000Z",
    );
    expect(new Date(nextUtcMidnight(Date.UTC(2026, 11, 31, 0, 0))).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});
