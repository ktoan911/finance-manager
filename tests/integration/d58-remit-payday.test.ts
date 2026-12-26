/** D58: khung gửi theo ngày bấm Nhận lương, ngưỡng DCOM, ghi lần đã gửi, 扶養控除 theo người. */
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

import {
  recordRemitDetails,
  recordRemittance,
  updateRemittanceSettings,
} from "@/server/actions/tools";
import { getRemittance } from "@/server/queries/tools";
import { buildAutomationVM } from "@/server/repo/automation";
import { SERVER_KEYS, writeServerValue } from "@/server/repo/server-kv";
import { readRemitRecords, writeFxStore } from "@/server/repo/tools";

const TODAY = "2026-12-16";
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

const payday = (receivedOn: string) =>
  writeServerValue(t.db, SERVER_KEYS.payday, {
    "2026-12-15": { sweeps: 1, sweptAt: Date.now(), appliedAt: null, savings: null, receivedOn },
  });

describe("D58: khung gửi theo ngày bấm Nhận lương", () => {
  it("bấm Nhận lương ngày 14 ⇒ khung 14–17, nhắc kèm ngưỡng DCOM và tiền trong tài khoản", async () => {
    await payday("2026-12-14");
    const vm = await getRemittance();
    expect(vm.schedule).toMatchObject({
      status: "in_window",
      windowStart: "2026-12-14",
      windowEnd: "2026-12-17",
      payMode: true,
      payReceivedOn: "2026-12-14",
    });
    expect(vm.threshold).toBe(160.34);
    const auto = await buildAutomationVM(t.db, TODAY);
    expect(auto.remittance).toMatchObject({ good: true, threshold: 160.34, service: "DCOM" });
    expect(auto.remittance?.funds).toMatchObject({ need: 151_000 });
  });

  it("tháng này chưa bấm Nhận lương ⇒ chờ lương, không nhắc gửi", async () => {
    await writeServerValue(t.db, SERVER_KEYS.payday, {
      "2026-11-15": {
        sweeps: 1,
        sweptAt: null,
        appliedAt: null,
        savings: null,
        receivedOn: "2026-11-14",
      },
    });
    const vm = await getRemittance();
    expect(vm.schedule).toMatchObject({ status: "before_window", payMode: true, payLate: false });
    const auto = await buildAutomationVM(t.db, TODAY);
    expect(auto.remittance).toMatchObject({ good: false, funds: null });
  });
});

describe("D58: ghi lần đã gửi + người nhận", () => {
  it("ghi kèm tỷ giá DCOM ⇒ lưu ₫ nhận, phí riêng, cộng cho người nhận; gửi lại cùng khóa không ghi trùng", async () => {
    const vm0 = await getRemittance();
    okData(
      await updateRemittanceSettings({
        plan: {
          ...vm0.plan,
          recipients: [
            { id: "bo", name: "Bố", birthYear: 1968 },
            { id: "me", name: "Mẹ", birthYear: 1970 },
          ],
          defaultRecipientId: "bo",
        },
      }),
    );
    const key = crypto.randomUUID();
    const input = {
      moneyEpoch: 0,
      idempotencyKey: key,
      accountId: FX.accounts.bank,
      date: "2026-12-15",
      amount: 150_000,
      serviceRate: 160.5,
      withFee: true,
    };
    const out = okData(await recordRemittance(input));
    expect(out.receivedVnd).toBe(24_075_000);
    expect((await readRemitRecords(t.db))[out.transactionId]).toMatchObject({
      service: "DCOM",
      rate: 160.5,
      receivedVnd: 24_075_000,
      recipientId: "bo",
    });
    const fee = await t.db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.idempotencyKey, `${key}:fee`))
      .get();
    expect(fee).toMatchObject({ type: "expense", amount: 1_000, date: "2026-12-15" });
    const again = await recordRemittance(input);
    expect(again.ok && again.data.transactionId).toBe(out.transactionId);

    const vm = await getRemittance();
    expect(vm.schedule).toMatchObject({ status: "sent", sentJpy: 150_000 });
    const bo = vm.dependents.current.people.find((p) => p.id === "bo")!;
    expect(bo).toMatchObject({ totalJpy: 150_000, count: 1, shortJpy: 235_000 });
    expect(vm.sendDetails[out.transactionId]).toEqual({ service: "DCOM", receivedVnd: 24_075_000 });

    // Đổi người nhận ở chi tiết lần gửi; người không có trong kế hoạch bị từ chối.
    okData(
      await recordRemitDetails({
        transactionId: out.transactionId,
        service: "DCOM",
        receivedVnd: 24_075_000,
        recipientId: "me",
      }),
    );
    const vm2 = await getRemittance();
    expect(vm2.dependents.current.people.find((p) => p.id === "me")?.totalJpy).toBe(150_000);
    const bad = await recordRemitDetails({
      transactionId: out.transactionId,
      service: "DCOM",
      receivedVnd: 24_075_000,
      recipientId: "khong-co",
    });
    expect(bad.ok).toBe(false);
  });

  it("ngày gửi sau hôm nay bị từ chối", async () => {
    const r = await recordRemittance({
      moneyEpoch: 0,
      idempotencyKey: crypto.randomUUID(),
      accountId: FX.accounts.bank,
      date: "2026-12-20",
      amount: 150_000,
      withFee: false,
    });
    expect(r.ok).toBe(false);
  });
});
