import { describe, expect, it, vi } from "vitest";
import { createGroqChat, GROQ_CHAT_URL, GroqError, stripThinking } from "@/server/ai/groq";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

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

  it("stripThinking", () => {
    expect(stripThinking("<think>a\nb</think>  xin chào ")).toBe("xin chào");
    expect(stripThinking("không có")).toBe("không có");
  });
});
