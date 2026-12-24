/**
 * D55: nhắc sổ đáo hạn + tái tục, so sánh dịch vụ gửi tiền, tài sản ròng theo tháng.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as sv from "@/db/savings-schema";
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

import { openSavingsBook, renewSavingsBook } from "@/server/actions/savings-pool";
import { createTransaction } from "@/server/actions/transactions";
import { recordRemitDetails, updateRemittanceSettings } from "@/server/actions/tools";
import { getRemittance } from "@/server/queries/tools";
import { getNetWorth } from "@/server/queries/reports";
import { buildAutomationVM } from "@/server/repo/automation";
import { buildMorningDigest } from "@/server/digest";
import { writeFxStore } from "@/server/repo/tools";

const TODAY = "2026-12-13";
const key = () => crypto.randomUUID();
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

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

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.data;
}

const open = (over: Record<string, unknown>) =>
  openSavingsBook({
    moneyEpoch: 0,
    idempotencyKey: key(),
    name: "Sổ 1 năm",
    amount: 100_000,
    ratePercent: "1",
    compounding: "none",
    taxProfile: "exempt",
    openDate: "2025-12-13",
    ...over,
  });

describe("D55: sổ đáo hạn", () => {
  it("nhắc sổ đáo hạn trong 7 ngày; đúng ngày thì bản tin sáng báo; tái tục mở sổ mới cùng kỳ hạn", async () => {
    const due = okData(await open({ maturityDate: TODAY })).book;
    okData(await open({ name: "Sổ xa", maturityDate: "2027-06-13" }));
    const auto = await buildAutomationVM(t.db, TODAY);
    expect(auto.maturing.map((b) => [b.name, b.daysLeft])).toEqual([["Sổ 1 năm", 0]]);
    expect(auto.maturing[0]!.payoutAtMaturity).toBe(101_000);
    expect(auto.maturing[0]!.interest).toBe(1_000);
    const digest = await buildMorningDigest(t.db, TODAY);
    expect(digest?.body).toContain("Sổ 1 năm đáo hạn hôm nay");

    const renewed = okData(
      await renewSavingsBook({ moneyEpoch: 0, id: due.id, idempotencyKey: key() }),
    );
    expect(renewed).toMatchObject({ principal: 101_000, maturityDate: "2027-12-13" });
    const old = await t.db
      .select()
      .from(sv.savingsBooks)
      .where(eq(sv.savingsBooks.id, due.id))
      .get();
    expect(old).toMatchObject({ closedDate: TODAY, payout: 101_000 });
    const fresh = await t.db
      .select()
      .from(sv.savingsBooks)
      .where(eq(sv.savingsBooks.id, renewed.newId))
      .get();
    expect(fresh).toMatchObject({
      principal: 101_000,
      openDate: TODAY,
      maturityDate: "2027-12-13",
      closedDate: null,
    });
    expect((await buildAutomationVM(t.db, TODAY)).maturing).toEqual([]);
  });

  it("chưa tới ngày đáo hạn thì không tái tục được", async () => {
    const b = okData(await open({ maturityDate: "2026-12-18" })).book;
    expect(
      await renewSavingsBook({ moneyEpoch: 0, id: b.id, idempotencyKey: key() }),
    ).toMatchObject({ ok: false, error: { code: "VALIDATION" } });
    expect((await buildAutomationVM(t.db, TODAY)).maturing[0]?.daysLeft).toBe(5);
  });
});

describe("D55: so sánh dịch vụ gửi", () => {
  it("ghi dịch vụ + số ₫ nhận ⇒ hao hụt so với tỷ giá ngày gửi, xếp dịch vụ", async () => {
    await writeFxStore(t.db, {
      points: [{ date: "2026-12-01", rate: 170, source: "test" }],
      fetchedAt: Date.now(),
    });
    okData(await updateRemittanceSettings({ categoryIds: [FX.categories.shopping] }));
    const ids: string[] = [];
    for (const amount of [100_000, 50_000]) {
      const tx = okData(
        await createTransaction({
          moneyEpoch: 0,
          idempotencyKey: key(),
          type: "expense",
          date: "2026-12-05",
          amount,
          accountId: FX.accounts.bank,
          merchant: "Gửi mẹ",
          splits: [{ categoryId: FX.categories.shopping, amount }],
        }),
      );
      ids.push(tx.transaction.id);
    }
    okData(
      await recordRemitDetails({
        transactionId: ids[0]!,
        service: "Wise",
        receivedVnd: 16_830_000,
      }),
    );
    okData(
      await recordRemitDetails({
        transactionId: ids[1]!,
        service: "Ngân hàng",
        receivedVnd: 8_160_000,
      }),
    );
    const vm = await getRemittance();
    expect(vm.recent.find((r) => r.id === ids[0])).toMatchObject({
      service: "Wise",
      receivedVnd: 16_830_000,
      marketRate: 170,
      lossPct: 1,
    });
    expect(vm.services.map((s) => [s.service, s.avgLossPct])).toEqual([
      ["Wise", 1],
      ["Ngân hàng", 4],
    ]);
    expect(vm.serviceNames.sort()).toEqual(["Ngân hàng", "Wise"]);

    okData(await recordRemitDetails({ transactionId: ids[1]!, service: null, receivedVnd: null }));
    expect((await getRemittance()).services.map((s) => s.service)).toEqual(["Wise"]);
  });
});

describe("D55: tài sản ròng", () => {
  it("điểm cuối là hôm nay; ròng = tài khoản + sổ + cho vay − nợ; sổ đang gửi được cộng", async () => {
    const before = await getNetWorth();
    okData(await open({ amount: 50_000, ratePercent: "0", openDate: TODAY }));
    const vm = await getNetWorth();
    const l = vm.latest;
    expect(l.date).toBe(TODAY);
    expect(vm.points.at(-1)).toEqual(l);
    expect(l.net).toBe(l.cash + l.books + l.receivable - l.debt);
    expect(l.books - before.latest.books).toBe(50_000);
    expect(l.cash).toBe(before.latest.cash);
    for (let i = 1; i < vm.points.length; i++)
      expect(vm.points[i]!.date > vm.points[i - 1]!.date).toBe(true);
  });
});
