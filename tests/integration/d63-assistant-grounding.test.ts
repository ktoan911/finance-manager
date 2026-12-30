/**
 * D63: trợ lý từng trả lời "tổng đầu vào ¥250.000, thu nhập khác ¥0" bằng số của tin nhắn trước, dù
 * vừa có thêm một khoản thu. Kiểm: câu trả lời dùng số không tra bị bắt gọi lại công cụ, công cụ tổng
 * hợp nêu đủ từng khoản thu, bộ lọc sai báo lỗi thay vì trả số của kỳ khác.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => session),
    requireOwnerForAction: vi.fn(async () => ({ ok: true, session })),
    requireOwnerForRoute: vi.fn(),
  };
});

import type { AssistantMessage } from "@/contracts/assistant";
import { createTransaction } from "@/server/actions/transactions";
import { runAssistant, UNVERIFIED_NOTE } from "@/server/ai/assistant";
import {
  AiProviderError,
  type ChatCompletionRequest,
  type ChatCompletionResult,
} from "@/server/ai/chat";
import type { AssistantContext } from "@/server/ai/tool-types";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

const TODAY = "2026-12-30";
const previousFixedNow = process.env.APP_FIXED_NOW;
let t: TestDb;
let ctx: AssistantContext;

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
  await insertFixture(t.db, buildFixture(TODAY));
  const [status, options] = await Promise.all([getAppStatus(), getFormOptions()]);
  ctx = {
    today: status.today,
    currency: status.currency,
    moneyEpoch: status.moneyEpoch,
    accounts: options.accounts,
    categories: options.categories,
    goals: options.goals,
  };
});
afterEach(() => t?.cleanup());

const say = (content: string): ChatCompletionResult => ({
  content,
  toolCalls: [],
  finishReason: "stop",
});
const use = (args: unknown): ChatCompletionResult => ({
  content: null,
  toolCalls: [
    {
      id: "c1",
      type: "function",
      function: { name: "list_transactions", arguments: JSON.stringify(args) },
    },
  ],
  finishReason: "tool_calls",
});

/** Chạy một lượt với kịch bản; trả câu trả lời và các request đã gửi model. */
async function run(
  script: (ChatCompletionResult | Error)[],
  messages: AssistantMessage[] = [{ role: "user", content: "Tổng đầu vào tháng này?" }],
) {
  const requests: ChatCompletionRequest[] = [];
  const reply = await runAssistant({
    ctx,
    messages,
    inputTokenBudget: 12_000,
    chat: async (request) => {
      requests.push(structuredClone(request));
      const next = script.shift();
      if (!next) throw new Error("hết kịch bản");
      if (next instanceof Error) throw next;
      return next;
    },
  });
  return { reply, requests };
}
const lastTool = (r: ChatCompletionRequest) =>
  JSON.parse(String(r.messages.findLast((m) => m.role === "tool")?.content));

const oldAnswer: AssistantMessage[] = [
  { role: "user", content: "Lương về chưa?" },
  { role: "assistant", content: "Lương ¥250.000 đã về ngày 25/12." },
  { role: "user", content: "Tổng đầu vào tháng này?" },
];

describe("D63: câu trả lời phải dựa trên dữ liệu vừa tra", () => {
  it("dùng lại số của tin cũ → bị nhắc, gọi công cụ, trả lời theo số mới", async () => {
    const income = ctx.categories.find((c) => c.kind === "income")!;
    const added = await createTransaction({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      type: "income",
      date: TODAY,
      amount: 250_000,
      accountId: FX.accounts.bank,
      note: "tiền tháng 12",
      splits: [{ categoryId: income.id, amount: 250_000 }],
    });
    expect(added.ok).toBe(true);

    const { reply, requests } = await run(
      [
        say("Lương ¥250.000, thu nhập khác ¥0. Tổng ¥250.000."),
        use({ mode: "summary" }),
        say("Đã tính lại."),
      ],
      oldAnswer,
    );
    expect(requests).toHaveLength(3);
    expect(String(requests[1]!.messages.at(-1)!.content)).toContain("250000");
    expect(reply).toMatchObject({ message: "Đã tính lại.", toolsUsed: ["list_transactions"] });

    const summary = lastTool(requests[2]!) as {
      income: number;
      incomeByCategory: { total: number }[];
      incomeItems: { amount: number; date: string; note?: string }[];
    };
    expect(summary.incomeItems).toContainEqual(
      expect.objectContaining({ amount: 250_000, date: TODAY, note: "tiền tháng 12" }),
    );
    expect(summary.incomeItems.reduce((n, x) => n + x.amount, 0)).toBe(summary.income);
    expect(summary.incomeByCategory.reduce((n, x) => n + x.total, 0)).toBe(summary.income);
  });

  it("chỉ nhắc một lần; vẫn không tra thì ghi rõ là chưa kiểm", async () => {
    const { reply, requests } = await run([say("Tổng ¥999.000."), say("Tổng ¥999.000.")]);
    expect(requests).toHaveLength(2);
    expect(reply.message).toContain(UNVERIFIED_NOTE);
  });

  it("lượt nhắc gặp lỗi nhà cung cấp → vẫn trả câu đã có kèm lưu ý", async () => {
    const { reply } = await run([say("Tổng ¥999.000."), new AiProviderError("quá tải", 429)]);
    expect(reply.message).toContain("¥999.000");
    expect(reply.message).toContain(UNVERIFIED_NOTE);
  });

  it("câu không có số tiền, hoặc nhắc lại số người dùng vừa hỏi → không gọi thêm", async () => {
    expect((await run([say("Chào bạn!")])).requests).toHaveLength(1);
    const asked = await run(
      [say("Bạn muốn ghi ¥5.000 vào danh mục nào?")],
      [{ role: "user", content: "Ghi 5000 tiền chợ" }],
    );
    expect(asked.requests).toHaveLength(1);
  });

  it.each([
    [{ period: "tháng này" }, "period"],
    [{ period: "12/2026" }, "period"],
    [{ categoryId: "c999" }, "categoryId"],
    [{ accountId: "Ví lạ" }, "accountId"],
  ])("bộ lọc sai %j → báo lỗi cho model, không trả số của bộ lọc khác", async (args, field) => {
    const { requests } = await run([use({ mode: "summary", ...args }), say("Xong.")]);
    expect(lastTool(requests[1]!)).toEqual({ error: expect.stringContaining(field) });
  });
});
