/**
 * D64: hỏi "tổng đầu vào tháng này" rồi "tính thêm mấy khoản tôi cộng trực tiếp vào tiết kiệm tự do",
 * trợ lý không thấy ba khoản bổ sung (giao dịch điều chỉnh số dư) vì tổng hợp chỉ có thu nhập. Kiểm
 * bằng dữ liệu giống ca lỗi, ghi qua đúng các action mà app dùng.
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
import { createLoan, recordLoanPayment } from "@/server/actions/loans";
import { adjustSavings } from "@/server/actions/savings-pool";
import { createTransaction, createTransfer } from "@/server/actions/transactions";
import { MAX_TOOL_RESULT_CHARS, runAssistant } from "@/server/ai/assistant";
import type { ChatCompletionRequest, ChatCompletionResult } from "@/server/ai/chat";
import type { MoneyFlowSide } from "@/server/repo/money-flow";
import type { AssistantContext } from "@/server/ai/tool-types";
import { getAccounts } from "@/server/queries/accounts";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

const TODAY = "2026-12-30";
const PERIOD = "2026-12-15..2027-01-14";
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

interface Flow {
  range: string;
  moneyIn: MoneyFlowSide;
  moneyOut: MoneyFlowSide;
  income: number;
  otherMoves: { date: string; kind: string; amount: number; note?: string }[];
}

/** Model giả gọi một công cụ rồi trả lời; trả kết quả công cụ đúng như model nhận được. */
async function ask(name: string, args: unknown, answer: string, messages: AssistantMessage[]) {
  const requests: ChatCompletionRequest[] = [];
  const script: ChatCompletionResult[] = [
    {
      content: null,
      toolCalls: [
        { id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } },
      ],
      finishReason: "tool_calls",
    },
    { content: answer, toolCalls: [], finishReason: "stop" },
  ];
  const reply = await runAssistant({
    ctx,
    messages,
    inputTokenBudget: 12_000,
    chat: async (request) => {
      requests.push(structuredClone(request));
      return script.shift()!;
    },
  });
  const raw = String(requests[1]!.messages.findLast((m) => m.role === "tool")?.content);
  return { reply, requests, raw };
}
const read = async (name: string, args: unknown): Promise<Flow> =>
  JSON.parse((await ask(name, args, "Xong.", [{ role: "user", content: "?" }])).raw) as Flow;

const kindOf = (side: MoneyFlowSide, kind: string) => side.byKind.find((k) => k.kind === kind);
const base = () => ({ moneyEpoch: ctx.moneyEpoch, idempotencyKey: crypto.randomUUID() });
const cashTotal = async () => (await getAccounts()).accounts.reduce((n, a) => n + a.balance, 0);

async function topUp(amount: number, note: string) {
  const res = await adjustSavings({
    ...base(),
    amount,
    accountId: FX.accounts.bank,
    date: "2026-12-16",
    note,
  });
  expect(res).toMatchObject({ ok: true });
}
const topUps = async () => {
  await topUp(60_000, "quà cưới");
  await topUp(54_500, "tiền cũ");
  await topUp(4_000, "DCOM");
};

describe("D64: trợ lý thấy mọi tiền vào/ra", () => {
  it("đúng hai câu hỏi trong ca lỗi: tổng đầu vào gồm ba khoản bổ sung ¥118.500", async () => {
    const before = await read("list_transactions", { mode: "summary", period: PERIOD });
    await topUps();
    const q1: AssistantMessage[] = [
      { role: "user", content: "Tôi đang hỏi tổng đầu vào tháng này của tôi là bao nhiêu" },
    ];
    const first = await ask("list_transactions", { mode: "summary", period: PERIOD }, "…", q1);
    const summary = JSON.parse(first.raw) as Flow;
    expect(summary.moneyIn.total).toBe(before.moneyIn.total + 118_500);
    expect(kindOf(summary.moneyIn, "Bổ sung Tiết kiệm tự do")).toEqual({
      kind: "Bổ sung Tiết kiệm tự do",
      total: 118_500,
      count: 3,
    });
    // Bổ sung không phải thu nhập.
    expect(summary.income).toBe(before.income);
    expect(
      summary.otherMoves
        .filter((m) => m.kind === "Bổ sung Tiết kiệm tự do")
        .map((m) => [m.date, m.amount, m.note]),
    ).toEqual([
      ["2026-12-16", 60_000, "quà cưới"],
      ["2026-12-16", 54_500, "tiền cũ"],
      ["2026-12-16", 4_000, "DCOM"],
    ]);

    // Câu thứ hai: số cộng thêm được chấp nhận ngay, không bị nhắc kiểm số.
    const total = summary.moneyIn.total;
    const answer = `Tổng đầu vào ¥${total.toLocaleString("vi-VN")}, gồm bổ sung ¥118.500.`;
    const second = await ask("list_transactions", { mode: "summary", period: PERIOD }, answer, [
      ...q1,
      { role: "assistant", content: "Tổng thu nhập kỳ này là ¥277.001." },
      { role: "user", content: "Tính thêm cả mấy khoản tôi cộng trực tiếp vào tiết kiệm tự do" },
    ]);
    expect(second.requests).toHaveLength(2);
    expect(second.reply.message).toContain("118.500");
    const system = String(second.requests[0]!.messages[0]!.content);
    expect(system).toContain("moneyIn.total");
    expect(system).toContain("KHÔNG phải tài khoản");
  });

  it("đường nào model chọn cũng thấy: danh sách, tìm chữ, lọc adjustment, tổng quan, savings", async () => {
    const before = await read("get_overview", { period: PERIOD });
    await topUps();
    for (const args of [
      { period: PERIOD, limit: 1 },
      { period: PERIOD, q: "tiết kiệm tự do" },
      { period: PERIOD, type: "adjustment" },
    ]) {
      const list = await read("list_transactions", args);
      expect(kindOf(list.moneyIn, "Bổ sung Tiết kiệm tự do")?.total, JSON.stringify(args)).toBe(
        118_500,
      );
    }
    const overview = await read("get_overview", { period: PERIOD });
    expect(overview.moneyIn.total).toBe(before.moneyIn.total + 118_500);
    const savings = (await read("lookup", { what: "savings" })) as unknown as {
      recentTopUps: { amount: number }[];
    };
    expect(savings.recentTopUps.map((a) => a.amount)).toEqual(
      expect.arrayContaining([60_000, 54_500, 4_000]),
    );
  });

  it("mọi loại giao dịch: vào − ra đúng bằng số dư tài khoản thay đổi, từng loại có tên riêng", async () => {
    const day = `${TODAY}..${TODAY}`;
    const flow0 = await read("list_transactions", { mode: "summary", period: day });
    const cash0 = await cashTotal();
    const income = ctx.categories.find((c) => c.kind === "income")!;
    const food = ctx.categories.find((c) => c.kind === "expense")!;
    const ok = async (p: Promise<{ ok: boolean }>) => {
      const res = await p;
      expect(res, JSON.stringify(res)).toMatchObject({ ok: true });
      return res as { ok: true; data: Record<string, never> };
    };
    const tx = (type: "income" | "expense" | "refund", amount: number, categoryId: string) =>
      ok(
        createTransaction({
          ...base(),
          type,
          date: TODAY,
          amount,
          accountId: FX.accounts.bank,
          splits: [{ categoryId, amount }],
        }),
      );
    await tx("income", 200_000, income.id);
    await tx("expense", 9_000, food.id);
    await tx("refund", 2_000, food.id);
    for (const amount of [7_000, -3_000])
      await ok(
        createTransaction({
          ...base(),
          type: "adjustment",
          date: TODAY,
          amount,
          accountId: FX.accounts.bank,
        }),
      );
    for (const amount of [5_000, -1_000])
      await ok(adjustSavings({ ...base(), amount, accountId: FX.accounts.bank, date: TODAY }));
    const other = ctx.accounts.find((a) => a.type === "cash" && !a.archived)!;
    await ok(
      createTransfer({
        ...base(),
        date: TODAY,
        amount: 6_000,
        fromAccountId: FX.accounts.bank,
        toAccountId: other.id,
      }),
    );
    const lend = async (direction: "lent" | "borrowed", principal: number, pay: number) => {
      const res = await ok(
        createLoan({
          ...base(),
          direction,
          counterpartyKind: "person",
          counterpartyName: direction === "lent" ? "An" : "Bình",
          amount: principal,
          startDate: TODAY,
          recordDisbursement: true,
          accountId: FX.accounts.bank,
        }) as Promise<{ ok: boolean }>,
      );
      const loan = (res.data as unknown as { loan: { id: string } }).loan;
      await ok(
        recordLoanPayment({
          ...base(),
          loanId: loan.id,
          date: TODAY,
          amount: pay,
          accountId: FX.accounts.bank,
        }),
      );
    };
    await lend("lent", 10_000, 4_000);
    await lend("borrowed", 30_000, 8_000);

    const flow = await read("list_transactions", { mode: "summary", period: day });
    const delta = (side: "moneyIn" | "moneyOut", kind: string) =>
      (kindOf(flow[side], kind)?.total ?? 0) - (kindOf(flow0[side], kind)?.total ?? 0);
    expect({
      income: delta("moneyIn", "Thu nhập"),
      topUp: delta("moneyIn", "Bổ sung Tiết kiệm tự do"),
      up: delta("moneyIn", "Điều chỉnh tăng số dư"),
      repaid: delta("moneyIn", "Người khác trả nợ"),
      borrowed: delta("moneyIn", "Đi vay"),
      spent: delta("moneyOut", "Chi tiêu"),
      takenOut: delta("moneyOut", "Lấy ra từ Tiết kiệm tự do"),
      down: delta("moneyOut", "Điều chỉnh giảm số dư"),
      lent: delta("moneyOut", "Cho vay"),
      paid: delta("moneyOut", "Trả nợ"),
    }).toEqual({
      income: 200_000,
      topUp: 5_000,
      up: 7_000,
      repaid: 4_000,
      borrowed: 30_000,
      spent: 7_000,
      takenOut: 1_000,
      down: 3_000,
      lent: 10_000,
      paid: 8_000,
    });
    const net = (f: Flow) => f.moneyIn.total - f.moneyOut.total;
    expect(net(flow) - net(flow0)).toBe((await cashTotal()) - cash0);
  });

  it("tính đến hết hôm nay; khoản ghi trước cho ngày sau nêu riêng", async () => {
    const before = await read("list_transactions", { mode: "summary", period: PERIOD });
    const income = ctx.categories.find((c) => c.kind === "income")!;
    const res = await createTransaction({
      ...base(),
      type: "income",
      date: "2027-01-05",
      amount: 12_345,
      accountId: FX.accounts.bank,
      splits: [{ categoryId: income.id, amount: 12_345 }],
    });
    expect(res).toMatchObject({ ok: true });
    const after = (await read("list_transactions", { mode: "summary", period: PERIOD })) as Flow & {
      recordedAfterToday: { moneyIn: number };
    };
    expect(after.moneyIn.total).toBe(before.moneyIn.total);
    expect(after.recordedAfterToday.moneyIn).toBeGreaterThanOrEqual(12_345);
  });

  it("kỳ nhiều giao dịch: kết quả dài bị cắt thì vẫn còn nguyên phần tiền vào/ra", async () => {
    await topUps();
    const { raw } = await ask("list_transactions", { mode: "summary", period: "year" }, "Xong.", [
      { role: "user", content: "?" },
    ]);
    expect(raw.indexOf('"otherMoves"')).toBeGreaterThan(raw.indexOf('"moneyOut"'));
    expect(raw.indexOf('"income"')).toBeLessThan(MAX_TOOL_RESULT_CHARS);
  });
});
