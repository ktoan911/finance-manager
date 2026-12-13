/**
 * Kiểm định vòng 2 backend (docs/reviews/w1-backend.md): nguyên tử, idempotency khi gửi song song,
 * nhiều client trên cùng một file DB (mô phỏng nhiều instance/tiến trình), và migration khi DB đã
 * có dữ liệu.
 */
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb, type Db } from "@/db/create-client";
import { advanceBudget } from "@/server/actions/budget";
import { cancelPlannedItem } from "@/server/actions/planned";
import { createTransaction, createTransfer } from "@/server/actions/transactions";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getOverview } from "@/server/queries/overview";
import { listTransactions } from "@/server/queries/transactions";
import { buildFixture } from "@/fixtures";
import { insertFixture } from "@/fixtures/insert-fixture";
import { addPlanned, expectOk, key, onboard, setToday } from "../acceptance/support/app";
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

let t: TestDb;
const extra: Db[] = [];
beforeEach(async () => {
  t = await createTestDb();
  state.dbs = [t.db];
  state.next = 0;
  setToday("2026-12-13");
});
afterEach(() => {
  for (const d of extra.splice(0)) d.$client.close();
  t.cleanup();
  delete process.env.APP_FIXED_NOW;
});

const expense = (accountId: string, categoryId: string, amount: number, idempotencyKey = key()) =>
  createTransaction({
    moneyEpoch: 0,
    type: "expense",
    idempotencyKey,
    date: "2026-12-01",
    accountId,
    amount,
    splits: [{ categoryId, amount }],
  });

async function count(sql: string) {
  const r = await t.db.$client.execute(sql);
  return Number(Object.values(r.rows[0] ?? {})[0]);
}

describe("nguyên tử", () => {
  it("lỗi sau khi đã chèn giao dịch (khớp vào kế hoạch đã hủy) → rollback cả giao dịch lẫn dòng tách", async () => {
    const ids = await onboard();
    const plan = await addPlanned({
      date: "2026-12-15",
      direction: "out",
      amount: 1_000,
      accountId: ids.acc.bank,
      label: "x",
    });
    expectOk(await cancelPlannedItem({ id: plan.id }));
    const res = await createTransaction({
      moneyEpoch: 0,
      type: "expense",
      idempotencyKey: key(),
      date: "2026-12-01",
      accountId: ids.acc.bank,
      amount: 1_000,
      splits: [{ categoryId: ids.cat.dining, amount: 1_000 }],
      plannedItemId: plan.id,
    });
    expect(res.ok ? "ok" : res.error.code).toBe("CONFLICT");
    expect(await count("SELECT COUNT(*) FROM transactions")).toBe(0);
    expect(await count("SELECT COUNT(*) FROM transaction_splits")).toBe(0);
  });
});

describe("gửi song song, một client", () => {
  it("30 giao dịch khác key + 10 lần cùng một key → 31 giao dịch, mọi lần ok", async () => {
    const ids = await onboard();
    const k = key();
    const results = await Promise.all([
      ...Array.from({ length: 30 }, (_, i) => expense(ids.acc.bank, ids.cat.dining, 100 + i)),
      ...Array.from({ length: 10 }, () => expense(ids.acc.bank, ids.cat.dining, 999, k)),
    ]);
    for (const r of results) expectOk(r);
    expect(await count("SELECT COUNT(*) FROM transactions")).toBe(31);
    expect(results.slice(30).filter((r) => r.ok && !r.replayed)).toHaveLength(1);
  });
});

describe("nhiều client trên cùng file DB (mô phỏng 3 instance)", () => {
  it("ghi song song xen kẽ 3 client: không lỗi, không trùng; đọc song song không lỗi", async () => {
    const ids = await onboard();
    for (let i = 0; i < 2; i++) extra.push(await createDb({ url: t.url }));
    state.dbs = [t.db, ...extra];
    // Đếm số lần executor phải mở lại kết nối sau SQLITE_BUSY (chứng tỏ có tranh chấp thật).
    let reconnects = 0;
    for (const d of state.dbs) {
      const orig = d.$client.reconnect.bind(d.$client);
      d.$client.reconnect = async () => {
        reconnects++;
        return orig();
      };
    }
    const k = key();
    const advance = () =>
      advanceBudget({
        moneyEpoch: 0,
        idempotencyKey: k,
        toPeriodStart: "2026-11-25",
        toCategoryId: ids.cat.dining,
        fromPeriodStart: "2026-12-25",
        fromCategoryId: ids.cat.dining,
        amount: 4_000,
        reason: "",
      });
    const writes = [
      ...Array.from({ length: 24 }, (_, i) => expense(ids.acc.cash, ids.cat.groceries, 10 + i)),
      ...Array.from({ length: 6 }, advance),
      ...Array.from({ length: 6 }, () =>
        createTransfer({
          moneyEpoch: 0,
          idempotencyKey: key(),
          date: "2026-12-02",
          fromAccountId: ids.acc.bank,
          toAccountId: ids.acc.pasmo,
          amount: 1_000,
          fee: { amount: 110, categoryId: ids.cat.fees },
        }),
      ),
    ];
    const reads = Array.from({ length: 12 }, (_, i) =>
      i % 2 ? getOverview() : listTransactions({}),
    );
    const settled = await Promise.allSettled([...writes, ...reads]);
    const failures = settled
      .map((s, i) =>
        s.status === "rejected"
          ? `#${i} rejected: ${String(s.reason).slice(0, 120)}`
          : (s.value as { ok?: boolean; error?: { code: string } }).ok === false
            ? `#${i} ${JSON.stringify((s.value as { error: unknown }).error).slice(0, 160)}`
            : null,
      )
      .filter(Boolean);
    expect(failures).toEqual([]);
    console.log(`[review] multi-client: ${reconnects} lần reconnect sau SQLITE_BUSY`);
    expect(reconnects).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) FROM budget_movements WHERE kind = 'advance'")).toBe(1);
    expect(await count("SELECT COUNT(*) FROM transactions WHERE type = 'transfer'")).toBe(6);
    expect(
      await count("SELECT COUNT(*) FROM transactions WHERE fee_of_transaction_id IS NOT NULL"),
    ).toBe(6);
    expect(
      await count(
        "SELECT COUNT(*) FROM transactions WHERE type = 'expense' AND fee_of_transaction_id IS NULL",
      ),
    ).toBe(24);
    const b = await getBudgetPeriod({ anchor: "2026-12-25" });
    expect(b.lines.find((l) => l.category.id === ids.cat.dining)?.remaining).toBe(26_000);
  });
});

describe("migration 0003–0005 trên DB đã có dữ liệu (đạt nếu giữ nguyên số bản ghi)", () => {
  it("áp 0000–0002, nạp fixture, rồi áp phần còn lại: số bản ghi mọi bảng giữ nguyên, FK sạch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "so-tien-mig-"));
    try {
      const all = join(process.cwd(), "drizzle");
      const partial = join(dir, "partial");
      mkdirSync(join(partial, "meta"), { recursive: true });
      const journal = JSON.parse(readFileSync(join(all, "meta", "_journal.json"), "utf8")) as {
        entries: { tag: string }[];
      };
      const early = journal.entries.filter((e) => /^000[0-2]_/.test(e.tag));
      writeFileSync(
        join(partial, "meta", "_journal.json"),
        JSON.stringify({ ...journal, entries: early }),
      );
      for (const f of readdirSync(all))
        if (/^000[0-2]_.*\.sql$/.test(f)) copyFileSync(join(all, f), join(partial, f));

      const db = await createDb({ url: `file:${join(dir, "old.db")}` });
      extra.push(db);
      await migrate(db, { migrationsFolder: partial });
      // Nạp dữ liệu kiểu "đã dùng một thời gian" bằng SQL thô theo schema cũ (0002).
      const fx = buildFixture("2026-12-13");
      const tmp = await createTestDb(); // DB đầy đủ để lấy câu INSERT từ fixture
      await insertFixture(tmp.db, fx);
      const tables = [
        "settings",
        "pay_schedule_history",
        "accounts",
        "goals",
        "categories",
        "transactions",
        "transaction_splits",
        "planned_items",
        "budget_periods",
        "budget_allocations",
        "budget_movements",
      ];
      const counts: Record<string, number> = {};
      for (const table of tables) {
        const cols = (await db.$client.execute(`PRAGMA table_info(${table})`)).rows.map((r) =>
          String(r.name),
        );
        const rows = (
          await tmp.db.$client.execute(
            `SELECT ${cols.map((c) => `"${c}"`).join(",")} FROM ${table}`,
          )
        ).rows;
        // phí trỏ về giao dịch chuyển: chèn giao dịch không có phí trước
        const ordered =
          table === "transactions"
            ? [...rows].sort(
                (a, b) =>
                  Number(a.fee_of_transaction_id !== null) -
                  Number(b.fee_of_transaction_id !== null),
              )
            : rows;
        for (const r of ordered) {
          await db.$client.execute({
            sql: `INSERT INTO ${table} (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
            args: cols.map((c) => r[c] as never),
          });
        }
        counts[table] = rows.length;
      }
      tmp.cleanup();

      await migrate(db, { migrationsFolder: all });
      for (const table of tables) {
        const n = Number(
          (await db.$client.execute(`SELECT COUNT(*) AS n FROM ${table}`)).rows[0]?.n,
        );
        expect(n, table).toBe(counts[table]);
      }
      expect((await db.$client.execute("PRAGMA foreign_key_check")).rows).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
