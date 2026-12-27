/** D61: trợ lý, AI cố vấn và API theo kịp các tính năng D54–D59 (query và action thật trên DB thử). */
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

import { handleAgent } from "@/server/agent";
import { MAX_TOOL_RESULT_CHARS } from "@/server/ai/assistant";
import { LOOKUP_KINDS } from "@/server/ai/read-tools";
import { buildFinancialSnapshot, SNAPSHOT_MAX_CHARS } from "@/server/ai/snapshot";
import { savePayslip, saveReturnPlan, updateRemittanceSettings } from "@/server/actions/tools";
import { getRecurringList } from "@/server/queries/recurring";
import { getRemittance } from "@/server/queries/tools";
import { listTransactions } from "@/server/queries/transactions";
import { writeFxStore } from "@/server/repo/tools";

const TODAY = "2027-01-20";
let t: TestDb;
const previousFixedNow = process.env.APP_FIXED_NOW;

/* eslint-disable @typescript-eslint/no-explicit-any -- đọc JSON trả về như app quản lý */
const lookup = async (what: string, id?: string) =>
  ((await handleAgent({ op: "call", tool: "lookup", args: { what, id } })) as any).data;
const propose = async (tool: string, args: Record<string, unknown>) =>
  ((await handleAgent({ op: "call", tool, args })) as any).proposal as {
    kind: any;
    title: string;
    details: string[];
    input: Record<string, unknown>;
  };
/* eslint-enable @typescript-eslint/no-explicit-any */
const confirm = (p: { kind: never; input: Record<string, unknown> }) =>
  handleAgent({
    op: "execute",
    kind: p.kind,
    input: p.input,
    idempotencyKey: crypto.randomUUID(),
  });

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
  const docs = { birthCert: true, residence: false, translated: false };
  const { plan } = await getRemittance();
  const saved = await updateRemittanceSettings({
    plan: {
      ...plan,
      recipients: [
        { id: "bo", name: "Bố", birthYear: 1970, docs },
        { id: "me", name: "Mẹ", birthYear: 1972, docs },
        { id: "em", name: "Em", birthYear: 2008, docs },
      ],
      defaultRecipientId: "bo",
    },
  });
  if (!saved.ok) throw new Error(saved.error.message);
});
afterEach(() => t?.cleanup());

describe("D61: tra cứu", () => {
  it("mọi loại lookup chạy được, không cái nào bị cắt", async () => {
    for (const kind of LOOKUP_KINDS) {
      const out = await lookup(kind, kind === "goal" ? FX.goals?.travel : undefined);
      expect(out, kind).toBeTruthy();
      if (kind !== "goal") expect(out, kind).not.toHaveProperty("error");
      if (!["settings", "recurring"].includes(kind))
        expect(JSON.stringify(out).length, kind).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS);
    }
  });

  it("phiếu lương và kế hoạch về nước đọc đúng số đã lưu, vào cả ảnh chụp của AI cố vấn", async () => {
    const empty = await lookup("payslip");
    expect(empty).toMatchObject({ none: true });
    const data = {
      gross: 500_000,
      commute: 0,
      overtime: 0,
      health: 23_688,
      care: 0,
      pension: 50_000,
      employment: 2_500,
      incomeTax: 7_200,
      residentTax: 0,
      otherDeductions: 0,
      totalDeductions: 83_388,
      net: 416_612,
    };
    expect((await savePayslip({ month: "2027-01", data, source: "manual" })).ok).toBe(true);
    expect(
      (
        await saveReturnPlan({
          returnDate: "2029-12-01",
          pensionKind: "kosei",
          pensionMonths: 36,
          monthlyKoseiDeduction: 43_005,
        })
      ).ok,
    ).toBe(true);
    const slip = await lookup("payslip", "2027-01");
    expect(slip.month).toBe("2027-01");
    expect(slip.arithmetic.result).toBe("khớp");
    expect(slip.checks.find((c: { label: string }) => /nenkin|厚生/i.test(c.label))).toMatchObject({
      actual: 50_000,
      expected: 43_005,
      status: "high",
    });
    const plan = await lookup("return_plan");
    expect(plan.returnDate).toBe("2029-12-01");
    expect(plan.pensionRefundEstimate.net).toBeGreaterThan(0);

    const snap = await buildFinancialSnapshot("JPY");
    expect(snap.length).toBeLessThanOrEqual(SNAPSHOT_MAX_CHARS);
    for (const s of ["扶養控除 2027", "Tài sản ròng", "Phiếu lương 2027-01", "2029-12-01"])
      expect(snap).toContain(s);
    expect(snap).toContain("lệch mức chuẩn");
  });
});

describe("D61: ghi lần gửi về nhà", () => {
  it("đề xuất không ghi; xác nhận thì cộng cho đúng người, ₫ và phí; bổ sung không mất số cũ", async () => {
    const before = (await listTransactions({})).pagination.totalItems;
    const card = await propose("propose_remit", {
      amount: 150_000,
      accountId: FX.accounts.bank,
      date: "2027-01-16",
      serviceRate: 160.5,
    });
    // Không nói gửi cho ai: lấy người theo lịch của tháng (Bố, tháng 1).
    expect(card.details.join("\n")).toContain("Bố (theo lịch của tháng)");
    expect(card.details.join("\n")).toContain("¥1.000");
    expect((await listTransactions({})).pagination.totalItems).toBe(before);
    await confirm(card as never);

    let remit = await lookup("remit");
    expect(remit.recentSends[0]).toMatchObject({
      date: "2027-01-16",
      amount: 150_000,
      to: "Bố",
      receivedVnd: 24_075_000,
    });
    expect(remit.taxDependents.people[0]).toMatchObject({ name: "Bố", sentJpy: 150_000 });

    const again = await propose("propose_remit", {
      amount: 150_000,
      accountId: FX.accounts.bank,
      date: "2027-01-16",
    });
    expect(again.details[0]).toContain("tránh ghi hai lần");

    const more = await propose("propose_remit", {
      action: "details",
      id: remit.recentSends[0].id,
      recipient: "mẹ",
      receiptOk: true,
    });
    await confirm(more as never);
    remit = await lookup("remit");
    expect(remit.recentSends[0]).toMatchObject({
      to: "Mẹ",
      receipt: true,
      receivedVnd: 24_075_000,
    });
  });

  it("người nhận lạ hoặc ngày tương lai thì báo lỗi rõ", async () => {
    const base = { amount: 1_000, accountId: FX.accounts.bank };
    await expect(propose("propose_remit", { ...base, recipient: "Chú Ba" })).rejects.toThrow(
      /Đang có: Bố, Mẹ, Em/,
    );
    await expect(propose("propose_remit", { ...base, date: "2027-02-01" })).rejects.toThrow(
      /sau hôm nay/,
    );
  });
});

describe("D61: lịch định kỳ", () => {
  it("đã trả (số thực trả) ghi một lần; bật tự ghi; đổi giá từ lần tới", async () => {
    await confirm(
      (await propose("propose_recurring", {
        action: "create",
        kind: "bill",
        name: "Tiền điện",
        amount: 6_000,
        accountId: FX.accounts.bank,
        categoryId: "c1",
        frequency: { kind: "monthly", dayOfMonth: 21 },
        startDate: TODAY,
      })) as never,
    );
    const rule = (await getRecurringList()).rules.find(
      (r) => r.direction === "out" && r.category && r.status === "active" && r.upcoming.length > 0,
    )!;
    const paid = await propose("propose_recurring", { action: "paid", id: rule.id, amount: 6_200 });
    expect(paid.title).toContain("6.200");
    await confirm(paid as never);
    const count = async () =>
      (await listTransactions({ q: rule.name })).items.filter((x) => x.amount === 6_200).length;
    expect(await count()).toBe(1);
    // Xác nhận lại cùng lần đến hạn: không ghi thêm.
    await confirm(paid as never);
    expect(await count()).toBe(1);

    await confirm(
      (await propose("propose_recurring", {
        action: "auto_record",
        id: rule.id,
        on: true,
      })) as never,
    );
    const listed = (await lookup("recurring")).rules as { id: string; autoRecord?: boolean }[];
    expect(listed.find((r) => r.id === rule.id)?.autoRecord).toBe(true);

    await confirm(
      (await propose("propose_recurring", {
        action: "change_amount",
        id: rule.id,
        amount: rule.amount + 100,
      })) as never,
    );
    expect(
      (await getRecurringList()).rules.some(
        (r) => r.name === rule.name && r.amount === rule.amount + 100,
      ),
    ).toBe(true);
  });
});
