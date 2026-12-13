/**
 * Đo hiệu năng backend ở quy mô cá nhân (docs/reviews/w1-backend.md, BE-perf).
 * Chỉ chạy khi đặt REVIEW_PERF=1:
 *   REVIEW_PERF=1 pnpm vitest run tests/review/backend-perf.test.ts
 * Tham số: REVIEW_PERF_TX (mặc định 20000), REVIEW_PERF_RUNS (mặc định 5).
 * In: trung vị thời gian mỗi query/action và số câu lệnh SQL (≈ số round-trip trên Turso remote).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Client, InStatement, Transaction } from "@libsql/client";
import { advanceBudget, transferBudget } from "@/server/actions/budget";
import { createTransaction } from "@/server/actions/transactions";
import { getAccounts } from "@/server/queries/accounts";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getCashflow } from "@/server/queries/cashflow";
import { getOverview } from "@/server/queries/overview";
import { getTransaction, listTransactions } from "@/server/queries/transactions";
import { getBudgetMethodConfig } from "@/server/queries/budget-methods";
import { getGoalsList } from "@/server/queries/goals";
import { getComparisonReport } from "@/server/queries/reports";
import { expectOk, key, onboard, setToday, type Ids } from "../acceptance/support/app";
import { createTestDb, type TestDb } from "../support/test-db";
import { state } from "./support/backend-mocks";

vi.mock("@/server/auth/require-owner", async () =>
  (await import("./support/backend-mocks")).ownerMock(),
);
vi.mock("@/db/client", async () => ({
  getDb: (await import("./support/backend-mocks")).state.getDb,
}));
vi.mock("next/cache", async () => (await import("./support/backend-mocks")).nextCacheMock());
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const ENABLED = process.env.REVIEW_PERF === "1";
const N = Number(process.env.REVIEW_PERF_TX ?? 20_000);
const RUNS = Number(process.env.REVIEW_PERF_RUNS ?? 5);

let t: TestDb;
let ids: Ids;
let sampleTxId = "";
let statements = 0;

/** Đếm mọi câu lệnh đi qua client (ngoài và trong transaction). */
function instrument(client: Client) {
  const exec = client.execute.bind(client);
  client.execute = ((stmt: InStatement) => {
    statements++;
    return exec(stmt);
  }) as Client["execute"];
  const txFn = client.transaction.bind(client);
  client.transaction = (async (mode?: "write" | "read" | "deferred") => {
    statements++; // BEGIN
    const tx: Transaction = await txFn(mode);
    const txExec = tx.execute.bind(tx);
    tx.execute = ((stmt: InStatement) => {
      statements++;
      return txExec(stmt);
    }) as Transaction["execute"];
    const commit = tx.commit.bind(tx);
    tx.commit = async () => {
      statements++;
      return commit();
    };
    return tx;
  }) as Client["transaction"];
}

const rows: string[] = [];
async function measure(name: string, fn: () => Promise<unknown>) {
  const times: number[] = [];
  let stmts = 0;
  for (let i = 0; i < RUNS; i++) {
    statements = 0;
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
    stmts = statements;
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)]!;
  rows.push(
    `| ${name} | ${median.toFixed(0)} ms | ${times[0]!.toFixed(0)}–${times.at(-1)!.toFixed(0)} ms | ${stmts} |`,
  );
  return median;
}

describe.skipIf(!ENABLED)(`BE-perf: ${N} giao dịch`, () => {
  beforeAll(async () => {
    t = await createTestDb();
    state.dbs = [t.db];
    setToday("2026-12-13");
    ids = await onboard();
    // Sinh dữ liệu nhanh bằng SQL thô trong một transaction (chỉ để dựng quy mô, không phải đường đo).
    const cats = [ids.cat.dining, ids.cat.groceries, ids.cat.train, ids.cat.shopping, ids.cat.rent];
    const accs = [ids.acc.cash, ids.acc.bank, ids.acc.pasmo, ids.acc.card];
    const start = Date.UTC(2023, 11, 1);
    const days = Math.floor((Date.UTC(2026, 11, 13) - start) / 86_400_000);
    const stmts: InStatement[] = [];
    for (let i = 0; i < N; i++) {
      const date = new Date(start + (i % days) * 86_400_000).toISOString().slice(0, 10);
      const id = `perf_${i}`;
      const amount = 100 + (i % 5000);
      stmts.push({
        sql: "INSERT INTO transactions (id,type,date,amount,account_id,merchant,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)",
        args: [id, "expense", date, amount, accs[i % accs.length]!, `Cửa hàng ${i % 300}`, i, i],
      });
      stmts.push({
        sql: "INSERT INTO transaction_splits (id,transaction_id,category_id,amount,sort_order) VALUES (?,?,?,?,0)",
        args: [`perf_s_${i}`, id, cats[i % cats.length]!, amount],
      });
    }
    // Lùi ngày số dư đầu để giao dịch cũ hợp lệ.
    await t.db.$client.execute("UPDATE accounts SET opening_date = '2023-11-01'");
    await t.db.$client.batch(stmts, "write");
    sampleTxId = "perf_123";
    instrument(t.db.$client);
  }, 600_000);

  afterAll(() => {
    console.log(
      [
        `\nBE-perf: ${N} giao dịch (${2 * N} dòng gồm dòng tách), ${RUNS} lần/đo, DB file local`,
        "| Thao tác | Trung vị | Min–max | Câu lệnh SQL |",
        "|---|---|---|---|",
        ...rows,
      ].join("\n"),
    );
    t?.cleanup();
  });

  it("đo", async () => {
    await measure("getOverview()", () => getOverview());
    await measure("getBudgetPeriod()", () => getBudgetPeriod());
    await measure("getCashflow()", () => getCashflow());
    await measure("getAccounts()", () => getAccounts());
    await measure("listTransactions({}) trang 1", () => listTransactions({}));
    await measure("listTransactions(year 2025)", () =>
      listTransactions({ time: { kind: "year", anchor: "2025-06-01" } }),
    );
    await measure("getTransaction(id)", () => getTransaction(sampleTxId));
    await measure("getGoalsList()", () => getGoalsList());
    await measure("getBudgetMethodConfig()", () => getBudgetMethodConfig());
    await measure("getComparisonReport() (3 kỳ TB)", () => getComparisonReport());
    await measure("getComparisonReport(12 kỳ TB, wallet)", () =>
      getComparisonReport({ averageCount: 12, measure: "wallet" }),
    );
    await measure("createTransaction (expense)", async () =>
      expectOk(
        await createTransaction({
          moneyEpoch: 0,
          type: "expense",
          idempotencyKey: key(),
          date: "2026-12-10",
          accountId: ids.acc.bank,
          amount: 500,
          splits: [{ categoryId: ids.cat.dining, amount: 500 }],
        }),
      ),
    );
    await measure("transferBudget", async () =>
      expectOk(
        await transferBudget({
          moneyEpoch: 0,
          idempotencyKey: key(),
          periodStart: "2026-11-25",
          fromCategoryId: ids.cat.shopping,
          toCategoryId: ids.cat.dining,
          amount: 1,
          reason: "",
        }),
      ),
    );
    await measure("advanceBudget", async () =>
      expectOk(
        await advanceBudget({
          moneyEpoch: 0,
          idempotencyKey: key(),
          toPeriodStart: "2026-11-25",
          toCategoryId: ids.cat.dining,
          fromPeriodStart: "2026-12-25",
          fromCategoryId: ids.cat.dining,
          amount: 1,
          reason: "",
        }),
      ),
    );
    // Kích thước dữ liệu mà loadDataSet kéo về mỗi request (≈ payload qua mạng khi dùng Turso remote).
    let bytes = 0;
    for (const table of ["transactions", "transaction_splits"]) {
      const r = await t.db.$client.execute(`SELECT * FROM ${table}`);
      bytes += JSON.stringify(r.rows).length;
    }
    rows.push(
      `| (kích thước transactions + transaction_splits dạng JSON) | ${(bytes / 1024 / 1024).toFixed(1)} MB | | |`,
    );
    expect(rows.length).toBe(15);
  }, 600_000);
});
