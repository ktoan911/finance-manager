/** D57: gửi về nhà theo chiến thuật (lịch tháng, tỷ giá DCOM, phí bậc) + tiền ở quê. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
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

import { createTransaction } from "@/server/actions/transactions";
import {
  evaluateRemitSend,
  sendRemittance,
  updateRemittanceSettings,
} from "@/server/actions/tools";
import { getRemittance, getVnPot } from "@/server/queries/tools";
import { buildAutomationVM } from "@/server/repo/automation";
import { readRemitRecords, writeFxStore } from "@/server/repo/tools";

const TODAY = "2026-12-16";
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
  await writeFxStore(t.db, {
    points: [
      { date: "2026-12-01", rate: 161, source: "test" },
      { date: TODAY, rate: 160.9, source: "test" },
    ],
    fetchedAt: Date.now(),
  });
  const r = await updateRemittanceSettings({ categoryIds: [FX.categories.shopping] });
  if (!r.ok) throw new Error(r.error.message);
});
afterEach(() => t?.cleanup());

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.data;
}

describe("D57: lịch gửi tháng", () => {
  it("kế hoạch cũ ⇒ 15 man/tháng qua DCOM; đang trong khung chưa gửi ⇒ nhắc ở Trang chủ", async () => {
    const vm = await getRemittance();
    expect(vm.plan).toMatchObject({
      monthlyTargetJpy: 150_000,
      service: "DCOM",
      windowStartDay: 15,
    });
    expect(vm.schedule).toMatchObject({ status: "in_window", target: 150_000, sentJpy: 0 });
    const auto = await buildAutomationVM(t.db, TODAY);
    expect(auto.remittance).toMatchObject({ status: "in_window", good: true });
  });
});

describe("D57: gửi với tỷ giá DCOM", () => {
  it("đánh giá theo chiến thuật; gửi ⇒ ghi ₫ nhận theo tỷ giá dịch vụ, phí bậc thành khoản chi riêng; tháng này đã gửi", async () => {
    const choice = {
      fromFree: 150_000,
      bookIds: [],
      goals: [],
      serviceRate: 160.5,
      service: "DCOM",
    };
    // Dữ liệu mẫu đã có vài khoản chi trong danh mục này (ước tính) ⇒ so với mốc trước khi gửi.
    const before = await getVnPot();
    const ev = okData(await evaluateRemitSend(choice));
    expect(ev.summary.receiveVnd).toBe(24_075_000);
    expect(ev.summary.feeJpy).toBe(1_000);
    expect(ev.summary.spread).toMatchObject({ verdict: "send", gapPct: 0.25 });
    expect(ev.summary.reasons.some((r) => r.text.includes("Đúng khung gửi"))).toBe(true);

    const k = key();
    const sent = okData(
      await sendRemittance({
        moneyEpoch: 0,
        idempotencyKey: k,
        accountId: FX.accounts.bank,
        emergencyReason: "Test gửi tiền tháng",
        ...choice,
      }),
    );
    expect(sent.receiveVnd).toBe(24_075_000);
    const records = await readRemitRecords(t.db);
    expect(records[sent.transactionId]).toMatchObject({
      service: "DCOM",
      rate: 160.5,
      receivedVnd: 24_075_000,
    });
    const fee = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.idempotencyKey, `${k}:fee`))
      .get();
    expect(fee).toMatchObject({ type: "expense", amount: 1_000 });

    const vm = await getRemittance();
    expect(vm.schedule).toMatchObject({ status: "sent", sentJpy: 150_000 });
    // Gửi thêm (không phải thưởng) trong tháng đã gửi ⇒ bị nhắc "một lệnh mỗi tháng".
    const again = okData(await evaluateRemitSend({ ...choice, fromFree: 50_000 }));
    expect(
      again.summary.reasons.some((r) => r.tone === "bad" && r.text.includes("một lệnh mỗi tháng")),
    ).toBe(true);
    const bonus = okData(await evaluateRemitSend({ ...choice, fromFree: 50_000, bonus: true }));
    expect(bonus.summary.reasons.some((r) => r.text.includes("Tiền thưởng"))).toBe(true);

    // Tiền ở quê: lần gửi này cộng vào theo số ₫ thật.
    const pot = await getVnPot();
    expect(pot.ledger.principal - before.ledger.principal).toBe(24_075_000);
    expect(pot.ledger.estimatedCount).toBe(before.ledger.estimatedCount);
    expect(pot.deposits.find((x) => x.id === sent.transactionId)).toMatchObject({
      date: TODAY,
      vnd: 24_075_000,
      estimated: false,
    });
    expect(pot.ledger.tranches.find((x) => x.startDate === TODAY)).toMatchObject({
      nextMaturity: "2027-06-16",
    });
  });

  it("lần gửi ghi tay (không có số ₫) ⇒ ước tính theo tỷ giá thị trường ngày gửi", async () => {
    const before = await getVnPot();
    okData(
      await createTransaction({
        moneyEpoch: 0,
        idempotencyKey: key(),
        type: "expense",
        date: "2026-12-02",
        amount: 100_000,
        accountId: FX.accounts.bank,
        splits: [{ categoryId: FX.categories.shopping, amount: 100_000 }],
      }),
    );
    const pot = await getVnPot();
    expect(pot.ledger.principal - before.ledger.principal).toBe(16_100_000);
    expect(pot.ledger.estimatedCount).toBe(before.ledger.estimatedCount + 1);
    expect(pot.ledger.interestThisMonth).toBeGreaterThan(0);
  });
});
