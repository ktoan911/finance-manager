/**
 * #33 (UX audit 2026-12-14, D28): lương rơi vào cuối tuần/ngày lễ → tiền về ngày làm việc trước.
 * Chỉ đổi ngày tiền về trong dự báo/"còn tiêu được"/nhãn ngày lương và lịch "theo ngày lương";
 * ranh giới kỳ ngân sách giữ nguyên. Hôm nay 20/10/2026, ngày lương 25/10/2026 là Chủ nhật.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import type { LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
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

import * as settingsActions from "@/server/actions/settings";
import { getCashflow } from "@/server/queries/cashflow";
import { getOverview } from "@/server/queries/overview";
import { getSettings } from "@/server/queries/settings";
import { loadIncomeBasis } from "@/server/repo/budget-methods";
import { withWriteTransaction } from "@/server/repo/executor";
import { createRule } from "@/server/repo/recurring-ops";

const TODAY = "2026-10-20" as LocalDate;
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;
const key = () => crypto.randomUUID();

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
});
afterEach(() => t?.cleanup());

async function setEarly(paydayEarly: boolean) {
  const r = await settingsActions.updateSettings({ moneyEpoch: 0, paydayEarly });
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.data;
}

describe("#33 payday falls on a weekend", () => {
  it("defaults on: next payday is the Friday before, budget period unchanged", async () => {
    expect((await getSettings()).settings.paydayEarly).toBe(true);
    const o = await getOverview();
    expect(o.nextPayday).toBe("2026-10-23");
    expect(o.paydayShiftedFrom).toBe("2026-10-25");
    expect(o.daysUntilPayday).toBe(3);
    // D4: kỳ ngân sách vẫn kết thúc đúng mốc 25/10.
    expect(o.budget.period.endExclusive).toBe("2026-10-25");

    const c = await getCashflow();
    expect(c.nextPayday).toBe("2026-10-23");
    expect(c.milestones.find((m) => m.kind === "payday")?.date).toBe("2026-10-23");
  });

  it("toggle off: payday back on the 25th; the setting round-trips", async () => {
    const out = await setEarly(false);
    expect(out.settings.paydayEarly).toBe(false);
    const o = await getOverview();
    expect(o.nextPayday).toBe("2026-10-25");
    expect(o.paydayShiftedFrom ?? null).toBeNull();
    expect(o.budget.period.endExclusive).toBe("2026-10-25");
  });

  it("after the early salary arrived (Sat 24/10) the next payday is next month's arrival", async () => {
    process.env.APP_FIXED_NOW = "2026-10-24T03:00:00Z";
    try {
      const o = await getOverview();
      // 25/11/2026 là thứ Tư: không dời.
      expect(o.nextPayday).toBe("2026-11-25");
      expect(o.paydayShiftedFrom ?? null).toBeNull();
    } finally {
      process.env.APP_FIXED_NOW = `${TODAY}T03:00:00Z`;
    }
  });

  it("payday-recurring salary is forecast on the arrival day", async () => {
    await withWriteTransaction(t.db, (tx) =>
      createRule(
        tx,
        {
          moneyEpoch: 0,
          idempotencyKey: key(),
          kind: "salary",
          name: "Lương thực nhận",
          amount: yen(280_000),
          accountId: FX.accounts.bank,
          categoryId: FX.categories.income,
          frequency: { kind: "payday" },
          startDate: "2026-10-01" as LocalDate,
          endDate: null,
          autoConfirm: true,
          note: null,
        },
        TODAY,
        { materialize: false },
      ),
    );
    const c = await getCashflow();
    const salary = (c.virtualOccurrences ?? []).filter((v) => v.amount === 280_000);
    expect(salary.map((v) => v.date)).toContain("2026-10-23");
    expect(salary.map((v) => v.date)).not.toContain("2026-10-25");

    await setEarly(false);
    const plain = (await getCashflow()).virtualOccurrences ?? [];
    expect(plain.filter((v) => v.amount === 280_000).map((v) => v.date)).toContain("2026-10-25");
  });

  it("an early salary counts as income of the new budget period", async () => {
    await t.db.insert(s.transactions).values({
      id: "salary_early",
      type: "income",
      date: "2026-10-23",
      amount: 280_000,
      accountId: FX.accounts.bank,
    });
    await t.db.insert(s.transactionSplits).values({
      id: "salary_early_1",
      transactionId: "salary_early",
      categoryId: FX.categories.income,
      amount: 280_000,
    });
    const prev = { start: "2026-09-25" as LocalDate, endExclusive: "2026-10-25" as LocalDate };
    const next = { start: "2026-10-25" as LocalDate, endExclusive: "2026-11-25" as LocalDate };
    const has = async (r: typeof prev) =>
      (await loadIncomeBasis(t.db, r)).items.some((i) => i.id === "salary_early");
    expect(await has(next)).toBe(true);
    expect(await has(prev)).toBe(false);

    await t.db.update(s.settings).set({ paydayEarly: false }).where(eq(s.settings.id, 1));
    expect(await has(next)).toBe(false);
    expect(await has(prev)).toBe(true);
  });
});
