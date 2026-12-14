/**
 * Kiểm thử SỐNG trợ lý AI với nhà cung cấp thật (tùy chọn, tốn quota). Chỉ chạy khi LIVE_AI=1 (hoặc LIVE_GROQ=1 như cũ):
 *   LIVE_AI=1 LIVE_RECEIPT=/đường/dẫn/hoa-don.jpg LIVE_OUT=/tmp/ket-qua.json pnpm vitest run tests/live
 * Đọc AI_PROVIDER, GROQ_* và CLOUDFLARE_* (D24b) từ .env.local, chọn nhà cung cấp như app. Với
 * Workers AI in thêm neurons ước tính mỗi request và cả câu. Dữ liệu là fixture hư cấu trên DB tạm.
 * Mục đích: đo token/thời gian thật và đọc chất lượng câu trả lời khi đổi model hoặc gói.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import type * as CloudflareModule from "@/server/ai/cloudflare";
import type * as GroqModule from "@/server/ai/groq";

const LIVE = process.env.LIVE_AI === "1" || process.env.LIVE_GROQ === "1";

function readEnvLocal(): Record<string, string> {
  if (!existsSync(".env.local")) return {};
  return Object.fromEntries(
    readFileSync(".env.local", "utf8")
      .split("\n")
      .filter((l) => /^[A-Z_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
  );
}

interface CallLog {
  provider: string;
  status: number;
  promptTokens?: number;
  cachedTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  /** D24b: neurons Cloudflare trả về (`usage.neurons`, không có thì header `cf-ai-neurons`). */
  neurons?: number;
  /** D24b: neurons ước tính theo bảng giá qwen3.8-27b (đối chiếu với số Cloudflare trả). */
  neuronsEstimate?: number;
  remainingTokens?: string | null;
  error?: string;
  ms: number;
}

const state = vi.hoisted(() => {
  const s = {
    db: null as unknown as Db,
    env: {} as Record<string, string>,
    calls: [] as CallLog[],
    waits: [] as { ms: number; reason: string }[],
    /** Bọc fetch thật: ghi usage/giới hạn của mỗi request (Groq hoặc Workers AI). */
    recordingFetch: null as unknown as (provider: string) => typeof fetch,
  };
  s.recordingFetch = (provider) => async (input, init) => {
    const started = Date.now();
    const res = await fetch(input, init);
    const json = (await res
      .clone()
      .json()
      .catch(() => ({}))) as {
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
        neurons?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      };
      error?: { message?: string } | string;
      errors?: { code?: number; message?: string }[];
    };
    const err =
      typeof json.error === "string"
        ? json.error
        : (json.error?.message ??
          (json.errors?.[0] ? `${json.errors[0].code}: ${json.errors[0].message}` : undefined));
    s.calls.push({
      provider,
      status: res.status,
      promptTokens: json.usage?.prompt_tokens,
      cachedTokens: json.usage?.prompt_tokens_details?.cached_tokens,
      completionTokens: json.usage?.completion_tokens,
      reasoningTokens: json.usage?.completion_tokens_details?.reasoning_tokens,
      neurons:
        json.usage?.neurons ??
        (res.headers.get("cf-ai-neurons") ? Number(res.headers.get("cf-ai-neurons")) : undefined),
      remainingTokens: res.headers.get("x-ratelimit-remaining-tokens"),
      error: err?.slice(0, 240),
      ms: Date.now() - started,
    });
    return res;
  };
  return s;
});

const num = (v: string | undefined) => (v ? Number(v) : undefined);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({
    AI_PROVIDER: state.env.AI_PROVIDER || undefined,
    GROQ_API_KEY: state.env.GROQ_API_KEY,
    GROQ_MODEL: state.env.GROQ_MODEL || "qwen/qwen3.8-27b",
    CLOUDFLARE_ACCOUNT_ID: state.env.CLOUDFLARE_ACCOUNT_ID,
    CLOUDFLARE_AI_API_TOKEN: state.env.CLOUDFLARE_AI_API_TOKEN,
    CLOUDFLARE_AI_MODEL: state.env.CLOUDFLARE_AI_MODEL || "@cf/qwen/qwen3.8-27b",
    AI_INPUT_TOKEN_BUDGET: num(state.env.AI_INPUT_TOKEN_BUDGET),
    AI_MAX_COMPLETION_TOKENS: num(state.env.AI_MAX_COMPLETION_TOKENS),
    AI_MAX_WAIT_SECONDS: num(state.env.AI_MAX_WAIT_SECONDS),
    AI_REASONING_EFFORT: state.env.AI_REASONING_EFFORT || undefined,
    GROQ_INPUT_TOKEN_BUDGET: Number(state.env.GROQ_INPUT_TOKEN_BUDGET || 6000),
    GROQ_MAX_COMPLETION_TOKENS: Number(state.env.GROQ_MAX_COMPLETION_TOKENS || 900),
    GROQ_MAX_WAIT_SECONDS: Number(state.env.GROQ_MAX_WAIT_SECONDS || 60),
    GROQ_REASONING_EFFORT: state.env.GROQ_REASONING_EFFORT || "low",
  }),
}));
vi.mock("@/server/ai/groq", async (importOriginal) => {
  const actual = await importOriginal<typeof GroqModule>();
  return {
    ...actual,
    createGroqChat: vi.fn((options: GroqModule.GroqChatOptions) =>
      actual.createGroqChat({
        ...options,
        fetchImpl: state.recordingFetch("groq"),
        onWait: (ms, reason) => state.waits.push({ ms, reason }),
      }),
    ),
  };
});
vi.mock("@/server/ai/cloudflare", async (importOriginal) => {
  const actual = await importOriginal<typeof CloudflareModule>();
  return {
    ...actual,
    createCloudflareChat: vi.fn((options: CloudflareModule.CloudflareChatOptions) =>
      actual.createCloudflareChat({
        ...options,
        fetchImpl: state.recordingFetch("cloudflare"),
        onWait: (ms, reason) => state.waits.push({ ms, reason }),
      }),
    ),
  };
});
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});

import { askAssistant } from "@/server/actions/assistant";
import { estimateNeurons } from "@/server/ai/cloudflare";

const TODAY = "2026-12-13";
let t: TestDb;
const results: unknown[] = [];

const QUESTIONS: { id: string; q: string; image?: boolean }[] = [
  { id: "an-ngoai", q: "Tháng này mình tiêu ăn ngoài bao nhiêu rồi? So với tháng trước thế nào?" },
  { id: "con-tieu", q: "Từ giờ đến kỳ lương mình còn tiêu được bao nhiêu?" },
  { id: "them-gd", q: "Ghi giúp mình: hôm nay ăn trưa ở quán cơm ¥980, trả tiền mặt." },
  { id: "chuyen-han-muc", q: "Chuyển ¥3.000 hạn mức từ Mua sắm sang Ăn ngoài cho kỳ này." },
  { id: "huong-dan", q: "Làm sao để nhập file CSV sao kê ngân hàng vào app?" },
  { id: "tiet-kiem", q: "Mình muốn mỗi tháng tiết kiệm thêm ¥30.000 thì nên cắt bớt khoản nào?" },
  {
    id: "phan-bo",
    q: "Ngân sách kỳ này nên chia thế nào nếu mình muốn để dành ¥50.000? Lập phương án giúp mình.",
  },
  { id: "muc-tieu", q: "Muốn có ¥1.000.000 sau 12 tháng thì mỗi tháng cần để dành bao nhiêu?" },
  { id: "hoa-don", q: "Đọc hóa đơn này và ghi giúp mình.", image: true },
];

describe.skipIf(!LIVE)("Trợ lý AI với Groq thật", () => {
  beforeAll(async () => {
    state.env = readEnvLocal();
    process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
    t = await createTestDb();
    state.db = t.db;
    await insertFixture(t.db, buildFixture(TODAY));
  });
  afterAll(() => {
    t?.cleanup();
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify(results, null, 2));
  });

  for (const item of QUESTIONS) {
    it(item.id, { timeout: 240_000 }, async () => {
      state.calls = [];
      state.waits = [];
      const image =
        item.image && process.env.LIVE_RECEIPT
          ? `data:image/jpeg;base64,${readFileSync(process.env.LIVE_RECEIPT).toString("base64")}`
          : undefined;
      const started = Date.now();
      const res = await askAssistant({
        messages: [{ role: "user", content: item.q }],
        ...(image ? { image } : {}),
      });
      for (const c of state.calls) {
        if (c.provider === "cloudflare" && c.promptTokens !== undefined) {
          c.neuronsEstimate = estimateNeurons({
            promptTokens: c.promptTokens,
            completionTokens: c.completionTokens ?? 0,
            cachedTokens: c.cachedTokens ?? 0,
          });
        }
      }
      const sum = (key: "neurons" | "neuronsEstimate") =>
        state.calls.some((c) => c[key] !== undefined)
          ? Math.round(state.calls.reduce((n, c) => n + (c[key] ?? 0), 0) * 10) / 10
          : undefined;
      const neurons = sum("neurons");
      const neuronsEstimate = sum("neuronsEstimate");
      const record = {
        id: item.id,
        provider: state.calls[0]?.provider,
        neurons,
        neuronsEstimate,
        question: item.q,
        seconds: Math.round((Date.now() - started) / 100) / 10,
        ok: res.ok,
        error: res.ok ? undefined : res.error,
        message: res.ok ? res.data.message : undefined,
        proposals: res.ok
          ? res.data.proposals.map((p) => ({ kind: p.kind, title: p.title, input: p.input }))
          : undefined,
        toolsUsed: res.ok ? res.data.toolsUsed : undefined,
        calls: state.calls,
        waits: state.waits,
      };
      results.push(record);
      console.log(JSON.stringify(record, null, 2));
      expect(record).toBeTruthy();
    });
  }
});
