/**
 * D24: trợ lý AI chạy với query/action thật trên DB đã migrate + fixture; Workers AI được thay bằng
 * kịch bản cố định. Kiểm: cổng chủ sở hữu, công cụ đọc, đề xuất (không ghi), xác nhận (ghi qua
 * action có sẵn, idempotent), sửa giao dịch, hạn mức ngân sách, lỗi đối số được trả lại cho AI.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import * as schema from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";
import type * as CloudflareModule from "@/server/ai/cloudflare";
import type * as ChatModule from "@/server/ai/chat";

type ChatCompletionFn = ChatModule.ChatCompletionFn;
type ChatCompletionRequest = ChatModule.ChatCompletionRequest;
type ChatCompletionResult = ChatModule.ChatCompletionResult;

const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  authorized: true,
  getDbCalls: 0,
  aiEnabled: true,
  script: [] as (ChatCompletionResult | Error)[],
  budget: 6_000,
  requests: [] as ChatCompletionRequest[],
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
    AI_INPUT_TOKEN_BUDGET: state.budget,
    AI_MAX_COMPLETION_TOKENS: 900,
    AI_MAX_WAIT_SECONDS: 0,
    AI_REASONING_EFFORT: "low",
    ...(state.aiEnabled
      ? { CLOUDFLARE_ACCOUNT_ID: "acc-test", CLOUDFLARE_AI_API_TOKEN: "cf-token" }
      : {}),
  }),
}));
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
import { planAllocation, savePeriodPlan } from "@/server/actions/advisor";
import { getSpendingAssessment } from "@/server/queries/advisor";
import { ALL_TOOLS } from "@/server/ai/assistant";
import { AiProviderError } from "@/server/ai/chat";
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
  state.aiEnabled = true;
  state.script = [];
  state.requests = [];
  state.budget = 6_000;
  state.created = [];
  await insertFixture(t.db, buildFixture(TODAY));
  // D33/D44: cho vay chỉ được tối đa Tiết kiệm tự do (theo số dư tài khoản); thêm một tài khoản
  // vốn riêng (không tính vào dòng tiền) để các ca cho vay không bị chặn.
  await t.db.insert(schema.accounts).values({
    id: "acc_test_capital",
    name: "Vốn test",
    type: "bank",
    openingBalance: 10_000_000,
    openingDate: "2026-01-01" as LocalDate,
    includeInCashflow: false,
    sortOrder: 99,
  });
});
afterEach(() => t?.cleanup());

const ask = (content: string, image?: string) =>
  askAssistant({ messages: [{ role: "user", content }], ...(image ? { image } : {}) });

describe("D24: cổng và cấu hình", () => {
  it("chưa đăng nhập → UNAUTHORIZED, không đọc DB, không gọi AI", async () => {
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

  it("thiếu biến Cloudflare → NOT_IMPLEMENTED", async () => {
    state.aiEnabled = false;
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
    // UX #15: thẻ giao dịch kèm lựa chọn để sửa trước khi xác nhận (chỉ danh mục chi, tài khoản đang dùng).
    expect(proposal!.edit?.kind).toBe("transaction");
    expect(proposal!.edit?.categories.map((c) => c.name)).toContain("Mua sắm");
    expect(proposal!.edit?.categories.map((c) => c.name)).not.toContain("Thu nhập");
    expect(proposal!.edit?.accounts.map((a) => a.id)).toContain(FX.accounts.cash);
    expect(res.data.message).toContain("tổng đã trả ¥5.117");
    expect(res.data.message).not.toContain("• Siêu thị");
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
    expect(res.data.message).toContain("Mình đã chuẩn bị đề xuất bên dưới");
    expect(res.data.message).not.toContain(proposal!.title);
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
    expect(res.data.message).toContain("đề xuất bên dưới");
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
    state.script = [new AiProviderError("Workers AI trả lỗi 413", 413), textTurn("Ok")];
    expect((await askAssistant({ messages })).ok).toBe(true);
    expect(state.requests).toHaveLength(2);
    expect(state.requests[1]!.messages.length).toBeLessThan(state.requests[0]!.messages.length);

    state.requests = [];
    state.script = [
      new AiProviderError("Workers AI trả lỗi 413", 413),
      new AiProviderError("Workers AI trả lỗi 413", 413),
    ];
    const res = await askAssistant({ messages });
    expect(res).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("Cuộc mới") },
    });
  });

  it("vượt ngân sách dù đã cắt hết → báo lỗi thân thiện, không gọi AI", async () => {
    state.budget = 2_000;
    const res = await ask("Hỏi " + "z".repeat(5_900));
    expect(res).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("quá dài") },
    });
    expect(state.requests).toHaveLength(0);
  });

  it("429 không chờ được nữa → thông báo có thời gian chờ", async () => {
    state.script = [new AiProviderError("Workers AI trả lỗi 429", 429, 45)];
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
    expect(res.data.message).toContain("Mình đã chuẩn bị 2 đề xuất bên dưới");
    for (const p of res.data.proposals) expect(res.data.message).not.toContain(p.title);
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
    // UX #10: model không gọi apply_plan nhưng câu trả lời vẫn có thẻ áp dụng đúng phương án đó.
    const applyCard = res.ok
      ? res.data.proposals.find((p) => p.kind === "applyAllocationPlan")
      : null;
    expect(applyCard?.input).toMatchObject({ variant: "target", desiredSavings: 30_000 });
    expect(state.requests).toHaveLength(2);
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
    expect(proposal!.title).toContain("Áp dụng phương án 50/30/20");
    expect(proposal!.details[0]).toMatch(/^Thu nhập ¥/);
    expect(proposal!.details.some((d) => d.includes(" → "))).toBe(true);
    const direct = await planAllocation({ variant: "rule_50_30_20" });
    if (!direct.ok) throw new Error("plan failed");
    expect(proposal!.input).toMatchObject({
      variant: "rule_50_30_20",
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
  it("đủ biến Cloudflare → dùng Workers AI với cấu hình chung AI_*", async () => {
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

  it("hết 10.000 neurons (3036) → báo hết lượt, trả lại dần trong 24 giờ", async () => {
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
      error: { message: expect.stringContaining("hết lượt AI miễn phí") },
    });
    expect(!res.ok && res.error.message).toContain("24 giờ");
    expect(!res.ok && res.error.message).toContain("Cloudflare Workers AI");
  });

  it("chưa cấu hình nhà cung cấp nào → thông báo trung lập, không nhắc Groq", async () => {
    state.aiEnabled = false;
    const res = await ask("chào");
    expect(res).toMatchObject({ ok: false, error: { code: "NOT_IMPLEMENTED" } });
    expect(!res.ok && res.error.message).not.toMatch(/groq/i);
  });
});

describe("UX #14: parity, các thao tác ghi mới đi qua đề xuất kèm Xác nhận", () => {
  async function proposeOne(toolName: string, args: Record<string, unknown>) {
    state.requests = [];
    state.script = [toolTurn(call("w1", toolName, args)), textTurn("Lỗi rồi.")];
    const res = await ask("làm giúp");
    if (!res.ok) throw new Error(res.error.message);
    return { res: res.data, toolResult: toolResult(state.requests[1], "w1") };
  }
  async function confirm(proposal: { kind: string; input: Record<string, unknown> }) {
    return executeAssistantProposal({
      kind: proposal.kind as never,
      input: proposal.input,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  it("ngân sách: điều chỉnh hạn mức và đảo khoản phân bổ", async () => {
    const { res } = await proposeOne("propose_budget", {
      action: "adjust",
      categoryId: FX.categories.dining,
      amount: 2_000,
      reason: "Tiệc sinh nhật",
    });
    const [adjust] = res.proposals;
    expect(adjust).toMatchObject({ kind: "adjustBudget" });
    expect(adjust!.title).toContain("+¥2.000");
    const before = (await getBudgetPeriod({})).lines.find(
      (l) => l.category.id === FX.categories.dining,
    )!;
    expect((await confirm(adjust!)).ok).toBe(true);
    const after = (await getBudgetPeriod({})).lines.find(
      (l) => l.category.id === FX.categories.dining,
    )!;
    expect(after.adjustedLimit).toBe(before.adjustedLimit + 2_000);

    // get_budget trả id khoản còn đảo được; đảo khoản chuyển hạn mức có sẵn trong fixture.
    state.script = [toolTurn(call("r1", "get_budget", {})), textTurn("…")];
    await ask("xem ngân sách");
    const budget = toolResult(state.requests.at(-1), "r1") as { movements: { id: string }[] };
    expect(budget.movements.map((m) => m.id)).toContain(FX.movements.transferA);
    const { res: rev } = await proposeOne("propose_budget", {
      action: "reverse",
      id: FX.movements.transferA,
      reason: "Ghi nhầm",
    });
    expect(rev.proposals[0]).toMatchObject({ kind: "reverseMovement" });
    expect((await confirm(rev.proposals[0]!)).ok).toBe(true);
  });

  it("chốt kỳ chưa được (kỳ chưa kết thúc) → lỗi trả lại cho model, không có thẻ", async () => {
    const { res, toolResult: r } = await proposeOne("propose_budget", { action: "close" });
    expect(res.proposals).toHaveLength(0);
    expect(r).toMatchObject({ error: expect.stringContaining("Chưa chốt được kỳ") });
  });

  it("kế hoạch dòng tiền: thêm khoản dự kiến chi", async () => {
    const { res } = await proposeOne("propose_plan_item", {
      action: "create",
      date: "2026-12-20",
      direction: "out",
      amount: 15_000,
      accountId: FX.accounts.bank,
      label: "Quà Giáng sinh",
    });
    expect(res.proposals[0]).toMatchObject({ kind: "createPlannedItem" });
    expect((await confirm(res.proposals[0]!)).ok).toBe(true);
    state.script = [toolTurn(call("r1", "get_cashflow", {})), textTurn("…")];
    await ask("dòng tiền");
    const cash = toolResult(state.requests.at(-1), "r1") as {
      upcoming: { id: string; label: string }[];
    };
    const item = cash.upcoming.find((u) => u.label === "Quà Giáng sinh");
    expect(item?.id).toBeTruthy();
    const { res: cancel } = await proposeOne("propose_plan_item", {
      action: "cancel",
      id: item!.id,
    });
    expect(cancel.proposals[0]!.title).toContain("Quà Giáng sinh");
    expect((await confirm(cancel.proposals[0]!)).ok).toBe(true);
  });

  it("chia tiền: chia đều bữa ăn với một người mới, phần lẻ vào phần của bạn", async () => {
    const list = await listTransactions({ type: "expense", pageSize: 200 });
    const meal =
      list.items.find((t) => t.splits.length === 1 && t.amount % 2 === 1) ??
      list.items.find((t) => t.splits.length === 1)!;
    const { res } = await proposeOne("propose_share", {
      transactionId: meal.id,
      people: [{ name: "An" }],
    });
    const [share] = res.proposals;
    expect(share).toMatchObject({ kind: "upsertCostShare" });
    const input = share!.input as { myShare: number; participants: { amount: number }[] };
    expect(input.myShare + input.participants[0]!.amount).toBe(meal.amount);
    expect(input.myShare - input.participants[0]!.amount).toBeLessThanOrEqual(1);
    expect(share!.details.join("\n")).toContain("An (người mới)");
    expect((await confirm(share!)).ok).toBe(true);
  });

  it("cài đặt và quỹ: đổi dự phòng, lưu trữ quỹ", async () => {
    const { res } = await proposeOne("propose_settings", { reserveAmount: 50_000 });
    expect(res.proposals[0]).toMatchObject({
      kind: "updateSettings",
      input: { reserveAmount: 50_000 },
    });
    expect((await confirm(res.proposals[0]!)).ok).toBe(true);
    const { res: archive } = await proposeOne("propose_goal", {
      action: "archive",
      id: FX.goals.travel,
    });
    expect(archive.proposals[0]).toMatchObject({ kind: "archiveGoal" });
    expect((await confirm(archive.proposals[0]!)).ok).toBe(true);
  });

  it("sửa giao dịch chuyển giữ nguyên phí và kiểm phiên bản", async () => {
    const list = await listTransactions({ type: "transfer", pageSize: 200 });
    const transfer = list.items.find((t) => t.toAccount && !t.inClosedPeriod)!;
    const { res } = await proposeOne("propose_transfer", {
      action: "update",
      id: transfer.id,
      amount: transfer.amount + 1_000,
    });
    expect(res.proposals[0]).toMatchObject({
      kind: "updateTransfer",
      input: { id: transfer.id, expectedUpdatedAt: transfer.updatedAt },
    });
    expect((await confirm(res.proposals[0]!)).ok).toBe(true);
    expect((await getTransaction(transfer.id))?.amount).toBe(transfer.amount + 1_000);
  });

  it("thao tác chưa có công cụ → thẻ Mở form điền sẵn, không gọi model thêm", async () => {
    state.requests = [];
    state.script = [
      toolTurn(
        call("f1", "open_form", {
          form: "reconcile",
          prefill: { accountId: FX.accounts.bank, statementBalance: 651_590 },
        }),
      ),
    ];
    const res = await ask("số dư ngân hàng hôm nay ¥651.590, đối soát giúp");
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(state.requests).toHaveLength(1);
    expect(res.data.proposals).toHaveLength(0);
    expect(res.data.forms).toEqual([
      expect.objectContaining({
        title: "Mở Đối soát số dư",
        href: `/tai-khoan/${FX.accounts.bank}/doi-soat?ai=1&form=reconcile&statementBalance=651590`,
      }),
    ]);
    // Phần (4): đường dẫn cho các hộp thoại chính, mã ngắn đổi sang id thật cho trình duyệt.
    const list = await listTransactions({ type: "expense", pageSize: 200 });
    const tx = list.items[0]!;
    const links: URL[] = [];
    for (const [i, args] of [
      { form: "transaction", prefill: { amount: 1200, accountId: "a1", categoryId: "Ăn ngoài" } },
      { form: "transaction_edit", prefill: { id: tx.id, amount: tx.amount + 100 } },
      { form: "share", prefill: { transactionId: tx.id, kind: "split" } },
      { form: "recurring", prefill: { name: "Tiền điện", amount: 6800 } },
    ].entries()) {
      state.requests = [];
      state.script = [toolTurn(call(`f${i}`, "open_form", args))];
      const r = await ask("mở form");
      if (!r.ok) throw new Error(r.error.message);
      links.push(new URL(`http://x${r.data.forms![0]!.href}`));
    }
    const [create, editTx, share, rule] = links as [URL, URL, URL, URL];
    expect(create.pathname).toBe("/giao-dich");
    expect(Object.fromEntries(create.searchParams)).toMatchObject({
      ai: "1",
      form: "transaction",
      amount: "1200",
      categoryId: FX.categories.dining,
    });
    expect(create.searchParams.get("accountId")).toMatch(/^acc_/);
    expect(editTx.searchParams.get("id")).toBe(tx.id);
    expect(editTx.searchParams.get("form")).toBe("transaction_edit");
    expect(editTx.searchParams.toString()).toContain(tx.date);
    expect(share.pathname).toBe("/nguoi");
    expect(share.searchParams.get("giao-dich")).toBe(tx.id);
    expect(rule.searchParams.get("tab")).toBe("dinh-ky");
    // Form không cần tài khoản thì không đòi accountId; form lạ → lỗi trả lại cho model.
    const { toolResult: bad } = await proposeOne("open_form", { form: "khong_co" });
    expect(bad).toMatchObject({ error: expect.stringContaining("form phải là") });
  });
});

describe("D25b/D29 qua trợ lý: kế hoạch tháng, nhật ký AI, tự động, chuyển hũ", () => {
  async function propose(toolName: string, args: Record<string, unknown>) {
    state.requests = [];
    state.script = [toolTurn(call("w1", toolName, args)), textTurn("Lỗi rồi.")];
    const res = await ask("làm giúp");
    if (!res.ok) throw new Error(res.error.message);
    return { data: res.data, toolResult: toolResult(state.requests[1], "w1") };
  }
  async function read(args: Record<string, unknown>) {
    state.requests = [];
    state.script = [toolTurn(call("r1", "lookup", args)), textTurn("…")];
    await ask("xem");
    return toolResult(state.requests[1], "r1") as Record<string, unknown>;
  }
  const confirm = (p: { kind: string; input: Record<string, unknown> }) =>
    executeAssistantProposal({
      kind: p.kind as never,
      input: p.input,
      idempotencyKey: crypto.randomUUID(),
    });

  it("kế hoạch tháng bằng chat: thêm khoản, gộp theo tên, đọc lại 'tháng này có khoản gì'", async () => {
    const first = await propose("propose_budget", {
      action: "month_plan",
      items: [{ name: "Đám cưới bạn", amount: 30_000 }],
    });
    const [p1] = first.data.proposals;
    expect(p1).toMatchObject({ kind: "savePeriodPlan" });
    expect(p1!.details[0]).toContain("Đám cưới bạn: tối đa ¥30.000");
    expect((await confirm(p1!)).ok).toBe(true);

    // Lượt sau thêm khoản khác: danh sách cũ được giữ (savePeriodPlan ghi đè cả danh sách).
    const second = await propose("propose_budget", {
      action: "month_plan",
      items: [{ name: "Sửa xe", amount: 20_000, categoryId: FX.categories.shopping }],
    });
    const items = (second.data.proposals[0]!.input as { items: { name: string; id?: string }[] })
      .items;
    expect(items.map((x) => x.name)).toEqual(["Đám cưới bạn", "Sửa xe"]);
    expect(items[0]!.id).toBeTruthy();
    expect((await confirm(second.data.proposals[0]!)).ok).toBe(true);

    const plan = await read({ what: "month_plan" });
    expect(plan).toMatchObject({
      status: "answered",
      total: 50_000,
      items: [
        { name: "Đám cưới bạn", max: 30_000 },
        { name: "Sửa xe", max: 20_000, category: "Mua sắm" },
      ],
    });
  });

  it("'Tháng này mình đi đám cưới bạn, tối đa ¥30.000. Lên kế hoạch giúp mình.' → month_plan, không phải plan_item", async () => {
    state.requests = [];
    state.script = [
      toolTurn(
        call("w1", "propose_budget", {
          action: "month_plan",
          items: [{ name: "Đám cưới bạn", amount: 30_000 }],
        }),
      ),
      textTurn("Mình đã lập thẻ kế hoạch tháng."),
    ];
    const res = await ask(
      "Tháng này mình đi đám cưới bạn, tối đa ¥30.000. Lên kế hoạch giúp mình.",
    );
    if (!res.ok) throw new Error(res.error.message);
    // Lời dặn và mô tả công cụ phân biệt rõ hai việc (đây là thứ model thật đọc để chọn công cụ).
    const first = state.requests[0]!;
    const system = String(first.messages[0]!.content);
    expect(system).toMatch(
      /tối đa trong tháng\/kỳ, không ngày hay tài khoản[^\n]*propose_budget month_plan/,
    );
    expect(system).toMatch(/có ngày cụ thể: propose_plan_item/);
    expect(system).toContain("Có cả hai thì đề xuất cả hai");
    const desc = (name: string) =>
      first.tools!.find((t) => t.function.name === name)!.function.description;
    expect(desc("propose_plan_item")).toMatch(/CÓ NGÀY cụ thể.*month_plan/);
    expect(desc("propose_budget")).toContain("month_plan: khoản cần dùng items");
    expect(desc("propose_budget")).toContain("anchor this/next = tháng này/sau");
    // Thẻ đúng: khoản đặc biệt của kế hoạch tháng (savePeriodPlan), không có ngày/tài khoản.
    expect(res.data.proposals).toHaveLength(1);
    const [card] = res.data.proposals;
    expect(card).toMatchObject({ kind: "savePeriodPlan" });
    expect(card!.details[0]).toBe("• Đám cưới bạn: tối đa ¥30.000");
    expect(card!.input).not.toHaveProperty("accountId");
    expect((await confirm(card!)).ok).toBe(true);
    expect(await read({ what: "month_plan" })).toMatchObject({
      items: [{ name: "Đám cưới bạn", max: 30_000 }],
    });
  });

  describe("kỳ của kế hoạch tháng (hôm nay 13/12, kỳ 25/11–24/12 đã qua quá nửa)", () => {
    async function monthPlan(question: string, extra: Record<string, unknown>) {
      state.requests = [];
      state.script = [
        toolTurn(
          call("w1", "propose_budget", {
            action: "month_plan",
            items: [{ name: "Đám cưới bạn", amount: 30_000 }],
            ...extra,
          }),
        ),
        textTurn("…"),
      ];
      const res = await ask(question);
      if (!res.ok) throw new Error(res.error.message);
      expect(res.data.proposals).toHaveLength(1);
      return res.data.proposals[0]!;
    }

    it("'tháng này' (anchor this) → kỳ hiện tại; lưu vẫn tính lại phương án, khoản lấy từ sở thích", async () => {
      const card = await monthPlan(
        "Tháng này mình đi đám cưới bạn, tối đa ¥30.000. Lên kế hoạch giúp mình.",
        { anchor: "this" },
      );
      expect(card.title).toMatch(/^Kế hoạch kỳ này 25\/11.*: 1 khoản đặc biệt · tối đa ¥30\.000$/);
      expect(card.input).toMatchObject({ periodStart: "2026-11-25" });
      // Thẻ xác nhận gọi đúng savePeriodPlan với input này; gọi trực tiếp để xem phương án.
      const saved = await savePeriodPlan(card.input as never);
      if (!saved.ok) throw new Error(saved.error.message);
      expect(saved.data.plan.period.start).toBe("2026-11-25");
      expect(saved.data.allocation.targetPeriod.start).toBe("2026-11-25");
      const special = saved.data.allocation.specialItems?.find((x) => x.name === "Đám cưới bạn");
      expect(special).toMatchObject({ amount: 30_000, fromWants: 30_000, fromSavings: 0 });
      // Tự động bật (mặc định): đã áp dụng lại phương án cho kỳ hiện tại dù đã qua quá nửa.
      expect(saved.data.autoActions.length).toBeGreaterThan(0);
    });

    it("'tháng sau' (anchor next) → kỳ kế 25/12", async () => {
      const card = await monthPlan("Tháng sau mình đi đám cưới, tối đa ¥30.000.", {
        anchor: "next",
      });
      expect(card.title).toMatch(/^Kế hoạch kỳ tới 25\/12/);
      expect(card.input).toMatchObject({ periodStart: "2026-12-25" });
    });

    it("không nói kỳ → kỳ đích mặc định (kỳ kế khi đã qua quá nửa), thẻ vẫn ghi rõ kỳ", async () => {
      const card = await monthPlan("Mình sắp đi đám cưới, tối đa ¥30.000.", {});
      expect(card.title).toMatch(/^Kế hoạch kỳ tới 25\/12/);
      expect(card.input).toMatchObject({ periodStart: "2026-12-25" });
      expect((await confirm(card)).ok).toBe(true);
    });
  });

  it("nói cả hai (dự chi tối đa + khoản có ngày) → hai thẻ: month_plan và plan_item", async () => {
    state.requests = [];
    state.script = [
      toolTurn(
        call("w1", "propose_budget", {
          action: "month_plan",
          items: [{ name: "Đám cưới bạn", amount: 30_000 }],
        }),
        call("w2", "propose_plan_item", {
          action: "create",
          date: "2026-12-20",
          direction: "out",
          amount: 12_000,
          accountId: FX.accounts.bank,
          label: "Đóng học phí",
        }),
      ),
      textTurn("…"),
    ];
    const res = await ask(
      "Tháng này đi đám cưới tối đa ¥30.000, ngày 20/12 đóng học phí ¥12.000 từ ngân hàng.",
    );
    if (!res.ok) throw new Error(res.error.message);
    expect(res.data.proposals.map((p) => p.kind)).toEqual(["savePeriodPlan", "createPlannedItem"]);
  });

  it("nhật ký AI đã làm: đọc ai_log và hoàn tác qua đề xuất; tắt tự động qua propose_settings", async () => {
    const plan = await propose("propose_budget", {
      action: "month_plan",
      items: [{ name: "Quà Tết", amount: 10_000 }],
    });
    expect((await confirm(plan.data.proposals[0]!)).ok).toBe(true);
    const log = (await read({ what: "ai_log" })) as {
      actions: { id: string; undoable?: boolean; title: string }[];
    };
    const undoable = log.actions.find((a) => a.undoable);
    expect(undoable).toBeTruthy();
    const undo = await propose("propose_budget", { action: "undo_ai", id: undoable!.id });
    expect(undo.data.proposals[0]).toMatchObject({ kind: "undoAdvisorAction" });
    expect(undo.data.proposals[0]!.title).toContain(undoable!.title);
    expect((await confirm(undo.data.proposals[0]!)).ok).toBe(true);

    const off = await propose("propose_settings", { action: "ai", autoEnabled: false });
    expect(off.data.proposals[0]).toMatchObject({
      kind: "updateAdvisorSettings",
      input: { autoEnabled: false },
    });
    expect((await confirm(off.data.proposals[0]!)).ok).toBe(true);
    expect(await read({ what: "settings" })).toMatchObject({ aiAuto: false });
  });

  it("chuyển hũ: đọc số còn, đề xuất chuyển, không vượt số còn; hoàn tác bằng mã chuyển", async () => {
    const jars = (await read({ what: "jars" })) as {
      jars: { ref: string; name: string; available: number }[];
    };
    const source = jars.jars.find((j) => j.ref.startsWith("c") && j.available >= 2_000)!;
    expect(jars.jars.map((j) => j.ref)).toContain("unassigned");

    const tooMuch = await propose("propose_jar_transfer", {
      from: source.ref,
      to: "unassigned",
      amount: source.available + 1,
    });
    expect(tooMuch.data.proposals).toHaveLength(0);
    expect(tooMuch.toolResult).toMatchObject({ error: expect.stringContaining("chỉ còn") });

    const ok1 = await propose("propose_jar_transfer", {
      from: source.ref,
      to: "tiết kiệm",
      amount: 2_000,
      reason: "Để dành",
    });
    const [card] = ok1.data.proposals;
    expect(card).toMatchObject({ kind: "transferBetweenJars" });
    expect(card!.title).toContain("¥2.000");
    const done = await executeAssistantProposal({
      kind: "transferBetweenJars",
      input: card!.input,
      idempotencyKey: "7b0e1f3a-8c1d-4c2e-9f00-0123456789ab",
    });
    expect(done).toMatchObject({
      ok: true,
      data: { message: expect.stringContaining("7b0e1f3a-8c1d-4c2e-9f00-0123456789ab") },
    });
    const after = (await read({ what: "jars" })) as typeof jars;
    expect(after.jars.find((j) => j.ref === source.ref)?.available).toBe(source.available - 2_000);

    const undo = await propose("propose_jar_transfer", {
      action: "undo",
      id: "7b0e1f3a-8c1d-4c2e-9f00-0123456789ab",
    });
    expect(undo.data.proposals[0]).toMatchObject({ kind: "undoJarTransfer" });
    expect((await confirm(undo.data.proposals[0]!)).ok).toBe(true);
    const back = (await read({ what: "jars" })) as typeof jars;
    expect(back.jars.find((j) => j.ref === source.ref)?.available).toBe(source.available);
  });
});

describe("D27 qua trợ lý: vay và nợ", () => {
  async function propose(args: Record<string, unknown>) {
    state.requests = [];
    state.script = [toolTurn(call("w1", "propose_loan", args)), textTurn("Lỗi rồi.")];
    const res = await ask("làm giúp");
    if (!res.ok) throw new Error(res.error.message);
    return { data: res.data, toolResult: toolResult(state.requests[1], "w1") };
  }
  async function loans() {
    state.requests = [];
    state.script = [toolTurn(call("r1", "lookup", { what: "loans" })), textTurn("…")];
    await ask("xem");
    return toolResult(state.requests[1], "r1") as {
      totals: { owedToMe: number; iOwe: number };
      byPerson?: { name: string; owedToMe: number; iOwe: number }[];
      loans?: {
        id: string;
        person: string;
        outstanding: number;
        due?: string;
        settled?: boolean;
      }[];
      upcoming?: { person: string; date: string; amount: number }[];
    };
  }
  const confirm = (p: { kind: string; input: Record<string, unknown> }) =>
    executeAssistantProposal({
      kind: p.kind as never,
      input: p.input,
      idempotencyKey: crypto.randomUUID(),
    });

  it("'cho An mượn ¥20.000 hôm nay, hẹn cuối tháng trả' → 'An trả ¥5.000 rồi' → tất toán → lưu trữ", async () => {
    const created = await propose({
      action: "create",
      direction: "lent",
      person: "An",
      amount: 20_000,
      accountId: FX.accounts.cash,
      dueDate: "2026-12-31",
    });
    const [card] = created.data.proposals;
    expect(card).toMatchObject({ kind: "createLoan", title: "Cho An mượn ¥20.000" });
    expect(card!.details).toContain("Hẹn trả: 2026-12-31");
    expect((await confirm(card!)).ok).toBe(true);

    const view = await loans();
    expect(view.totals).toMatchObject({ owedToMe: 20_000, iOwe: 0 });
    expect(view.byPerson).toEqual([{ name: "An", owedToMe: 20_000, iOwe: 0 }]);
    expect(view.loans?.[0]).toMatchObject({ person: "An", outstanding: 20_000, due: "2026-12-31" });
    expect(view.upcoming?.[0]).toMatchObject({ person: "An", date: "2026-12-31", amount: 20_000 });

    // Không đưa id: tìm khoản đang mở theo tên người; trả quá số còn → báo lại cho model.
    const tooMuch = await propose({ action: "pay", person: "an", amount: 25_000 });
    expect(tooMuch.data.proposals).toHaveLength(0);
    expect(tooMuch.toolResult).toMatchObject({ error: expect.stringContaining("settle") });
    const paid = await propose({ action: "pay", person: "An", amount: 5_000 });
    expect(paid.data.proposals[0]).toMatchObject({
      kind: "recordLoanPayment",
      title: "An trả ¥5.000",
    });
    expect(paid.data.proposals[0]!.details[1]).toContain("¥20.000 → ¥15.000");
    expect((await confirm(paid.data.proposals[0]!)).ok).toBe(true);
    expect((await loans()).totals.owedToMe).toBe(15_000);

    const edit = await propose({ action: "update", person: "An", dueDate: null });
    expect(edit.data.proposals[0]).toMatchObject({ kind: "updateLoan", details: ["Bỏ hạn trả"] });
    expect((await confirm(edit.data.proposals[0]!)).ok).toBe(true);

    const early = await propose({ action: "archive", person: "An" });
    expect(early.toolResult).toMatchObject({ error: expect.stringContaining("trả hết") });
    const settle = await propose({ action: "settle", person: "An" });
    expect(settle.data.proposals[0]).toMatchObject({ kind: "settleLoan" });
    expect(settle.data.proposals[0]!.details[0]).toContain("¥15.000");
    expect((await confirm(settle.data.proposals[0]!)).ok).toBe(true);

    const archive = await propose({ action: "archive", person: "An" });
    expect(archive.data.proposals[0]).toMatchObject({ kind: "archiveLoan" });
    expect((await confirm(archive.data.proposals[0]!)).ok).toBe(true);
    const end = await loans();
    expect(end.totals).toMatchObject({ owedToMe: 0, iOwe: 0 });
    expect(end.loans ?? []).toHaveLength(0);
  });

  it("mình vay: tiền vào tài khoản, 'Tôi đang nợ'; khoản có từ trước không ghi chuyển tiền", async () => {
    const borrowed = await propose({
      action: "create",
      direction: "borrowed",
      person: "Bình",
      amount: 8_000,
      accountId: FX.accounts.bank,
      opening: true,
    });
    expect(borrowed.data.proposals[0]).toMatchObject({
      kind: "createLoan",
      title: "Vay Bình ¥8.000",
      input: { recordDisbursement: false, direction: "borrowed" },
    });
    expect((await confirm(borrowed.data.proposals[0]!)).ok).toBe(true);
    const view = await loans();
    expect(view.totals.iOwe).toBe(8_000);
    const pay = await propose({ action: "pay", person: "Bình", amount: 3_000 });
    expect(pay.data.proposals[0]!.title).toBe("Trả Bình ¥3.000");
    expect(pay.data.proposals[0]!.details[1]).toContain("Bạn còn nợ Bình");
  });

  it("xóa nợ khó đòi (khoản lỗ) / được miễn nợ (khoản thu), thẻ nói rõ bản chất", async () => {
    const lent = await propose({
      action: "create",
      direction: "lent",
      person: "Cường",
      amount: 9_000,
      accountId: FX.accounts.cash,
    });
    expect((await confirm(lent.data.proposals[0]!)).ok).toBe(true);
    const wo = await propose({ action: "write_off", person: "Cường" });
    const [card] = wo.data.proposals;
    expect(card).toMatchObject({ kind: "writeOffLoan", title: "Xóa nợ khó đòi: Cường · ¥9.000" });
    expect(card!.details[0]).toContain("LỖ ¥9.000");
    expect(card!.details[0]).toContain("Nợ khó đòi");
    expect(card!.details[1]).toContain("Không có tiền thật");
    expect((await confirm(card!)).ok).toBe(true);
    expect((await loans()).totals.owedToMe).toBe(0);

    const borrowed = await propose({
      action: "create",
      direction: "borrowed",
      person: "Dũng",
      amount: 4_000,
      accountId: FX.accounts.bank,
    });
    expect((await confirm(borrowed.data.proposals[0]!)).ok).toBe(true);
    const forgiven = await propose({ action: "write_off", person: "Dũng" });
    expect(forgiven.data.proposals[0]).toMatchObject({ title: "Được Dũng miễn nợ ¥4.000" });
    expect(forgiven.data.proposals[0]!.details[0]).toContain("THU ¥4.000");
    expect(forgiven.data.proposals[0]!.details[0]).toContain("Được miễn nợ");
    expect((await confirm(forgiven.data.proposals[0]!)).ok).toBe(true);
    expect((await loans()).totals.iOwe).toBe(0);
  });

  it("xóa khoản nhập nhầm (chưa trả) rồi khôi phục bằng mã khoản trong ghi chú kết quả", async () => {
    const created = await propose({
      action: "create",
      direction: "lent",
      person: "Em",
      amount: 7_000,
      accountId: FX.accounts.cash,
    });
    expect((await confirm(created.data.proposals[0]!)).ok).toBe(true);
    const del = await propose({ action: "delete", person: "Em" });
    expect(del.data.proposals[0]).toMatchObject({ kind: "deleteLoan" });
    const loanId = String(del.data.proposals[0]!.input.id);
    const done = await confirm(del.data.proposals[0]!);
    expect(done).toMatchObject({ ok: true, data: { message: expect.stringContaining(loanId) } });
    expect((await loans()).totals.owedToMe).toBe(0);

    const restore = await propose({ action: "restore", id: loanId });
    expect(restore.data.proposals[0]).toMatchObject({ kind: "restoreLoan", input: { id: loanId } });
    expect((await confirm(restore.data.proposals[0]!)).ok).toBe(true);
    expect((await loans()).totals.owedToMe).toBe(7_000);

    // Đã có lần trả → không xóa được, gợi ý write_off/settle.
    expect(
      (
        await confirm(
          (await propose({ action: "pay", person: "Em", amount: 1_000 })).data.proposals[0]!,
        )
      ).ok,
    ).toBe(true);
    const blocked = await propose({ action: "delete", person: "Em" });
    expect(blocked.data.proposals).toHaveLength(0);
    expect(blocked.toolResult).toMatchObject({ error: expect.stringContaining("write_off") });
  });

  it("open_form loan / loan_pay dẫn tới /vay-no với query điền sẵn", async () => {
    state.requests = [];
    state.script = [
      toolTurn(
        call("f1", "open_form", {
          form: "loan",
          prefill: { direction: "lent", person: "An", amount: 20_000, accountId: FX.accounts.cash },
        }),
        call("f2", "open_form", { form: "loan_pay", prefill: { person: "An", amount: 5_000 } }),
      ),
      textTurn("Mở form."),
    ];
    const res = await ask("mở form vay");
    if (!res.ok) throw new Error(res.error.message);
    const hrefs = (res.data.forms ?? []).map((f) => f.href);
    expect(hrefs[0]).toMatch(
      /^\/vay-no\?ai=1&form=loan&direction=lent&person=An&amount=20000&accountId=/,
    );
    expect(hrefs[1]).toBe("/vay-no?ai=1&form=loan_pay&person=An&amount=5000");
  });
});
