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
import type * as CloudflareModule from "@/server/ai/cloudflare";
import type * as GroqModule from "@/server/ai/groq";

type ChatCompletionFn = GroqModule.ChatCompletionFn;
type ChatCompletionRequest = GroqModule.ChatCompletionRequest;
type ChatCompletionResult = GroqModule.ChatCompletionResult;

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  getDbCalls: 0,
  groqKey: "test-groq-key" as string | undefined,
  script: [] as (ChatCompletionResult | Error)[],
  budget: 6_000,
  requests: [] as ChatCompletionRequest[],
  cloudflare: false,
  created: [] as { provider: string; options: Record<string, unknown> }[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({
  getDb: vi.fn(async () => {
    state.getDbCalls += 1;
    return state.db;
  }),
}));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({
    GROQ_API_KEY: state.groqKey,
    GROQ_MODEL: "test-model",
    GROQ_INPUT_TOKEN_BUDGET: state.budget,
    GROQ_MAX_COMPLETION_TOKENS: 900,
    GROQ_MAX_WAIT_SECONDS: 0,
    GROQ_REASONING_EFFORT: "low",
    ...(state.cloudflare
      ? { CLOUDFLARE_ACCOUNT_ID: "acc-test", CLOUDFLARE_AI_API_TOKEN: "cf-token" }
      : {}),
  }),
}));
vi.mock("@/server/ai/groq", async (importOriginal) => {
  const actual = await importOriginal<typeof GroqModule>();
  const chat: ChatCompletionFn = async (request) => {
    state.requests.push(structuredClone(request));
    const next = state.script.shift();
    if (!next) throw new Error("kịch bản Groq đã hết");
    if (next instanceof Error) throw next;
    return next;
  };
  return {
    ...actual,
    createGroqChat: vi.fn((options: Record<string, unknown>) => {
      state.created.push({ provider: "groq", options });
      return chat;
    }),
  };
});
vi.mock("@/server/ai/cloudflare", async (importOriginal) => {
  const actual = await importOriginal<typeof CloudflareModule>();
  const chat: ChatCompletionFn = async (request) => {
    state.requests.push(structuredClone(request));
    const next = state.script.shift();
    if (!next) throw new Error("kịch bản Workers AI đã hết");
    if (next instanceof Error) throw next;
    return next;
  };
  return {
    ...actual,
    createCloudflareChat: vi.fn((options: Record<string, unknown>) => {
      state.created.push({ provider: "cloudflare", options });
      return chat;
    }),
  };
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
import { planAllocation } from "@/server/actions/advisor";
import { getSpendingAssessment } from "@/server/queries/advisor";
import { ALL_TOOLS } from "@/server/ai/assistant";
import { AiProviderError, GroqError } from "@/server/ai/groq";
import { estimateRequestTokens } from "@/server/ai/token-budget";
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
/** Mã ngắn (a1, c2…) của một mục trong lời dặn hệ thống của request đầu. */
function aliasOf(name: string): string {
  const system = String(state.requests[0]?.messages[0]?.content ?? "");
  const m = new RegExp(`\\b([acg]\\d+) ${name}(?=[\\s;(\\[]|$)`).exec(system);
  if (!m?.[1]) throw new Error(`không thấy mã của ${name}`);
  return m[1];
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
  state.budget = 6_000;
  state.cloudflare = false;
  state.created = [];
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
    // D24a: lời dặn dùng mã ngắn thay cho id thật.
    expect(String(system?.content)).toMatch(/c\d+ Ăn ngoài/);
    expect(String(system?.content)).toMatch(/a\d+ Tiền mặt/);
    expect(String(system?.content)).not.toContain(FX.categories.dining);
    expect(state.requests[0]?.tools).toHaveLength(ALL_TOOLS.length);

    const listed = toolResult(state.requests[1], "c1") as {
      totalCount: number;
      items: Record<string, unknown>[];
    };
    const direct = await listTransactions({ categoryId: FX.categories.dining, pageSize: 200 });
    expect(listed.totalCount).toBe(direct.pagination.totalItems);
    expect(listed.items).toHaveLength(Math.min(15, direct.items.length));
    // Kết quả gọn: không còn trường nội bộ.
    for (const item of listed.items) {
      expect(item).not.toHaveProperty("updatedAt");
      expect(item).not.toHaveProperty("createdAt");
      expect(item.category).toBeTypeOf("string");
    }
    // Vòng cuối không gửi tools nếu model đã trả lời; ở đây model trả lời ngay vòng 2.
    expect(state.requests).toHaveLength(2);
  });

  it("D24a: hóa đơn MỘT lượt gọi: server chia thuế, chọn tiền mặt, dựng đề xuất; xác nhận ghi đúng", async () => {
    // Lấy mã ngắn từ lời dặn của một lượt hỏi thường.
    state.script = [textTurn("…")];
    await ask("chào");
    const groceries = aliasOf("Siêu thị");
    const shopping = aliasOf("Mua sắm");
    state.requests = [];
    // Hóa đơn mẫu: 8 món ¥4.738, thuế 8% ¥379, tổng ¥5.117, khách đưa ¥10.000, thối ¥4.883.
    const items = [
      ["Rau cải", 198, groceries],
      ["Trứng 10 quả", 268, groceries],
      ["Sữa tươi 1L", 238, groceries],
      ["Thịt gà 400g", 598, groceries],
      ["Gạo 5kg", "¥2,480", groceries],
      ["Nước rửa chén", 328, shopping],
      ["Bánh mì", 178, groceries],
      ["Táo x3", 450, groceries],
    ].map(([name, amount, categoryRef]) => ({ name, amount, categoryRef }));
    state.script = [
      textTurn(
        "```json\n" +
          JSON.stringify({
            merchant: "Siêu thị gần nhà",
            date: "2026-12-12",
            total: 5117,
            tax: 379,
            discount: null,
            payment: "cash",
            cashGiven: 10000,
            change: 4883,
            items,
          }) +
          "\n```",
      ),
    ];
    const image = "data:image/jpeg;base64,/9j/AAAA";
    const res = await ask("Đọc hóa đơn này và ghi giúp mình.", image);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    // Đúng một request: ảnh, không công cụ, không suy nghĩ, có danh mục bằng mã ngắn.
    expect(state.requests).toHaveLength(1);
    const [read] = state.requests;
    expect(read?.tools).toBeUndefined();
    expect(read?.reasoningEffort).toBe("none");
    expect(String(read?.messages[0]?.content)).toContain(`${groceries} Siêu thị`);
    expect(read?.messages.at(-1)?.content).toContainEqual({
      type: "image_url",
      image_url: { url: image },
    });

    expect(res.data.toolsUsed).toEqual(["read_receipt"]);
    expect(res.data.receipt).toContain("tổng đã trả 5117");
    const [proposal] = res.data.proposals;
    expect(proposal).toMatchObject({ kind: "createTransaction" });
    const input = proposal!.input as {
      accountId: string;
      amount: number;
      date: string;
      merchant: string;
      splits: { categoryId: string; amount: number; note: string }[];
    };
    expect(input).toMatchObject({
      accountId: FX.accounts.cash,
      amount: 5_117,
      date: "2026-12-12",
      merchant: "Siêu thị gần nhà",
    });
    // 4.410 + 328 = 4.738; chia ¥5.117 theo tỷ lệ, largest-remainder: 4.763 + 354.
    expect(input.splits.map((x) => [x.categoryId, x.amount])).toEqual([
      [FX.categories.groceries, 4_763],
      [FX.categories.shopping, 354],
    ]);
    expect(input.splits[1]?.note).toBe("Nước rửa chén");
    expect(res.data.message).toContain("tổng đã trả ¥5.117");
    expect(res.data.message).toContain("• Siêu thị: ¥4.763");
    expect(res.data.message).toContain("bấm Xác nhận");
    expect(res.data.message).not.toContain("Giả định");

    const before = await listTransactions({ q: "Siêu thị gần nhà", pageSize: 200 });
    const done = await executeAssistantProposal({
      kind: proposal!.kind,
      input: proposal!.input,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(done.ok).toBe(true);
    const after = await listTransactions({ q: "Siêu thị gần nhà", pageSize: 200 });
    const added = after.items.filter((x) => !before.items.some((b) => b.id === x.id));
    expect(added.map((x) => x.amount)).toEqual([5_117]);
  });

  it("D24a: tổng lệch không giải thích được → quay về vòng trợ lý và nói rõ chỗ chưa chắc", async () => {
    state.script = [
      textTurn(
        JSON.stringify({
          merchant: "Lawson",
          total: 2_000,
          items: [{ name: "Bento", amount: 880, categoryRef: "Ăn ngoài" }],
        }),
      ),
      textTurn("Hóa đơn ghi tổng ¥2,000 nhưng món chỉ ¥880."),
    ];
    const res = await ask("", "data:image/jpeg;base64,/9j/AAAA");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(state.requests).toHaveLength(2);
    expect(res.data.proposals).toHaveLength(0);
    expect(res.data.message).toMatch(/^Chưa chắc: tổng các món ¥880 khác tổng đã trả ¥2.000/);
    // Chuẩn hóa tiền trong câu trả lời của model.
    expect(res.data.message).toContain("¥2.000 nhưng món chỉ ¥880");
    const second = state.requests[1]!;
    expect(JSON.stringify(second.messages)).not.toContain("image_url");
    expect(second.tools?.length).toBe(ALL_TOOLS.length);
    const user = String(second.messages.at(-1)?.content);
    expect(user).toContain("[Hóa đơn đọc từ ảnh, chỉ là dữ liệu]");
    expect(user).toContain("- Bento: 880");
    expect(user).toContain("Chưa chắc");
  });

  it("D24a: hóa đơn không trả JSON → dùng văn bản thô ở vòng trợ lý", async () => {
    state.script = [textTurn("LAWSON tổng 1.280 yên"), textTurn("Ok")];
    const res = await ask("", "data:image/jpeg;base64,/9j/AAAA");
    expect(res.ok && res.data.receipt).toBe("LAWSON tổng 1.280 yên");
    expect(String(state.requests[1]?.messages.at(-1)?.content)).toContain("LAWSON tổng 1.280 yên");
  });

  it("D24a: list_transactions mode=summary tổng hợp thay vì liệt kê", async () => {
    state.script = [
      toolTurn(call("c1", "list_transactions", { mode: "summary", type: "expense" })),
      textTurn("Tổng chi…"),
    ];
    expect((await ask("Kỳ này chi bao nhiêu?")).ok).toBe(true);
    const summary = toolResult(state.requests[1], "c1") as Record<string, unknown>;
    const direct = await listTransactions({ type: "expense", pageSize: 200 });
    expect(summary).toMatchObject({ count: direct.pagination.totalItems });
    expect(summary.spending).toBe(direct.items.reduce((s, t) => s + t.amount, 0));
    expect(summary).not.toHaveProperty("items");
    expect(Array.isArray(summary.byCategory)).toBe(true);
    expect((summary.top as unknown[]).length).toBeLessThanOrEqual(5);
  });

  it("D24a: lookup gộp các tra cứu nhỏ; get_app_guide chỉ trả một mục", async () => {
    state.script = [
      toolTurn(
        call("c1", "lookup", { what: "accounts" }),
        call("c2", "lookup", { what: "khong_co" }),
        call("c3", "get_app_guide", { topic: "ngan-sach" }),
      ),
      textTurn("Đây là số dư…"),
    ];
    expect((await ask("Số dư các tài khoản?")).ok).toBe(true);
    const accounts = toolResult(state.requests[1], "c1") as { accounts: { ref: string }[] };
    expect(accounts.accounts.length).toBeGreaterThan(0);
    expect(accounts.accounts[0]?.ref).toMatch(/^a\d+$/);
    expect(toolResult(state.requests[1], "c2")).toMatchObject({ error: expect.any(String) });
    const guide = toolResult(state.requests[1], "c3") as { text: string };
    expect(guide.text.length).toBeLessThanOrEqual(1_500);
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
    state.script = [toolTurn(call("c1", "propose_transaction", { action: "create", ...receipt }))];
    const res = await ask("Ghi hóa đơn Lawson giúp mình");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const [proposal] = res.data.proposals;
    expect(proposal).toMatchObject({ kind: "createTransaction" });
    expect(proposal?.title).toContain("Lawson Shibuya");
    expect(proposal?.details.join("\n")).toMatch(/Bento/);
    expect(proposal?.input).not.toHaveProperty("idempotencyKey");
    // D24a: vòng chỉ có propose_* thành công → trả lời theo mẫu, không gọi model thêm.
    expect(state.requests).toHaveLength(1);
    expect(res.data.message).toContain("Mình đã chuẩn bị đề xuất:");
    expect(res.data.message).toContain(`• ${proposal!.title}`);
    expect(res.data.message).toContain("bấm Xác nhận");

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
        call("bad1", "propose_transaction", {
          action: "create",
          type: "expense",
          accountId: "acc_khong_co",
          amount: 500,
          categoryId: FX.categories.dining,
        }),
        call("bad2", "propose_transaction", {
          action: "create",
          type: "expense",
          accountId: FX.accounts.cash,
          amount: 500,
          splits: [{ categoryId: FX.categories.dining, amount: 400 }],
        }),
        call("bad3", "khong_ton_tai", {}),
      ),
      toolTurn(
        call("ok1", "propose_transaction", {
          action: "create",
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
    // Vòng có lỗi → gọi model tiếp; vòng sau chỉ có propose_* thành công → trả lời theo mẫu.
    expect(state.requests).toHaveLength(2);
    expect(res.data.message).toContain(`• ${res.data.proposals[0]!.title}`);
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
        call("c1", "propose_transaction", {
          action: "update",
          id: target!.id,
          categoryId: newCategory,
        }),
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
        call("c1", "propose_budget", {
          action: "set_limits",
          items: [{ categoryId: "Ăn ngoài", amount: 45_000 }],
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
    const loop = toolTurn(call("x", "lookup", { what: "accounts" }));
    state.script = [loop, loop, loop, loop, loop, loop, textTurn("Tóm lại…")];
    const res = await ask("vòng lặp");
    expect(res).toMatchObject({ ok: true, data: { message: "Tóm lại…" } });
    expect(state.requests.at(-1)?.tools).toBeUndefined();
  });
});

describe("D24a: ngân sách token và lỗi kích thước", () => {
  it("lịch sử dài bị cắt từ tin cũ nhất cho vừa ngân sách; tin cuối luôn còn", async () => {
    state.script = [textTurn("Ok")];
    const long = "x".repeat(5_000);
    const messages = [
      ...Array.from({ length: 8 }, (_, i) => [
        { role: "user" as const, content: `hỏi ${i} ${long}` },
        { role: "assistant" as const, content: `đáp ${i} ${long}` },
      ]).flat(),
      { role: "user" as const, content: "Câu hỏi mới nhất" },
    ];
    expect((await askAssistant({ messages })).ok).toBe(true);
    const sent = state.requests[0]!;
    expect(estimateRequestTokens(sent.messages, sent.tools)).toBeLessThanOrEqual(6_000);
    expect(sent.messages.at(-1)).toEqual({ role: "user", content: "Câu hỏi mới nhất" });
    expect(sent.messages.length).toBeLessThan(messages.length + 1);
    expect(sent.estimatedInputTokens).toBeLessThanOrEqual(6_000);
  });

  it("413 → cắt mạnh hơn và thử lại một lần; lần hai vẫn 413 thì báo lỗi thân thiện", async () => {
    const history = Array.from({ length: 6 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `tin ${i} ` + "y".repeat(3_000),
    }));
    const messages = [...history, { role: "user" as const, content: "Hỏi tiếp" }];
    state.script = [new GroqError("Groq trả lỗi 413", 413), textTurn("Ok")];
    expect((await askAssistant({ messages })).ok).toBe(true);
    expect(state.requests).toHaveLength(2);
    expect(state.requests[1]!.messages.length).toBeLessThan(state.requests[0]!.messages.length);

    state.requests = [];
    state.script = [new GroqError("Groq trả lỗi 413", 413), new GroqError("Groq trả lỗi 413", 413)];
    const res = await askAssistant({ messages });
    expect(res).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("Cuộc mới") },
    });
  });

  it("vượt ngân sách dù đã cắt hết → báo lỗi thân thiện, không gọi Groq", async () => {
    state.budget = 2_000;
    const res = await ask("Hỏi " + "z".repeat(5_900));
    expect(res).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("quá dài") },
    });
    expect(state.requests).toHaveLength(0);
  });

  it("429 không chờ được nữa → thông báo có thời gian chờ", async () => {
    state.script = [new GroqError("Groq trả lỗi 429", 429, 45)];
    const res = await ask("chào");
    expect(res).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("khoảng 45 giây") },
    });
  });

  it("mã ngắn trong đối số được đổi về id thật khi đề xuất", async () => {
    state.script = [textTurn("…")];
    await ask("chào");
    const dining = aliasOf("Ăn ngoài");
    const cash = aliasOf("Tiền mặt");
    state.requests = [];
    state.script = [
      toolTurn(
        call("c1", "propose_transaction", {
          action: "create",
          type: "expense",
          accountId: cash,
          amount: 700,
          categoryId: dining,
        }),
      ),
      textTurn("Đề xuất."),
    ];
    const res = await ask("ghi 700 ăn ngoài tiền mặt");
    expect(res.ok && res.data.proposals[0]?.input).toMatchObject({
      accountId: FX.accounts.cash,
      splits: [{ categoryId: FX.categories.dining, amount: 700 }],
    });
  });
});

describe("D24a: bỏ vòng chốt thừa", () => {
  it("có công cụ đọc trong cùng vòng với propose_* → vẫn gọi model để trả lời", async () => {
    state.script = [
      toolTurn(
        call("r1", "lookup", { what: "accounts" }),
        call("w1", "propose_transfer", {
          fromAccountId: FX.accounts.bank,
          toAccountId: FX.accounts.cash,
          amount: 10_000,
        }),
      ),
      textTurn("Đã chuẩn bị chuyển ¥10,000 sang tiền mặt."),
    ];
    const res = await ask("rút 10000 từ ngân hàng");
    expect(state.requests).toHaveLength(2);
    expect(res.ok && res.data.message).toBe("Đã chuẩn bị chuyển ¥10.000 sang tiền mặt.");
    expect(res.ok && res.data.proposals).toHaveLength(1);
  });

  it("nhiều propose_* thành công trong một vòng → một câu trả lời theo mẫu liệt kê các thẻ", async () => {
    state.script = [
      toolTurn(
        call("w1", "propose_transaction", {
          action: "create",
          type: "expense",
          accountId: FX.accounts.cash,
          amount: 500,
          categoryId: FX.categories.dining,
        }),
        call("w2", "propose_transfer", {
          fromAccountId: FX.accounts.bank,
          toAccountId: FX.accounts.cash,
          amount: 3_000,
        }),
      ),
    ];
    const res = await ask("ghi 500 ăn ngoài và rút 3000");
    expect(state.requests).toHaveLength(1);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.data.message).toContain("Mình đã chuẩn bị 2 đề xuất:");
    for (const p of res.data.proposals) expect(res.data.message).toContain(`• ${p.title}`);
  });
});

describe("D24a đợt 3: tư vấn phân bổ bằng bộ tính tất định (D25)", () => {
  it("get_advice plan: số lấy đúng từ planAllocation, kết quả gọn ≤ 3.000 ký tự", async () => {
    state.script = [
      toolTurn(call("c1", "get_advice", { mode: "plan", savings: 30_000 })),
      textTurn("Để tiết kiệm thêm ¥30,000…"),
    ];
    const res = await ask("Muốn tiết kiệm thêm ¥30.000/tháng thì cắt gì?");
    expect(res.ok).toBe(true);
    const raw = state.requests[1]!.messages.find(
      (m) => m.role === "tool" && m.tool_call_id === "c1",
    );
    expect(raw?.role === "tool" && raw.content.length).toBeLessThanOrEqual(3_000);
    const advice = toolResult(state.requests[1], "c1") as Record<string, unknown>;
    const direct = await planAllocation({ variant: "target", desiredSavings: 30_000 });
    if (!direct.ok) throw new Error("plan failed");
    const plan = direct.data.plan;
    expect(advice).toMatchObject({
      plan: "Theo mục tiêu",
      income: plan.income.amount,
      desiredSavings: plan.desiredSavings,
      achievedSavings: plan.achievedSavings,
      feasible: plan.feasible,
      maxFeasibleSavings: plan.maxFeasibleSavings,
    });
    expect(advice).not.toHaveProperty("planHash");
    // Nguồn tiết kiệm tính từ số của bộ tính; đẳng thức luôn khớp đúng số đạt được.
    const src = advice.savingsSources as {
      achieved: number;
      unallocatedIncome: number;
      fromCuts?: number;
      raisedLimits?: number;
      keptAsLeftover?: number;
      otherCommitments?: number;
      extraVsCurrentBudget: number;
      incomeVsLastPeriod?: number;
      cutsByCategory?: { category: string; amount: number }[];
    };
    const currentTotal = plan.categories.reduce((n, c) => n + (c.currentLimit ?? 0), 0);
    expect(src.achieved).toBe(plan.achievedSavings);
    expect(src.unallocatedIncome).toBe(plan.income.amount - currentTotal);
    const cuts = plan.categories.filter((c) => c.deltaVsCurrent < 0);
    expect(src.fromCuts ?? 0).toBe(cuts.reduce((n, c) => n - c.deltaVsCurrent, 0));
    expect(
      src.unallocatedIncome +
        (src.fromCuts ?? 0) -
        (src.raisedLimits ?? 0) -
        (src.keptAsLeftover ?? 0) -
        (src.otherCommitments ?? 0),
    ).toBe(plan.achievedSavings);
    expect(src.extraVsCurrentBudget).toBe(plan.achievedSavings - src.unallocatedIncome);
    for (const line of src.cutsByCategory ?? []) {
      const c = plan.categories.find((x) => x.category.name === line.category)!;
      expect(line.amount).toBe(-c.deltaVsCurrent);
    }
    // Thu nhập so với kỳ đã qua (đánh giá tươi khi chưa có đánh giá lưu).
    const assessment = await getSpendingAssessment();
    expect(src.incomeVsLastPeriod).toBe(plan.income.amount - assessment!.income.amount);
    const system = String(state.requests[0]!.messages[0]!.content);
    expect(system).toContain("savingsSources");
    expect(advice.buckets).toEqual(
      Object.fromEntries(plan.buckets.map((b) => [b.bucket, b.amount])),
    );
    expect(res.ok && res.data.message).toBe("Để tiết kiệm thêm ¥30.000…");
  });

  it("get_advice goal: cần mỗi kỳ = ⌈(mục tiêu − đã có) ÷ số kỳ⌉; review: đánh giá kỳ đã qua", async () => {
    state.script = [
      toolTurn(
        call("g1", "get_advice", { mode: "goal", target: 1_000_000, periods: 12 }),
        call("g2", "get_advice", { mode: "goal", target: 1_000_000 }),
        call("r1", "get_advice", { mode: "review" }),
      ),
      textTurn("Mỗi tháng cần ¥83.334."),
    ];
    expect((await ask("Muốn có ¥1.000.000 sau 12 tháng thì mỗi tháng cần bao nhiêu?")).ok).toBe(
      true,
    );
    expect(toolResult(state.requests[1], "g1")).toMatchObject({
      target: 1_000_000,
      periods: 12,
      alreadyHeld: 0,
      perPeriod: 83_334,
    });
    expect(toolResult(state.requests[1], "g2")).toMatchObject({
      error: expect.stringContaining("target và periods"),
    });
    const review = toolResult(state.requests[1], "r1") as Record<string, unknown>;
    expect(review).toHaveProperty("totalSpent");
    expect(Array.isArray(review.categories)).toBe(true);
  });

  it("apply_plan: thẻ liệt kê thay đổi; xác nhận ghi hạn mức; planHash lệch → bảo hỏi lại", async () => {
    state.script = [toolTurn(call("w1", "propose_budget", { action: "apply_plan" }))];
    const res = await ask("Áp dụng phương án cân bằng cho kỳ này");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(state.requests).toHaveLength(1);
    const [proposal] = res.data.proposals;
    expect(proposal).toMatchObject({ kind: "applyAllocationPlan" });
    expect(proposal!.title).toContain("Áp dụng phương án Cân bằng");
    expect(proposal!.details[0]).toMatch(/^Thu nhập ¥/);
    expect(proposal!.details.some((d) => d.includes(" → "))).toBe(true);
    const direct = await planAllocation({ variant: "balanced" });
    if (!direct.ok) throw new Error("plan failed");
    expect(proposal!.input).toMatchObject({
      variant: "balanced",
      targetPeriodStart: direct.data.plan.targetPeriod.start,
      planHash: direct.data.plan.planHash,
      moneyEpoch: 0,
    });
    expect(proposal!.input).not.toHaveProperty("idempotencyKey");

    const stale = await executeAssistantProposal({
      kind: "applyAllocationPlan",
      input: { ...proposal!.input, planHash: "0".repeat(64) },
      idempotencyKey: crypto.randomUUID(),
    });
    expect(stale).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", message: expect.stringContaining("hỏi lại trợ lý") },
    });

    const done = await executeAssistantProposal({
      kind: proposal!.kind,
      input: proposal!.input,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(done).toMatchObject({ ok: true, data: { href: "/ngan-sach" } });
    // D25b #11: kỳ đang chạy đã qua quá nửa ⇒ phương án nhắm kỳ kế.
    const budget = await getBudgetPeriod({ anchor: direct.data.plan.targetPeriod.start });
    for (const line of direct.data.plan.categories) {
      expect(budget.lines.find((l) => l.category.id === line.category.id)?.base).toBe(
        line.proposed,
      );
    }
  });

  it("apply_plan với quỹ không tồn tại → lỗi trả lại cho model", async () => {
    state.script = [
      toolTurn(call("w1", "propose_budget", { action: "apply_plan", goalIds: ["g99"] })),
      textTurn("Không có quỹ đó."),
    ];
    const res = await ask("áp dụng phương án ưu tiên quỹ X");
    expect(res.ok && res.data.proposals).toHaveLength(0);
    expect(toolResult(state.requests[1], "w1")).toMatchObject({
      error: expect.stringContaining("g99"),
    });
  });
});

describe("D24b: nhà cung cấp AI", () => {
  it("đủ biến Cloudflare → dùng Workers AI (ưu tiên hơn Groq), cùng cấu hình chung", async () => {
    state.cloudflare = true;
    state.script = [textTurn("Chào bạn")];
    expect(await ask("chào")).toMatchObject({ ok: true, data: { message: "Chào bạn" } });
    expect(state.created.map((c) => c.provider)).toEqual(["cloudflare"]);
    expect(state.created[0]!.options).toMatchObject({
      accountId: "acc-test",
      apiToken: "cf-token",
      model: "@cf/qwen/qwen3.8-27b",
      maxCompletionTokens: 900,
      reasoningEffort: "low",
    });
  });

  it("không có Cloudflare → Groq như cũ", async () => {
    state.script = [textTurn("Chào")];
    await ask("chào");
    expect(state.created.map((c) => c.provider)).toEqual(["groq"]);
  });

  it("hết 10.000 neurons trong ngày (3036) → báo hết lượt, reset 9:00 giờ Tokyo", async () => {
    state.cloudflare = true;
    state.script = [
      new AiProviderError("Workers AI trả lỗi 429 (3036)", 429, null, {
        provider: "cloudflare",
        code: 3036,
        dailyQuota: true,
      }),
    ];
    const res = await ask("chào");
    expect(res).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("hết lượt AI miễn phí hôm nay") },
    });
    expect(!res.ok && res.error.message).toContain("9:00 sáng giờ Tokyo");
    expect(!res.ok && res.error.message).toContain("Cloudflare Workers AI");
  });

  it("chưa cấu hình nhà cung cấp nào → thông báo trung lập, không nhắc Groq", async () => {
    state.groqKey = undefined;
    const res = await ask("chào");
    expect(res).toMatchObject({ ok: false, error: { code: "NOT_IMPLEMENTED" } });
    expect(!res.ok && res.error.message).not.toMatch(/groq/i);
  });
});
