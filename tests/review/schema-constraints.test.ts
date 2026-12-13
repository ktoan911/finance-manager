/**
 * Kiểm định độc lập vòng 1 (docs/reviews/w1-security.md): ràng buộc DB so với D3/D5/D6/D6a.
 *
 * Quy ước:
 * - `it(...)`        : ràng buộc ĐÃ đúng (đạt), giữ làm test hồi quy.
 * - `it.fails(...)`  : tái hiện LỖI. Thân test viết theo hành vi MONG ĐỢI nên hiện đang fail ⇒ Vitest báo xanh.
 *                     Khi kỹ sư sửa xong, test này sẽ "pass ngoài dự kiến" và Vitest báo đỏ: đổi `it.fails`
 *                     thành `it` để giữ làm test hồi quy. Mã lỗi SEC-x ghi trong tên test.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../support/test-db";

let t: TestDb;
const run = (sql: string, args: (string | number | null)[] = []) =>
  t.db.$client.execute({ sql, args });
const one = async (sql: string, args: (string | number | null)[] = []) =>
  (await run(sql, args)).rows[0] as Record<string, unknown> | undefined;

async function seed() {
  await run(
    `INSERT INTO accounts (id, name, type, opening_balance, opening_date, include_in_cashflow, created_at, updated_at)
     VALUES ('bank','Ngân hàng chính','bank',0,'2026-11-25',1,0,0),
            ('cash','Tiền mặt','cash',0,'2026-11-25',1,0,0)`,
  );
  await run(
    `INSERT INTO categories (id, name, kind, spending_group, created_at, updated_at)
     VALUES ('eat','Ăn ngoài','expense','flexible',0,0), ('shop','Mua sắm','expense','flexible',0,0),
            ('salary','Thu nhập','income',NULL,0,0)`,
  );
  await run(
    `INSERT INTO budget_periods (id, start, end_exclusive, mode, created_at)
     VALUES ('A','2026-11-25','2026-12-25','pay_period',0), ('B','2026-12-25','2027-01-25','pay_period',0)`,
  );
}

const tx = (id: string, type: string, amount: unknown, extra: Record<string, unknown> = {}) => {
  const row: Record<string, unknown> = {
    id,
    type,
    date: "2026-12-01",
    amount,
    account_id: "bank",
    to_account_id: type === "transfer" ? "cash" : null,
    created_at: 0,
    updated_at: 0,
    ...extra,
  };
  const cols = Object.keys(row);
  return run(
    `INSERT INTO transactions (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
    cols.map((c) => row[c] as string | number | null),
  );
};

const movement = (id: string, kind: string, extra: Record<string, unknown>) => {
  const row: Record<string, unknown> = {
    id,
    kind,
    amount: 1000,
    idempotency_key: `key-${id}`,
    created_at: 0,
    ...extra,
  };
  const cols = Object.keys(row);
  return run(
    `INSERT INTO budget_movements (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
    cols.map((c) => row[c] as string | number | null),
  );
};

beforeEach(async () => {
  t = await createTestDb();
  await seed();
});
afterEach(() => t.cleanup());

describe("review: ràng buộc đã đúng (đạt)", () => {
  it("amount ≤ 0 bị chặn với income/expense/transfer/refund; adjustment = 0 bị chặn", async () => {
    for (const type of ["income", "expense", "transfer", "refund"]) {
      await expect(tx(`n-${type}`, type, -1)).rejects.toThrow(/CHECK/);
      await expect(tx(`z-${type}`, type, 0)).rejects.toThrow(/CHECK/);
    }
    await expect(tx("adj0", "adjustment", 0)).rejects.toThrow(/CHECK/);
    await expect(tx("adjneg", "adjustment", -500)).resolves.toBeDefined();
  });

  it("|amount| > 1e12 bị chặn", async () => {
    await expect(tx("big", "expense", 1_000_000_000_001)).rejects.toThrow(/CHECK/);
  });

  it("transfer cùng tài khoản bị chặn; transfer thiếu đích bị chặn; non-transfer có đích bị chặn", async () => {
    await expect(tx("same", "transfer", 100, { to_account_id: "bank" })).rejects.toThrow(/CHECK/);
    await expect(tx("nodst", "transfer", 100, { to_account_id: null })).rejects.toThrow(/CHECK/);
    await expect(tx("exp-dst", "expense", 100, { to_account_id: "cash" })).rejects.toThrow(/CHECK/);
  });

  it("idempotency_key UNIQUE ở DB (transactions, planned_items, budget_movements)", async () => {
    await tx("i1", "expense", 100, { idempotency_key: "k" });
    await expect(tx("i2", "expense", 100, { idempotency_key: "k" })).rejects.toThrow(/UNIQUE/);
    await movement("m1", "adjustment", {
      to_period_id: "A",
      to_category_id: "eat",
      idempotency_key: "mk",
    });
    await expect(
      movement("m2", "adjustment", {
        to_period_id: "A",
        to_category_id: "eat",
        idempotency_key: "mk",
      }),
    ).rejects.toThrow(/UNIQUE/);
  });

  it("rollover chỉ một lần cho (kỳ, danh mục) và cho (kỳ, Chưa phân bổ)", async () => {
    await movement("r1", "rollover", {
      from_period_id: "A",
      from_category_id: "eat",
      to_period_id: "B",
      to_category_id: "eat",
    });
    await expect(
      movement("r2", "rollover", {
        from_period_id: "A",
        from_category_id: "eat",
        to_period_id: "B",
        to_category_id: "eat",
      }),
    ).rejects.toThrow(/UNIQUE/);
    await movement("r3", "rollover", { from_period_id: "A", to_period_id: "B" });
    await expect(
      movement("r4", "rollover", { from_period_id: "A", to_period_id: "B" }),
    ).rejects.toThrow(/UNIQUE/);
  });

  it("mỗi movement chỉ đảo được một lần (reverses_movement_id UNIQUE)", async () => {
    await movement("t1", "transfer", {
      from_period_id: "A",
      from_category_id: "shop",
      to_period_id: "A",
      to_category_id: "eat",
    });
    await movement("rv1", "reversal", {
      reverses_movement_id: "t1",
      from_period_id: "A",
      from_category_id: "shop",
      to_period_id: "A",
      to_category_id: "eat",
    });
    await expect(
      movement("rv2", "reversal", {
        reverses_movement_id: "t1",
        from_period_id: "A",
        from_category_id: "shop",
        to_period_id: "A",
        to_category_id: "eat",
      }),
    ).rejects.toThrow(/UNIQUE/);
  });

  it("budget_allocations UNIQUE(period, category) và amount ≥ 0", async () => {
    await run(
      `INSERT INTO budget_allocations (id, period_id, category_id, amount, created_at, updated_at) VALUES ('a1','A','eat',30000,0,0)`,
    );
    await expect(
      run(
        `INSERT INTO budget_allocations (id, period_id, category_id, amount, created_at, updated_at) VALUES ('a2','A','eat',1,0,0)`,
      ),
    ).rejects.toThrow(/UNIQUE/);
    await expect(
      run(
        `INSERT INTO budget_allocations (id, period_id, category_id, amount, created_at, updated_at) VALUES ('a3','B','eat',-1,0,0)`,
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it("FK được kiểm, kể cả sau một db.transaction() (libsql mở kết nối mới nhưng foreign_keys mặc định = 1)", async () => {
    await expect(tx("fk", "expense", 100, { account_id: "khong-ton-tai" })).rejects.toThrow(
      /FOREIGN KEY/,
    );
    await t.db.transaction(async (trx) => {
      await trx.run("SELECT 1" as never);
    });
    const fk = await one("PRAGMA foreign_keys");
    expect(Number(Object.values(fk ?? {})[0])).toBe(1);
    await expect(tx("fk2", "expense", 100, { account_id: "khong-ton-tai" })).rejects.toThrow(
      /FOREIGN KEY/,
    );
  });
});

describe("review: lỗi tái hiện (it.fails = đang lỗi)", () => {
  it.fails("SEC-3: amount không nguyên (1.5) bị DB từ chối", async () => {
    await expect(tx("real", "expense", 1.5)).rejects.toThrow(/CHECK/);
  });

  it.fails("SEC-3: amount kiểu TEXT ('100abc') bị DB từ chối", async () => {
    await expect(tx("text", "expense", "100abc")).rejects.toThrow(/CHECK/);
  });

  it.fails("SEC-3: dòng tách có số thực (99.5) bị từ chối", async () => {
    await tx("e1", "expense", 100);
    await expect(
      run(
        `INSERT INTO transaction_splits (id, transaction_id, category_id, amount) VALUES ('s1','e1','eat',99.5)`,
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it.fails("SEC-5: ngày không hợp lệ ('2026-19-39', '2026-02-30') bị từ chối", async () => {
    await expect(tx("d1", "expense", 100, { date: "2026-19-39" })).rejects.toThrow(/CHECK/);
    await expect(tx("d2", "expense", 100, { date: "2026-02-30" })).rejects.toThrow(/CHECK/);
  });

  it("SEC-4 (đã sửa ở 0002_category_default_limit): categories có cột default_limit (D6a)", async () => {
    const cols = (await run("PRAGMA table_info(categories)")).rows.map((r) => String(r.name));
    expect(cols).toContain("default_limit");
  });

  it.fails("SEC-6: budget_movements chỉ thêm — UPDATE/DELETE bị DB từ chối", async () => {
    await movement("u1", "adjustment", { to_period_id: "A", to_category_id: "eat" });
    await expect(
      run("UPDATE budget_movements SET amount = 999999 WHERE id = 'u1'"),
    ).rejects.toThrow();
  });

  it.fails(
    "SEC-7: transfer/adjustment không được có dòng tách (sẽ bị tính vào chi tiêu)",
    async () => {
      await tx("tr", "transfer", 5000);
      await expect(
        run(
          `INSERT INTO transaction_splits (id, transaction_id, category_id, amount) VALUES ('s-tr','tr','eat',5000)`,
        ),
      ).rejects.toThrow();
    },
  );

  it.fails("SEC-7: phí chuyển phải trỏ tới giao dịch transfer", async () => {
    await tx("e-parent", "expense", 100);
    await expect(tx("fee", "expense", 10, { fee_of_transaction_id: "e-parent" })).rejects.toThrow();
  });
});
