import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createGroqChat,
  DEFAULT_MAX_COMPLETION_TOKENS,
  GROQ_CHAT_URL,
  GroqError,
  parseGroqDuration,
  resetGroqRateState,
  stripThinking,
  waitForTokens,
} from "@/server/ai/groq";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const OK_BODY = { choices: [{ message: { content: "Xong" }, finish_reason: "stop" }] };

beforeEach(() => resetGroqRateState());

describe("D24: client Groq", () => {
  it("gửi đúng model, key, tools và đọc tool_calls", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                { id: "c1", type: "function", function: { name: "get_overview", arguments: "{}" } },
                { id: 42, function: { name: "bad" } },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      }),
    );
    const chat = createGroqChat({
      apiKey: "test-key",
      model: "qwen/qwen3.8-27b",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const res = await chat({
      messages: [{ role: "user", content: "hi" }],
      tools: [
        {
          type: "function",
          function: { name: "get_overview", description: "x", parameters: { type: "object" } },
        },
      ],
    });
    expect(res.toolCalls).toEqual([
      { id: "c1", type: "function", function: { name: "get_overview", arguments: "{}" } },
    ]);
    expect(res.finishReason).toBe("tool_calls");

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(GROQ_CHAT_URL);
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer test-key");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      model: "qwen/qwen3.8-27b",
      tool_choice: "auto",
      reasoning_format: "hidden",
    });
    expect(body.tools).toHaveLength(1);
    // D24a: gói miễn phí giới hạn 1.000 token đầu ra/phút.
    expect(body.max_completion_tokens).toBe(DEFAULT_MAX_COMPLETION_TOKENS);
    expect(DEFAULT_MAX_COMPLETION_TOKENS).toBeLessThanOrEqual(1_000);
  });

  it("max_completion_tokens cấu hình được, ghi đè được theo request", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(OK_BODY));
    const chat = createGroqChat({
      apiKey: "k",
      model: "m",
      maxCompletionTokens: 2_000,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    await chat({ messages: [] });
    await chat({ messages: [], maxCompletionTokens: 300 });
    const bodies = fetchImpl.mock.calls.map((c) =>
      JSON.parse(String((c as unknown as [string, RequestInit])[1].body)),
    );
    expect(bodies.map((b) => b.max_completion_tokens)).toEqual([2_000, 300]);
  });

  it("không gửi tools khi không có công cụ; bỏ phần <think>", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        choices: [{ message: { content: "<think>nháp</think>\nKết quả" }, finish_reason: "stop" }],
      }),
    );
    const chat = createGroqChat({
      apiKey: "k",
      model: "m",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const res = await chat({ messages: [{ role: "user", content: "hi" }] });
    expect(res).toEqual({ content: "Kết quả", toolCalls: [], finishReason: "stop" });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).not.toHaveProperty("tools");
    expect(body).not.toHaveProperty("tool_choice");
  });

  it("lỗi HTTP → GroqError có status, không lộ key", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: "Rate limit reached" } }, 429),
    );
    const chat = createGroqChat({
      apiKey: "test-secret-key",
      model: "m",
      maxWaitMs: 0,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const error = await chat({ messages: [] }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GroqError);
    expect((error as GroqError).status).toBe(429);
    expect((error as GroqError).message).toContain("Rate limit");
    expect((error as GroqError).message).not.toContain("test-secret-key");
  });

  it("lỗi mạng → GroqError status null", async () => {
    const chat = createGroqChat({
      apiKey: "k",
      model: "m",
      fetchImpl: (async () => {
        throw new TypeError("fetch failed");
      }) as unknown as typeof fetch,
    });
    await expect(chat({ messages: [] })).rejects.toMatchObject({ status: null });
  });

  it("D24a: reasoning_effort mặc định low, cấu hình được, ghi đè theo request", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(OK_BODY));
    const efforts = async (option?: "none" | "high") => {
      fetchImpl.mockClear();
      const chat = createGroqChat({
        apiKey: "k",
        model: "m",
        ...(option ? { reasoningEffort: option } : {}),
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      await chat({ messages: [] });
      await chat({ messages: [], reasoningEffort: "none" });
      return fetchImpl.mock.calls.map(
        (c) => JSON.parse(String((c as unknown as [string, RequestInit])[1].body)).reasoning_effort,
      );
    };
    expect(await efforts()).toEqual(["low", "none"]);
    expect(await efforts("high")).toEqual(["high", "none"]);
  });

  it("D24a: 429 → chờ theo retry-after rồi thử lại", async () => {
    const responses = [
      jsonResponse({ error: { message: "Rate limit reached" } }, 429, { "retry-after": "7" }),
      jsonResponse(OK_BODY),
    ];
    const fetchImpl = vi.fn(async () => responses.shift()!);
    const sleeps: number[] = [];
    const chat = createGroqChat({
      apiKey: "k",
      model: "m",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    expect(await chat({ messages: [] })).toMatchObject({ content: "Xong" });
    expect(sleeps).toEqual([7_000]);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("D24a: chờ quá trần (maxWaitMs) hoặc quá deadline → báo 429 kèm số giây cần chờ", async () => {
    const limited = () =>
      jsonResponse({ error: { message: "Rate limit reached" } }, 429, { "retry-after": "40" });
    const sleeps: number[] = [];
    const overCap = createGroqChat({
      apiKey: "k",
      model: "m",
      maxWaitMs: 30_000,
      fetchImpl: (async () => limited()) as unknown as typeof fetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    const error = await overCap({ messages: [] }).catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 429, retryAfterSeconds: 40 });
    expect(sleeps).toEqual([]);

    let now = 1_000_000;
    const overDeadline = createGroqChat({
      apiKey: "k",
      model: "m",
      maxWaitMs: 120_000,
      deadline: now + 30_000,
      now: () => now,
      fetchImpl: (async () => limited()) as unknown as typeof fetch,
      sleep: async (ms) => {
        now += ms;
      },
    });
    await expect(overDeadline({ messages: [] })).rejects.toMatchObject({ status: 429 });
  });

  it("D24a: tổng thời gian chờ có trần cho cả lượt hỏi", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: { message: "slow down" } }, 429, { "retry-after": "20" }),
    );
    const sleeps: number[] = [];
    const chat = createGroqChat({
      apiKey: "k",
      model: "m",
      maxWaitMs: 50_000,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async (ms) => void sleeps.push(ms),
    });
    await expect(chat({ messages: [] })).rejects.toMatchObject({ status: 429 });
    expect(sleeps).toEqual([20_000, 20_000]);
  });

  it("D24a: chờ trước khi gửi nếu request chắc chắn vượt phần token còn lại trong phút", async () => {
    let now = 5_000_000;
    const fetchImpl = vi.fn(async () =>
      jsonResponse(OK_BODY, 200, {
        "x-ratelimit-limit-tokens": "8000",
        "x-ratelimit-remaining-tokens": "1000",
        "x-ratelimit-reset-tokens": "52.5s",
      }),
    );
    const sleeps: number[] = [];
    const chat = createGroqChat({
      apiKey: "k",
      model: "m-preflight",
      now: () => now,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
        now += ms;
      },
    });
    await chat({ messages: [], estimatedInputTokens: 3_000 });
    expect(sleeps).toEqual([]);
    // Còn 1.000, cần 3.000 → hồi 2.000/8.000 token/phút ≈ 15 giây (+0,5 giây dư).
    await chat({ messages: [], estimatedInputTokens: 3_000 });
    expect(sleeps).toEqual([15_500]);
    // Đủ token thì không chờ.
    await chat({ messages: [], estimatedInputTokens: 500 });
    expect(sleeps).toHaveLength(1);
  });

  it("parseGroqDuration / waitForTokens", () => {
    expect(parseGroqDuration("7.66s")).toBe(7_660);
    expect(parseGroqDuration("1m2.5s")).toBe(62_500);
    expect(parseGroqDuration("120ms")).toBe(120);
    expect(parseGroqDuration("2h3m")).toBe(7_380_000);
    expect(parseGroqDuration("3")).toBe(3_000);
    expect(parseGroqDuration("abc")).toBeNull();
    expect(parseGroqDuration(null)).toBeNull();
    const w = { limit: null, remaining: 100, resetAt: 10_000 };
    expect(waitForTokens(w, 50, 0)).toBe(0);
    expect(waitForTokens(w, 500, 0)).toBe(10_000);
    expect(waitForTokens(w, 500, 20_000)).toBe(0);
  });

  it("stripThinking", () => {
    expect(stripThinking("<think>a\nb</think>  xin chào ")).toBe("xin chào");
    expect(stripThinking("không có")).toBe("không có");
  });
});
