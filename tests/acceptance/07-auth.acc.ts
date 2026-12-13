/**
 * Kịch bản 13 · Không có session: mọi action trả UNAUTHORIZED, mọi query redirect /login,
 * và không chạm DB (`getDb` không được gọi) (spec §7, D8).
 * Danh sách hàm lấy động từ các module, nên action/query mới thêm cũng được kiểm.
 */
import { beforeEach, describe, expect, it } from "vitest";
import * as accounts from "@/server/actions/accounts";
import * as budget from "@/server/actions/budget";
import * as categories from "@/server/actions/categories";
import * as planned from "@/server/actions/planned";
import * as settings from "@/server/actions/settings";
import * as transactions from "@/server/actions/transactions";
import * as qAccounts from "@/server/queries/accounts";
import * as qBudget from "@/server/queries/budget";
import * as qCashflow from "@/server/queries/cashflow";
import * as qOverview from "@/server/queries/overview";
import * as qReference from "@/server/queries/reference";
import * as qSettings from "@/server/queries/settings";
import * as qTransactions from "@/server/queries/transactions";
import { key, withFreshDb } from "./support/app";
import { harness } from "./support/state";

withFreshDb();

type Fn = (...args: unknown[]) => Promise<unknown>;
const fns = (mods: Record<string, Record<string, unknown>>) =>
  Object.entries(mods).flatMap(([mod, m]) =>
    Object.entries(m)
      .filter(([, v]) => typeof v === "function")
      .map(([name, fn]) => [`${mod}.${name}`, fn as Fn] as const),
  );

const ACTIONS = fns({ accounts, budget, categories, planned, settings, transactions });
const QUERIES = fns({
  accounts: qAccounts,
  budget: qBudget,
  cashflow: qCashflow,
  overview: qOverview,
  reference: qReference,
  settings: qSettings,
  transactions: qTransactions,
});

/** Input hợp lệ về hình dạng, để lỗi (nếu có) không phải do VALIDATION che mất. */
const plausibleInput = {
  idempotencyKey: key(),
  id: "x",
  periodStart: "2026-11-25",
  date: "2026-12-01",
  accountId: "x",
  amount: 1000,
};

beforeEach(() => {
  harness.auth.mode = "anon";
  harness.getDb.mockClear();
});

describe("13 · Không có session", () => {
  it("có ít nhất các action/query của Đợt 1", () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(25);
    expect(QUERIES.length).toBeGreaterThanOrEqual(9);
  });

  it.each(ACTIONS)("action %s → UNAUTHORIZED, không chạm DB", async (_name, fn) => {
    const res = (await fn(plausibleInput)) as { ok: boolean; error?: { code: string } };
    expect(res.ok).toBe(false);
    expect(res.error?.code).toBe("UNAUTHORIZED");
    expect(harness.getDb).not.toHaveBeenCalled();
  });

  it.each(QUERIES)("query %s → redirect /login, không chạm DB", async (_name, fn) => {
    await expect(fn({})).rejects.toThrow(/NEXT_REDIRECT/);
    expect(harness.getDb).not.toHaveBeenCalled();
  });
});
