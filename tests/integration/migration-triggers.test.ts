/**
 * Trigger của 0004 (SEC-6/SEC-7) phải còn sau 0006 (tái tạo budget_movements/transaction_splits)
 * nhờ 0007 tạo lại; trigger chéo bảng Đợt 2/3 của 0007 phải chặn dữ liệu sai.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "../support/test-db";

let t: TestDb;
const exec = (sql: string) => t.db.$client.execute(sql);
const triggerNames = (file: string) =>
  [
    ...readFileSync(join(process.cwd(), "drizzle", file), "utf8").matchAll(
      /CREATE TRIGGER `([^`]+)`/g,
    ),
  ].map((m) => m[1]);

beforeAll(async () => {
  t = await createTestDb();
  await exec(
    "INSERT INTO accounts (id,name,type,opening_balance,opening_date,include_in_cashflow,sort_order,created_at,updated_at) VALUES ('bank','Ngân hàng','bank',0,'2026-11-01',1,0,0,0), ('card','Thẻ','credit_card',0,'2026-11-01',0,1,0,0), ('cash','Tiền mặt','cash',0,'2026-11-01',1,2,0,0)",
  );
  await exec(
    "INSERT INTO categories (id,name,kind,spending_group,rollover_policy,sort_order,created_at,updated_at) VALUES ('dining','Ăn ngoài','expense','flexible','carry',0,0,0)",
  );
  await exec(
    "INSERT INTO budget_periods (id,start,end_exclusive,mode,is_transition,status,created_at) VALUES ('A','2026-11-25','2026-12-25','pay_period',0,'open',0)",
  );
  await exec(
    "INSERT INTO goals (id,name,sort_order,created_at,updated_at) VALUES ('travel','Quỹ du lịch',0,0,0)",
  );
  await exec(
    "INSERT INTO transactions (id,type,date,amount,account_id,to_account_id,created_at,updated_at) VALUES ('meal','expense','2026-12-01',6000,'card',NULL,0,0), ('pay','transfer','2026-12-10',6000,'bank','card',0,0), ('ref','refund','2026-12-11',1000,'card',NULL,0,0), ('cashout','transfer','2026-12-12',1000,'bank','cash',0,0)",
  );
  await exec(
    "INSERT INTO transaction_splits (id,transaction_id,category_id,amount,sort_order) VALUES ('meal_1','meal','dining',6000,0)",
  );
});
afterAll(() => t?.cleanup());

describe("migration triggers", () => {
  it("every trigger of 0004 and 0007 exists after all migrations", async () => {
    const res = await exec("SELECT name FROM sqlite_master WHERE type = 'trigger'");
    const existing = new Set(res.rows.map((r) => String(r.name)));
    const expected = [
      ...triggerNames("0004_ledger_triggers.sql"),
      ...triggerNames("0007_wave23_triggers.sql"),
    ];
    expect(expected.length).toBeGreaterThan(25);
    for (const name of expected) expect(existing, name).toContain(name);
  });

  it("SEC-6: budget_movements stays append-only (goal kinds included)", async () => {
    await exec(
      "INSERT INTO budget_movements (id,kind,from_period_id,from_category_id,to_goal_id,amount,reason,idempotency_key,created_at) VALUES ('hold','goal_hold','A','dining','travel',500,'','k-hold',0)",
    );
    await exec(
      "INSERT INTO budget_movements (id,kind,from_goal_id,to_period_id,amount,reason,idempotency_key,created_at) VALUES ('rel','goal_release','travel','A',200,'','k-rel',0)",
    );
    await expect(exec("UPDATE budget_movements SET amount = 1 WHERE id = 'hold'")).rejects.toThrow(
      /append-only/,
    );
    await expect(exec("DELETE FROM budget_movements WHERE id = 'hold'")).rejects.toThrow(
      /append-only/,
    );
    await expect(
      exec(
        "INSERT INTO budget_movements (id,kind,from_period_id,to_goal_id,from_goal_id,amount,reason,idempotency_key,created_at) VALUES ('bad','goal_hold','A','travel','travel',1,'','k-bad',0)",
      ),
    ).rejects.toThrow(/CHECK/);
  });

  it("SEC-7: split triggers survive the transaction_splits rebuild", async () => {
    await expect(
      exec(
        "INSERT INTO transaction_splits (id,transaction_id,category_id,amount,sort_order) VALUES ('x','pay','dining',1,0)",
      ),
    ).rejects.toThrow(/splits are only allowed/);
    await expect(
      exec("UPDATE transactions SET type = 'transfer', to_account_id = 'bank' WHERE id = 'meal'"),
    ).rejects.toThrow(/cannot have splits/);
    await exec("UPDATE transaction_splits SET spending_group = 'one_off' WHERE id = 'meal_1'");
    await expect(
      exec("UPDATE transaction_splits SET spending_group = 'weird' WHERE id = 'meal_1'"),
    ).rejects.toThrow(/CHECK/);
  });

  it("wave 2/3 cross-table invariants", async () => {
    await expect(
      exec(
        "INSERT INTO card_schedules (id,card_account_id,closing_day,payment_day,payment_month,payment_account_id,effective_from,created_at) VALUES ('s','bank',15,10,'next_month','cash','2026-11-01',0)",
      ),
    ).rejects.toThrow(/credit card/);
    await exec(
      "INSERT INTO card_schedules (id,card_account_id,closing_day,payment_day,payment_month,payment_account_id,effective_from,created_at) VALUES ('s','card',15,10,'next_month','bank','2026-11-01',0)",
    );
    await exec(
      "INSERT INTO card_statements (id,card_account_id,start,end_exclusive,statement_close_date,payment_due_date,due_date_overridden,is_transitional,status,created_at,updated_at) VALUES ('st','card','2026-11-16','2026-12-16','2026-12-15','2027-01-10',0,0,'open',0,0)",
    );
    await exec(
      "INSERT INTO card_payment_allocations (id,payment_transaction_id,statement_id,amount,created_at,updated_at) VALUES ('ok','pay','st',100,0,0)",
    );
    await expect(
      exec(
        "INSERT INTO card_payment_allocations (id,payment_transaction_id,statement_id,amount,created_at,updated_at) VALUES ('no','cashout','st',100,0,0)",
      ),
    ).rejects.toThrow(/transfer into that card/);
    await expect(
      exec(
        "INSERT INTO goal_spendings (id,goal_id,transaction_id,amount,created_at) VALUES ('gs','travel','pay',1,0)",
      ),
    ).rejects.toThrow(/expense/);
    await exec(
      "INSERT INTO refund_links (id,refund_transaction_id,original_transaction_id,original_split_id,amount,created_at) VALUES ('r1','ref','meal','meal_1',1000,0)",
    );
    await expect(
      exec(
        "INSERT INTO refund_links (id,refund_transaction_id,original_transaction_id,amount,created_at) VALUES ('r2','meal','ref',1,0)",
      ),
    ).rejects.toThrow(/refund links/);
    await expect(
      exec(
        "INSERT INTO reimbursement_links (id,income_transaction_id,participant_id,amount,created_at) VALUES ('rb','meal','nobody',1,0)",
      ),
    ).rejects.toThrow(/income|FOREIGN/);
  });
});
