import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result, TransactionResult } from "@/contracts";
import { flushQueue, queuedItems, withOfflineQueue } from "./offline-queue";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
    dispatchEvent: () => true,
  });
  vi.stubGlobal("navigator", { onLine: true });
});
afterEach(() => vi.unstubAllGlobals());

const okResult = { ok: true, data: {} } as unknown as Result<TransactionResult>;
const input = (key: string) =>
  ({
    moneyEpoch: 0,
    idempotencyKey: key,
    type: "expense",
    date: "2026-12-24",
    amount: 500,
    accountId: "acc",
    splits: [{ categoryId: "cat", amount: 500 }],
  }) as never;

describe("D56: hàng đợi khi mất mạng", () => {
  it("mất mạng (lỗi fetch) thì xếp hàng, có mạng gửi lại đúng khóa và xóa khỏi máy", async () => {
    const failing = withOfflineQueue("transaction", async () => {
      throw new TypeError("Failed to fetch");
    });
    const r = await failing(input("k1"));
    expect(r).toMatchObject({ ok: false, error: { code: "OFFLINE_QUEUED" } });
    expect(queuedItems().map((x) => x.id)).toEqual(["k1"]);
    // Gửi lại cùng khóa không nhân đôi trong hàng đợi.
    await failing(input("k1"));
    expect(queuedItems()).toHaveLength(1);

    const sent: string[] = [];
    const out = await flushQueue({
      createTransaction: async (i) => {
        sent.push((i as { idempotencyKey: string }).idempotencyKey);
        return okResult;
      },
      createTransfer: async () => okResult,
    });
    expect(out).toEqual({ sent: 1, failed: 0, remaining: 0 });
    expect(sent).toEqual(["k1"]);
  });

  it("đang offline thì không gọi máy chủ; máy chủ từ chối thì giữ lại kèm lý do", async () => {
    vi.stubGlobal("navigator", { onLine: false });
    const action = vi.fn(async () => okResult);
    expect(await withOfflineQueue("transaction", action)(input("k2"))).toMatchObject({
      error: { code: "OFFLINE_QUEUED" },
    });
    expect(action).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", { onLine: true });
    const out = await flushQueue({
      createTransaction: async () => ({
        ok: false,
        error: { code: "VALIDATION", message: "Tài khoản đã lưu trữ" },
      }),
      createTransfer: async () => okResult,
    });
    expect(out).toEqual({ sent: 0, failed: 1, remaining: 1 });
    expect(queuedItems()[0]!.lastError).toBe("Tài khoản đã lưu trữ");
  });

  it("máy chủ trả lỗi (không phải mạng) thì báo lỗi như bình thường", async () => {
    const r = await withOfflineQueue("transaction", async () => ({
      ok: false as const,
      error: { code: "VALIDATION" as const, message: "Sai" },
    }))(input("k3"));
    expect(r).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect(queuedItems()).toEqual([]);
  });
});
