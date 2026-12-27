/**
 * D60: /api/agent chạy với cổng chủ sở hữu, query và action thật trên DB đã migrate + fixture. Không có
 * phiên đăng nhập nào: chỉ khóa HUB_API_KEY mở được cửa, và chỉ trong route này.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import type { LocalDate } from "@/domain/dates";
import { buildFixture } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { createTestDb, type TestDb } from "../support/test-db";

const KEY = "k".repeat(40);
const state = vi.hoisted(() => ({
  db: null as unknown as Db,
  key: undefined as string | undefined,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("@/server/auth/auth", () => ({
  getAuth: async () => ({ api: { getSession: async () => null } }),
}));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/env", () => ({
  getServerEnv: () => ({ OWNER_EMAIL: "owner@example.com", HUB_API_KEY: state.key }),
}));

import { POST } from "@/app/api/agent/route";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { listTransactions } from "@/server/queries/transactions";

const TODAY = "2026-12-13";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

async function send(body: unknown, key: string | null = KEY) {
  const res = await POST(
    new Request("https://so-tien.test/api/agent", {
      method: "POST",
      headers: key === null ? {} : { authorization: `Bearer ${key}` },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }) as never,
  );
  return { status: res.status, headers: res.headers, body: await res.json() };
}

beforeAll(async () => {
  process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture(TODAY as LocalDate));
  state.key = KEY;
});
afterAll(() => {
  t.cleanup();
  if (previousFixedNow === undefined) delete process.env.APP_FIXED_NOW;
  else process.env.APP_FIXED_NOW = previousFixedNow;
});

const lunch = async () => {
  const { body: m } = await send({ op: "manifest" });
  const alias = (re: RegExp) => re.exec(m.instructions)![1]!;
  const r = await send({
    op: "call",
    tool: "propose_transaction",
    args: {
      action: "create",
      type: "expense",
      amount: 850,
      date: TODAY,
      accountId: alias(/\b(a\d+) /),
      categoryId: alias(/Danh mục chi: (c\d+) /),
      note: "ăn trưa",
    },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.proposal as { kind: string; title: string; input: Record<string, unknown> };
};
const noted = async () => {
  const r = await send({ op: "call", tool: "list_transactions", args: { q: "ăn trưa" } });
  return r.body.data.totalCount as number;
};

describe("/api/agent: cổng", () => {
  it("từ chối khi thiếu khóa, sai khóa hoặc server chưa đặt khóa", async () => {
    expect((await send({ op: "manifest" }, null)).status).toBe(401);
    expect((await send({ op: "manifest" }, "x".repeat(40))).status).toBe(401);
    state.key = undefined;
    expect((await send({ op: "manifest" }, "undefined")).status).toBe(401);
    state.key = KEY;
  });

  it("ngữ cảnh agent không lọt ra ngoài route", async () => {
    expect((await send({ op: "manifest" })).status).toBe(200);
    expect(await requireOwnerForAction()).toMatchObject({ ok: false });
    await expect(listTransactions({})).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("trả 400 cho JSON hỏng, op lạ; không cache", async () => {
    expect((await send("{")).status).toBe(400);
    expect((await send({ op: "drop" })).status).toBe(400);
    const r = await send({ op: "call" });
    expect(r.status).toBe(400);
    expect(r.headers.get("cache-control")).toContain("no-store");
  });
});

describe("/api/agent: công cụ", () => {
  it("manifest kể công cụ và danh mục, không có công cụ đổi cài đặt", async () => {
    const { body } = await send({ op: "manifest" });
    expect(body.protocol).toBe("agent/v1");
    const names = body.tools.map((x: { name: string }) => x.name);
    expect(names).toContain("list_transactions");
    expect(names).toContain("propose_transaction");
    expect(names).not.toContain("propose_settings");
  });

  it("đề xuất không ghi; xác nhận ghi đúng một lần; hoàn tác xóa khoản vừa ghi", async () => {
    const before = await noted();
    const proposal = await lunch();
    expect(proposal.title).toContain("850");
    expect(await noted()).toBe(before);

    const execute = {
      op: "execute",
      kind: proposal.kind,
      input: proposal.input,
      idempotencyKey: crypto.randomUUID(),
    };
    const first = await send(execute);
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.undo.kind).toBe("deleteTransaction");
    expect((await send(execute)).status).toBe(200);
    expect(await noted()).toBe(before + 1);

    expect((await send({ op: "undo", ...first.body.undo })).status).toBe(200);
    expect(await noted()).toBe(before);
  });

  it("xóa rồi hoàn tác thì giao dịch trở lại", async () => {
    const proposal = await lunch();
    const made = await send({ op: "execute", ...proposal, idempotencyKey: crypto.randomUUID() });
    const n = await noted();
    const del = await send({
      op: "call",
      tool: "propose_transaction",
      args: { action: "delete", id: made.body.undo.input.id },
    });
    const gone = await send({
      op: "execute",
      kind: del.body.proposal.kind,
      input: del.body.proposal.input,
      idempotencyKey: crypto.randomUUID(),
    });
    expect(gone.body.undo.kind).toBe("restoreTransaction");
    expect(await noted()).toBe(n - 1);
    expect((await send({ op: "undo", ...gone.body.undo })).status).toBe(200);
    expect(await noted()).toBe(n);
  });

  it("đối số sai trả 400 kèm lý do; công cụ lạ 404; đổi cài đặt 403", async () => {
    const bad = await send({
      op: "call",
      tool: "propose_transaction",
      args: { action: "create", type: "expense", amount: -5 },
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.message).not.toBe("");
    expect((await send({ op: "call", tool: "propose_settings", args: {} })).status).toBe(404);
    const blocked = await send({
      op: "execute",
      kind: "updateSettings",
      input: {},
      idempotencyKey: crypto.randomUUID(),
    });
    expect(blocked.status).toBe(403);
  });

  it("bấm xác nhận hai lần chỉ tạo một quỹ", async () => {
    const { body } = await send({
      op: "call",
      tool: "propose_goal",
      args: { action: "create", name: "Mua máy ảnh", targetAmount: 100_000 },
    });
    const execute = {
      op: "execute",
      kind: body.proposal.kind,
      input: body.proposal.input,
      idempotencyKey: crypto.randomUUID(),
    };
    expect((await send(execute)).status).toBe(200);
    expect((await send(execute)).status).toBe(200);
    const goals = await state.db.query.goals.findMany();
    expect(goals.filter((g) => g.name === "Mua máy ảnh")).toHaveLength(1);
  });

  it("số lẻ và danh mục sai loại bị chặn từ lúc đề xuất, kèm lý do để AI sửa", async () => {
    const manifest = await send({ op: "manifest" });
    const income = /Danh mục thu: (c\d+)/.exec(manifest.body.instructions)![1];
    const create = { action: "create", type: "expense", accountId: "a1", categoryId: "c2" };
    for (const args of [
      { ...create, amount: 850.5 },
      { ...create, amount: 850, categoryId: income },
    ]) {
      const r = await send({ op: "call", tool: "propose_transaction", args });
      expect(r.status, JSON.stringify(r.body)).toBe(400);
      expect(r.body.error.code).toBe("VALIDATION");
    }
  });

  it("lịch định kỳ: thẻ ghi rõ cách lặp; ngày không thuộc lịch bị chặn lúc đề xuất", async () => {
    const made = await send({
      op: "call",
      tool: "propose_recurring",
      args: {
        action: "create",
        kind: "bill",
        name: "Netflix",
        amount: 1500,
        accountId: "a1",
        categoryId: "c2",
        frequency: { kind: "monthly", dayOfMonth: 5 },
        startDate: "2027-01-05",
      },
    });
    expect(made.body.proposal.details[1]).toBe("Lặp: Hằng tháng ngày 5 · từ 2027-01-05");
    const { kind, input } = made.body.proposal;
    await send({ op: "execute", kind, input, idempotencyKey: crypto.randomUUID() });
    const list = await send({ op: "call", tool: "lookup", args: { what: "recurring" } });
    const id = list.body.data.rules.find((r: { name: string }) => r.name === "Netflix").id;
    for (const action of ["paid", "skip", "modify_once"]) {
      const args = { action, id, amount: 900 };
      const wrong = await send({
        op: "call",
        tool: "propose_recurring",
        args: { ...args, date: "2027-01-06" },
      });
      expect(wrong.status, action).toBe(400);
      expect(wrong.body.error.message).toContain("2027-01-05");
      const right = await send({
        op: "call",
        tool: "propose_recurring",
        args: { ...args, date: "2027-01-05" },
      });
      expect(right.status, JSON.stringify(right.body)).toBe(200);
    }
  });
});
