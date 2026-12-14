/**
 * D24: trợ lý AI chạy với query/action thật trên DB đã migrate + fixture; Groq được thay bằng
 * kịch bản cố định. Kiểm: cổng chủ sở hữu, công cụ đọc, đề xuất (không ghi), xác nhận (ghi qua
 * action có sẵn, idempotent), sửa giao dịch, hạn mức ngân sách, lỗi đối số được trả lại cho AI.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import type * as GroqModule from "@/server/ai/groq";

type ChatCompletionFn = GroqModule.ChatCompletionFn;
type ChatCompletionRequest = GroqModule.ChatCompletionRequest;
type ChatCompletionResult = GroqModule.ChatCompletionResult;

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  getDbCalls: 0,
  groqKey: "test-groq-key" as string | undefined,
  script: [] as ChatCompletionResult[],
  requests: [] as ChatCompletionRequest[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({
  getDb: vi.fn(async () => {
    state.getDbCalls += 1;
    return state.db;
  }),
}));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({ GROQ_API_KEY: state.groqKey, GROQ_MODEL: "test-model" }),
}));
vi.mock("@/server/ai/groq", async (importOriginal) => {
  const actual = await importOriginal<typeof GroqModule>();
  const chat: ChatCompletionFn = async (request) => {
    state.requests.push(structuredClone(request));
    const next = state.script.shift();
    if (!next) throw new Error("kịch bản Groq đã hết");
    return next;
  };
  return { ...actual, createGroqChat: vi.fn(() => chat) };
});
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => {
      if (!state.authorized) throw new Error("NEXT_REDIRECT:/login");
      return session;
    }),
    requireOwnerForAction: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" } },
    ),
    requireOwnerForRoute: vi.fn(),
  };
});

import { askAssistant, executeAssistantProposal } from "@/server/actions/assistant";
import { getBudgetPeriod } from "@/server/queries/budget";
import { listTransactions, getTransaction } from "@/server/queries/transactions";

const TODAY = "2026-12-13";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

function call(id: string, name: string, args: unknown) {
  return { id, type: "function" as const, function: { name, arguments: JSON.stringify(args) } };
}
function toolTurn(...calls: ReturnType<typeof call>[]): ChatCompletionResult {
  return { content: null, toolCalls: calls, finishReason: "tool_calls" };
}
function textTurn(content: string): ChatCompletionResult {
  return { content, toolCalls: [], finishReason: "stop" };
}
function toolResult(request: ChatCompletionRequest | undefined, id: string): unknown {
  const msg = request?.messages.find((m) => m.role === "tool" && m.tool_call_id === id);
  return msg && msg.role === "tool" ? JSON.parse(msg.content) : undefined;
}

beforeAll(() => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
});
afterAll(() => {
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});
beforeEach(async () => {
  t = await createTestDb();
  state.db = t.db;
  state.authorized = true;
  state.getDbCalls = 0;
  state.groqKey = "test-groq-key";
  state.script = [];
  state.requests = [];
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

const ask = (content: string, image?: string) =>
  askAssistant({ messages: [{ role: "user", content }], ...(image ? { image } : {}) });

describe("D24: cổng và cấu hình", () => {
  it("chưa đăng nhập → UNAUTHORIZED, không đọc DB, không gọi Groq", async () => {
    state.authorized = false;
    expect(await ask("chào")).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(
      await executeAssistantProposal({
        kind: "deleteTransaction",
        input: { id: "x" },
        idempotencyKey: crypto.randomUUID(),
      }),
    ).toMatchObject({ ok: false, error: { code: "UNAUTHORIZED" } });
    expect(state.getDbCalls).toBe(0);
    expect(state.requests).toHaveLength(0);
  });

  it("thiếu GROQ_API_KEY → NOT_IMPLEMENTED", async () => {
    state.groqKey = undefined;
    expect(await ask("chào")).toMatchObject({ ok: false, error: { code: "NOT_IMPLEMENTED" } });
  });

  it("input sai (tin cuối không phải người dùng, ảnh không phải data URL) → VALIDATION", async () => {
    expect(await askAssistant({ messages: [{ role: "assistant", content: "x" }] })).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
    expect(await ask("x", "https://example.com/a.png")).toMatchObject({
      ok: false,
      error: { code: "VALIDATION" },
    });
  });
});

describe("D24: hỏi đáp dùng dữ liệu thật", () => {
  it("công cụ đọc chạy bằng query thật; system prompt có id tham chiếu", async () => {
    state.script = [
      toolTurn(call("c1", "list_transactions", { categoryId: FX.categories.dining })),
      textTurn("Kỳ này bạn chi cho ăn uống như sau…"),
    ];
    const res = await ask("Kỳ này mình ăn uống hết bao nhiêu?");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data).toMatchObject({ proposals: [], toolsUsed: ["list_transactions"] });

    const system = state.requests[0]?.messages[0];
    expect(system?.role).toBe("system");
    expect(String(system?.content)).toContain(FX.categories.dining);
    expect(String(system?.content)).toContain(FX.accounts.cash);
    expect(state.requests[0]?.tools?.length).toBeGreaterThan(20);

    const listed = toolResult(state.requests[1], "c1") as { items: { splits: unknown[] }[] };
    const direct = await listTransactions({ categoryId: FX.categories.dining, pageSize: 50 });
    expect(listed.items).toHaveLength(direct.items.length);
    // Vòng cuối không gửi tools nếu model đã trả lời; ở đây model trả lời ngay vòng 2.
    expect(state.requests).toHaveLength(2);
  });

  it("ảnh hóa đơn được gửi kèm tin nhắn cuối dạng image_url", async () => {
    state.script = [textTurn("Mình thấy hóa đơn…")];
    const image = "data:image/jpeg;base64,/9j/AAAA";
    expect((await ask("", image)).ok).toBe(true);
    const last = state.requests[0]?.messages.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.content).toEqual([
      { type: "text", text: "Đọc hóa đơn này và ghi giúp mình." },
      { type: "image_url", image_url: { url: image } },
    ]);
  });
});

describe("D24: đề xuất chỉ ghi khi xác nhận", () => {
  it("hóa đơn → đề xuất chi tách danh mục; chưa xác nhận thì DB không đổi; xác nhận ghi một lần", async () => {
    const receipt = {
      type: "expense",
      date: "2026-12-12",
      accountId: FX.accounts.cash,
      amount: 1_280,
      merchant: "Lawson Shibuya",
      splits: [
        { categoryId: FX.categories.dining, amount: 880, note: "Bento" },
        { categoryId: FX.categories.groceries, amount: 400 },
      ],
    };
    state.script = [
      toolTurn(call("c1", "propose_create_transaction", receipt)),
      textTurn("Mình đã chuẩn bị đề xuất, bạn bấm Xác nhận nhé."),
    ];
    const res = await ask("Ghi hóa đơn Lawson giúp mình");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [proposal] = res.data.proposals;
    expect(proposal).toMatchObject({ kind: "createTransaction" });
    expect(proposal?.title).toContain("Lawson Shibuya");
    expect(proposal?.details.join("\n")).toMatch(/Bento/);
    expect(proposal?.input).not.toHaveProperty("idempotencyKey");
    expect(toolResult(state.requests[1], "c1")).toMatchObject({ status: "proposed" });

    const before = await listTransactions({ q: "Lawson Shibuya" });
    expect(before.items).toHaveLength(0);

    const idempotencyKey = crypto.randomUUID();
    const exec = { kind: proposal!.kind, input: proposal!.input, idempotencyKey };
    expect(await executeAssistantProposal(exec)).toMatchObject({
      ok: true,
      data: { kind: "createTransaction", href: "/giao-dich" },
    });
    // Bấm lại (mạng chập chờn) với cùng khóa: không ghi trùng.
    expect((await executeAssistantProposal(exec)).ok).toBe(true);

    const after = await listTransactions({ q: "Lawson Shibuya" });
    expect(after.items).toHaveLength(1);
    expect(after.items[0]?.splits.map((s) => [s.category.id, s.amount])).toEqual([
      [FX.categories.dining, 880],
      [FX.categories.groceries, 400],
    ]);
  });

  it("đối số sai được trả lại cho AI (không tạo đề xuất), AI sửa rồi đề xuất lại", async () => {
    state.script = [
      toolTurn(
        call("bad1", "propose_create_transaction", {
          type: "expense",
          accountId: "acc_khong_co",
          amount: 500,
          categoryId: FX.categories.dining,
        }),
        call("bad2", "propose_create_transaction", {
          type: "expense",
          accountId: FX.accounts.cash,
          amount: 500,
          splits: [{ categoryId: FX.categories.dining, amount: 400 }],
        }),
        call("bad3", "khong_ton_tai", {}),
      ),
      toolTurn(
        call("ok1", "propose_create_transaction", {
          type: "expense",
          accountId: FX.accounts.cash,
          amount: 500,
          categoryId: FX.categories.dining,
        }),
      ),
      textTurn("Xong đề xuất."),
    ];
    const res = await ask("ghi 500 ăn uống");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.proposals).toHaveLength(1);
    expect(toolResult(state.requests[1], "bad1")).toMatchObject({
      error: expect.stringContaining("accountId"),
    });
    expect(toolResult(state.requests[1], "bad2")).toMatchObject({
      error: expect.stringContaining("Tổng các dòng tách"),
    });
    expect(toolResult(state.requests[1], "bad3")).toMatchObject({
      error: expect.stringContaining("khong_ton_tai"),
    });
  });

  it("sửa giao dịch có sẵn: đổi danh mục, giữ id dòng tách, có kiểm phiên bản", async () => {
    const list = await listTransactions({ type: "expense", pageSize: 200 });
    const target = list.items.find(
      (x) => x.splits.length === 1 && !x.feeOfTransactionId && !x.inClosedPeriod,
    );
    expect(target).toBeDefined();
    const newCategory =
      target!.splits[0]!.category.id === FX.categories.shopping
        ? FX.categories.dining
        : FX.categories.shopping;
    state.script = [
      toolTurn(
        call("c1", "propose_update_transaction", { id: target!.id, categoryId: newCategory }),
      ),
      textTurn("Đã chuẩn bị đề xuất sửa."),
    ];
    const res = await ask("đổi danh mục giao dịch đó");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [proposal] = res.data.proposals;
    expect(proposal?.input).toMatchObject({ id: target!.id, expectedUpdatedAt: target!.updatedAt });

    const done = await executeAssistantProposal({
      kind: proposal!.kind,
      input: proposal!.input,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(done.ok).toBe(true);
    const updated = await getTransaction(target!.id);
    expect(updated?.splits).toHaveLength(1);
    expect(updated?.splits[0]?.category.id).toBe(newCategory);
    expect(updated?.amount).toBe(target!.amount);
  });

  it("đặt hạn mức ngân sách kỳ hiện tại", async () => {
    state.script = [
      toolTurn(
        call("c1", "propose_set_budget_limits", {
          items: [{ categoryId: FX.categories.dining, amount: 45_000 }],
        }),
      ),
      textTurn("Đề xuất đặt hạn mức."),
    ];
    const res = await ask("đặt ngân sách ăn uống 45000");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [proposal] = res.data.proposals;
    expect(proposal).toMatchObject({ kind: "setBaseAllocations" });
    const done = await executeAssistantProposal({
      kind: proposal!.kind,
      input: proposal!.input,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(done.ok).toBe(true);
    const budget = await getBudgetPeriod({});
    const line = budget.lines.find((l) => l.category.id === FX.categories.dining);
    expect(line?.base).toBe(45_000);
  });

  it("vượt số vòng công cụ: lượt cuối gọi không kèm tools để buộc trả lời", async () => {
    const loop = toolTurn(call("x", "get_accounts", {}));
    state.script = [loop, loop, loop, loop, loop, loop, textTurn("Tóm lại…")];
    const res = await ask("vòng lặp");
    expect(res).toMatchObject({ ok: true, data: { message: "Tóm lại…" } });
    expect(state.requests.at(-1)?.tools).toBeUndefined();
  });
});
