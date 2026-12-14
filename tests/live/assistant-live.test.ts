/**
 * Kiểm thử SỐNG trợ lý AI với Groq thật (tùy chọn, tốn quota). Chỉ chạy khi LIVE_GROQ=1:
 *   LIVE_GROQ=1 LIVE_RECEIPT=/đường/dẫn/hoa-don.jpg LIVE_OUT=/tmp/ket-qua.json pnpm vitest run tests/live
 * Đọc GROQ_API_KEY / GROQ_MODEL từ .env.local. Dữ liệu là fixture hư cấu trên DB tạm.
 * Mục đích: đo token/thời gian thật và đọc chất lượng câu trả lời khi đổi model hoặc gói.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import type * as GroqModule from "@/server/ai/groq";

const LIVE = process.env.LIVE_GROQ === "1";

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
  status: number;
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  remainingTokens?: string | null;
  error?: string;
  ms: number;
}

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  env: {} as Record<string, string>,
  calls: [] as CallLog[],
  waits: [] as { ms: number; reason: string }[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({
    GROQ_API_KEY: state.env.GROQ_API_KEY,
    GROQ_MODEL: state.env.GROQ_MODEL || "qwen/qwen3.8-27b",
    GROQ_INPUT_TOKEN_BUDGET: Number(state.env.GROQ_INPUT_TOKEN_BUDGET || 6000),
    GROQ_MAX_COMPLETION_TOKENS: Number(state.env.GROQ_MAX_COMPLETION_TOKENS || 900),
    GROQ_MAX_WAIT_SECONDS: Number(state.env.GROQ_MAX_WAIT_SECONDS || 60),
    GROQ_REASONING_EFFORT: state.env.GROQ_REASONING_EFFORT || "low",
  }),
}));
vi.mock("@/server/ai/groq", async (importOriginal) => {
  const actual = await importOriginal<typeof GroqModule>();
  const recordingFetch: typeof fetch = async (input, init) => {
    const started = Date.now();
    const res = await fetch(input, init);
    const clone = res.clone();
    const json = (await clone.json().catch(() => ({}))) as {
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
      };
      error?: { message?: string };
    };
    state.calls.push({
      status: res.status,
      promptTokens: json.usage?.prompt_tokens,
      completionTokens: json.usage?.completion_tokens,
      reasoningTokens: json.usage?.completion_tokens_details?.reasoning_tokens,
      remainingTokens: res.headers.get("x-ratelimit-remaining-tokens"),
      error: json.error?.message?.slice(0, 240),
      ms: Date.now() - started,
    });
    return res;
  };
  return {
    ...actual,
    createGroqChat: vi.fn((options: GroqModule.GroqChatOptions) =>
      actual.createGroqChat({
        ...options,
        fetchImpl: recordingFetch,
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
      const record = {
        id: item.id,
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
