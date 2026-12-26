/** D59: 扶養控除 (nhóm tuổi, lịch người nhận, biên lai, giấy tờ) + phiếu lương (tham khảo). */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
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
  deletePayslip,
  recordRemitDetails,
  recordRemittance,
  savePayslip,
  updatePayslipBaseline,
  updateRemittanceSettings,
} from "@/server/actions/tools";
import { getPayslips, getRemittance } from "@/server/queries/tools";
import { SERVER_KEYS, readServerValue, writeServerValue } from "@/server/repo/server-kv";
import { writeFxStore } from "@/server/repo/tools";

const TODAY = "2027-01-20";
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
      { date: "2027-01-05", rate: 161, source: "test" },
      { date: TODAY, rate: 160.9, source: "test" },
    ],
    fetchedAt: Date.now(),
  });
  // Không chọn danh mục: lần ghi đầu tạo danh mục "Gửi tiền về nhà" (tránh chi tiêu mẫu trong
  // danh mục khác bị tính là lần gửi).
});
afterEach(() => t?.cleanup());

function okData<T>(r: { ok: true; data: T } | { ok: false; error: unknown }): T {
  if (!r.ok) throw new Error(`expected ok, got ${JSON.stringify(r.error)}`);
  return r.data;
}

describe("D59: 扶養控除", () => {
  it("người nhận lưu từ D58 (chưa có giấy tờ) vẫn đọc được; lịch lệnh tháng; biên lai; giấy tờ", async () => {
    const raw = await readServerValue<Record<string, unknown>>(t.db, SERVER_KEYS.remittance);
    const plan0 = (await getRemittance()).plan;
    // Bản ghi kiểu D58: người nhận không có `docs`, kế hoạch không có các trường D59.
    const legacy = { ...plan0 } as Record<string, unknown>;
    delete legacy.dependentBufferJpy;
    delete legacy.dependentRule2028;
    legacy.recipients = [
      { id: "bo", name: "Bố", birthYear: 1970 },
      { id: "me", name: "Mẹ", birthYear: 1972 },
      { id: "em", name: "Em", birthYear: 2008 },
    ];
    legacy.defaultRecipientId = "bo";
    await writeServerValue(t.db, SERVER_KEYS.remittance, { ...raw, plan: legacy });
    const vm = await getRemittance();
    expect(vm.plan.recipients).toHaveLength(3);
    expect(vm.plan.recipients[0]!.docs).toEqual({
      birthCert: false,
      residence: false,
      translated: false,
    });
    expect(vm.plan.dependentBufferJpy).toBe(5_000);
    const plan = vm.dependents.plans[0]!;
    expect(plan.year).toBe(2027);
    expect(plan.months.slice(0, 7).map((m) => m.recipientId)).toEqual([
      "bo",
      "bo",
      "bo",
      "me",
      "me",
      "me",
      "em",
    ]);
    expect(vm.dependents.current.potentialMan).toBe(18.1);

    // Ghi lần gửi tháng 1 kèm biên lai ⇒ cộng cho bố, biên lai 1/1.
    const out = okData(
      await recordRemittance({
        moneyEpoch: 0,
        idempotencyKey: crypto.randomUUID(),
        accountId: FX.accounts.bank,
        date: "2027-01-16",
        amount: 150_000,
        serviceRate: 160.5,
        recipientId: "bo",
        receiptOk: true,
        withFee: false,
      }),
    );
    const vm2 = await getRemittance();
    const bo = vm2.dependents.current.people.find((p) => p.id === "bo")!;
    expect(bo).toMatchObject({ totalJpy: 150_000, receiptCount: 1, shortJpy: 235_000 });
    expect(vm2.recent.find((r) => r.id === out.transactionId)?.receiptOk).toBe(true);
    expect(vm2.dependents.plans[0]!.months[0]).toMatchObject({ status: "sent", recipientId: "bo" });

    // Bỏ đánh dấu biên lai ở chi tiết lần gửi.
    okData(
      await recordRemitDetails({
        transactionId: out.transactionId,
        service: "DCOM",
        receivedVnd: 24_075_000,
        receiptOk: false,
      }),
    );
    const vm3 = await getRemittance();
    expect(vm3.dependents.current.people.find((p) => p.id === "bo")?.receiptCount).toBe(0);

    // Lưu giấy tờ + bật quy định 2028.
    okData(
      await updateRemittanceSettings({
        plan: {
          ...vm3.plan,
          recipients: vm3.plan.recipients.map((r) =>
            r.id === "bo" ? { ...r, docs: { ...r.docs, birthCert: true } } : r,
          ),
          dependentRule2028: true,
        },
      }),
    );
    const vm4 = await getRemittance();
    expect(vm4.plan.recipients[0]!.docs.birthCert).toBe(true);
    expect(vm4.plan.dependentRule2028).toBe(true);
  });
});

describe("D59: phiếu lương (tham khảo, không ghi vào sổ)", () => {
  it("lưu, so với mức chuẩn, đổi mức chuẩn, xóa", async () => {
    okData(
      await savePayslip({
        month: "2027-01",
        source: "manual",
        data: {
          gross: 455_000,
          commute: 38_000,
          overtime: null,
          health: 23_688,
          care: null,
          pension: 45_750,
          employment: 2_275,
          incomeTax: 7_200,
          residentTax: 0,
          otherDeductions: null,
          totalDeductions: null,
          net: 376_087,
        },
      }),
    );
    let vm = await getPayslips();
    expect(vm.slips).toHaveLength(1);
    const pension = vm.slips[0]!.comparison.checks.find((c) => c.key === "pension")!;
    expect(pension).toMatchObject({ expected: 43_005, status: "high", diff: 2_745 });
    expect(vm.slips[0]!.comparison.arithmetic?.ok).toBe(true);

    okData(
      await updatePayslipBaseline({
        standardMonthly: 500_000,
        pensionPct: 9.15,
        healthPct: 5.04,
        employmentPct: 0.5,
        incomeTaxMonthly: null,
        residentTaxMonthly: 0,
      }),
    );
    vm = await getPayslips();
    expect(vm.slips[0]!.comparison.checks.find((c) => c.key === "pension")).toMatchObject({
      expected: 45_750,
      status: "ok",
    });
    expect(vm.slips[0]!.comparison.checks.some((c) => c.key === "incomeTax")).toBe(false);

    const bad = await savePayslip({ month: "2027-13", source: "manual", data: vm.slips[0]!.data });
    expect(bad.ok).toBe(false);
    okData(await deletePayslip({ month: "2027-01" }));
    expect((await getPayslips()).slips).toHaveLength(0);
  });
});
