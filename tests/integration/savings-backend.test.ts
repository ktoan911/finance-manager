/**
 * Backend máy tính tiết kiệm (D15/D15a): action/query thật trên DB libSQL đã migrate + fixture,
 * auth mock (D8). Kiểm: không ghi giao dịch, idempotency khi lưu, bảng lãi trùng kỳ hạn, nhắc đáo hạn,
 * kịch bản giữ nguyên số khi bảng lãi đổi.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db/create-client";
import * as s from "@/db/schema";
import * as sv from "@/db/savings-schema";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import type { SavingsCalcInput } from "@/contracts/savings";
import { createTestDb, type TestDb } from "../support/test-db";

const state = vi.hoisted(() => ({ db: null as unknown as Db, authorized: true }));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/db/client", () => ({ getDb: vi.fn(async () => state.db) }));
vi.mock("@/server/auth/require-owner", () => {
  const session = { userId: "u1", email: "owner@example.com", name: "Chủ" };
  return {
    requireOwner: vi.fn(async () => {
      if (!state.authorized) throw new Error("NEXT_REDIRECT:/login");
      return session;
    }),
    requireOwnerForAction: vi.fn(async () =>
      state.authorized
        ? { ok: true, session }
        : { ok: false, error: { code: "UNAUTHORIZED", message: "Cần đăng nhập" } },
    ),
    requireOwnerForRoute: vi.fn(),
  };
});

import * as actions from "@/server/actions/savings";
import * as queries from "@/server/queries/savings";

const TODAY = "2026-12-13";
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
  state.authorized = true;
  await insertFixture(t.db, buildFixture(TODAY));
});
afterEach(() => t?.cleanup());

type R<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string; fieldErrors?: Record<string, string[]> } };
function must<T>(r: R<T>): T {
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return r.data;
}

const calc = (over: Partial<SavingsCalcInput> = {}): SavingsCalcInput => ({
  startDate: "2027-01-01",
  horizonMonths: 12,
  initialDeposit: 1_000_000,
  monthlyDeposit: 0,
  product: { termMonths: 12, ratePpm: 300, ordinaryRatePpm: 0 },
  tax: { kind: "japan" },
  ...over,
});

async function businessCounts() {
  const [tx, mv, pl] = await Promise.all([
    t.db.select().from(s.transactions),
    t.db.select().from(s.budgetMovements),
    t.db.select().from(s.plannedItems),
  ]);
  return { tx: tx.length, mv: mv.length, pl: pl.length };
}

describe("D8", () => {
  it("chặn mọi action/query khi chưa đăng nhập", async () => {
    state.authorized = false;
    for (const fn of Object.values(actions)) {
      const res = (await (fn as (a: unknown) => Promise<R<unknown>>)({})) as R<unknown>;
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe("UNAUTHORIZED");
    }
    await expect(queries.getSavingsOverview()).rejects.toThrow(/NEXT_REDIRECT/);
  });
});

describe("calculateSavings", () => {
  it("(c) gửi một lần 12 tháng @0,3 %: lãi 3.000, thuế 459 + 150, tổng 1.002.391; không ghi gì", async () => {
    const before = await businessCounts();
    const vm = must(await actions.calculateSavings(calc()));
    const lump = vm.strategies.find((s) => s.key === "lump_sum")!;
    expect(lump.valuation).toMatchObject({
      grossInterest: 3000,
      tax: 609,
      netInterest: 2391,
      finalTotal: 1_002_391,
    });
    expect(lump.taxByComponent.map((c) => c.amount)).toEqual([459, 150]);
    expect(vm.suggestions.map((s) => s.code)).toContain("G14");
    const g14 = vm.suggestions.find((s) => s.code === "G14")!;
    expect(g14.message).toBe("Thuế ước tính ¥609. Bạn nhận ¥2.391 tiền lãi sau thuế.");
    expect(g14.why.map((w) => w.value)).toEqual(
      expect.arrayContaining(["¥609", "¥2.391", "¥459", "¥150"]),
    );
    expect(await businessCounts()).toEqual(before);
  });

  it("chưa có dòng góp → noDeposits, không xếp hạng", async () => {
    const vm = must(await actions.calculateSavings(calc({ initialDeposit: 0 })));
    expect(vm.noDeposits).toBe(true);
    expect(vm.strategies).toEqual([]);
  });

  it("nhập sai: lãi âm, kỳ hạn 0, ngày cần tiền ngoài tầm nhìn, tổng vượt D3", async () => {
    const bad = await actions.calculateSavings(
      calc({ product: { termMonths: 0, ratePpm: -1, ordinaryRatePpm: 0 } }),
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok)
      expect(Object.keys(bad.error.fieldErrors ?? {})).toEqual(
        expect.arrayContaining(["product.termMonths", "product.ratePpm"]),
      );
    const need = await actions.calculateSavings(calc({ need: { amount: 1, date: "2029-01-01" } }));
    expect(need.ok).toBe(false);
    if (!need.ok)
      expect(need.error.fieldErrors?.["need.date"]).toEqual([
        "Ngày cần tiền phải nằm trong tầm nhìn.",
      ]);
    const big = await actions.calculateSavings(
      calc({ initialDeposit: 1_000_000_000_000, monthlyDeposit: 1 }),
    );
    expect(big.ok).toBe(false);
    if (!big.ok)
      expect(big.error.message).toBe(
        "Tổng vượt giới hạn tính. Thử giảm số tiền hoặc rút ngắn thời gian.",
      );
  });

  it("G03 → G06 theo thứ tự ưu tiên, kèm 'Vì sao'", async () => {
    const vm = must(
      await actions.calculateSavings(
        calc({
          initialDeposit: 300_000,
          need: { amount: 120_000, date: "2027-06-01" },
          selected: "lump_sum",
        }),
      ),
    );
    const codes = vm.suggestions.map((s) => s.code);
    expect(codes.slice(0, 2)).toEqual(["G03", "G06"]);
    const g06 = vm.suggestions[1]!;
    expect(g06.message).toBe(
      "Thử giữ ¥120.000 ở không kỳ hạn để có đủ ¥120.000 vào 01/06/2027. Xem chênh lệch lãi.",
    );
    expect(g06.condition).not.toBe("");
  });
});

describe("solveSavings", () => {
  it("0 %, mục tiêu 400.000 với 100.000 ban đầu, 12 tháng → 25.000; 24.999 chỉ được 399.988", async () => {
    const base = {
      ...calc({
        initialDeposit: 100_000,
        product: { termMonths: 3, ratePpm: 0, ordinaryRatePpm: 0 },
      }),
    };
    const { monthlyDeposit: _m, horizonMonths: _h, ...rest } = base;
    const vm = must(
      await actions.solveSavings({
        mode: "monthly",
        target: 400_000,
        horizonMonths: 12,
        base: rest,
      }),
    );
    const row = vm.rows.find((r) => r.key === "separate_books")!;
    expect(row).toMatchObject({
      status: "found",
      monthlyDeposit: 25_000,
      finalTotal: 400_000,
      finalTotalBelow: 399_988,
    });
    expect(vm.rows.find((r) => r.key === "lump_sum")!.status).toBe("unreachable");
    const months = must(
      await actions.solveSavings({
        mode: "months",
        target: 400_000,
        monthlyDeposit: 25_000,
        maxMonths: 60,
        base: rest,
      }),
    );
    expect(months.rows.find((r) => r.key === "ordinary_only")).toMatchObject({
      status: "found",
      months: 12,
      reachDate: "2028-01-01",
    });
    const notReached = must(
      await actions.solveSavings({
        mode: "months",
        target: 10_000_000,
        monthlyDeposit: 1000,
        maxMonths: 6,
        base: rest,
      }),
    );
    expect(notReached.suggestions.map((s) => s.code)).toEqual(["G13"]);
  });
});

describe("bảng lãi, kịch bản, nhắc", () => {
  const table = {
    institution: "Ngân hàng A",
    productName: "Định kỳ",
    recordedOn: "2026-12-13",
    ordinaryRatePpm: 100,
    rows: [
      { termMonths: 3, ratePpm: 300 },
      {
        termMonths: 12,
        ratePpm: 400,
        compounding: "none" as const,
        onMaturity: "rollover_principal_and_interest" as const,
      },
    ],
  };

  it("trùng kỳ hạn → VALIDATION tại dòng; trùng tên → CONFLICT; sửa thay dòng", async () => {
    const dup = await actions.upsertSavingsRateTable({
      moneyEpoch: 0,
      ...table,
      rows: [table.rows[0]!, table.rows[0]!],
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok)
      expect(dup.error.fieldErrors?.["rows.1.termMonths"]?.[0]).toContain(
        "Kỳ hạn này đã có trong bảng",
      );
    const created = must(await actions.upsertSavingsRateTable({ moneyEpoch: 0, ...table }));
    expect(created.rows.map((r) => r.termLabel)).toEqual(["3 tháng", "1 năm"]);
    const conflict = await actions.upsertSavingsRateTable({ moneyEpoch: 0, ...table });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe("CONFLICT");
    const edited = must(
      await actions.upsertSavingsRateTable({
        moneyEpoch: 0,
        ...table,
        id: created.id,
        rows: [{ termMonths: 6, ratePpm: 350 }],
      }),
    );
    expect(edited.rows.map((r) => r.termMonths)).toEqual([6]);
  });

  it("lưu kịch bản idempotent, giữ số cũ khi bảng lãi đổi, nhắc đáo hạn, xóa kèm nhắc", async () => {
    const tableVm = must(await actions.upsertSavingsRateTable({ moneyEpoch: 0, ...table }));
    const before = await businessCounts();
    const key = crypto.randomUUID();
    const input = {
      idempotencyKey: key,
      name: "Du lịch",
      computedCurrency: "JPY" as const,
      goalId: FX.goals.travel,
      calc: calc({ rateTableId: tableVm.id, target: 1_100_000 }),
    };
    const first = must(await actions.saveSavingsScenario({ moneyEpoch: 0, ...input }));
    const again = must(await actions.saveSavingsScenario({ moneyEpoch: 0, ...input }));
    expect(again).toEqual({ id: first.id, replayed: true });
    expect((await t.db.select().from(sv.savingsScenarios)).length).toBe(1);
    expect(await businessCounts()).toEqual(before);

    const detail = await queries.getSavingsScenario({ id: first.id });
    expect(detail.rateTableLabel).toBe("Ngân hàng A · Định kỳ");
    expect(detail.rateTableChanged).toBe(false);
    expect(detail.goalName).not.toBeNull();
    const lumpFinal = detail.result.strategies.find((s) => s.key === "lump_sum")!.valuation!
      .finalTotal;
    expect(lumpFinal).toBe(1_002_391);

    // Đổi bảng lãi: bản đã lưu giữ nguyên số, báo "Bảng lãi nguồn đã đổi".
    await new Promise((r) => setTimeout(r, 5));
    must(
      await actions.upsertSavingsRateTable({
        moneyEpoch: 0,
        ...table,
        id: tableVm.id,
        rows: [{ termMonths: 12, ratePpm: 900 }],
      }),
    );
    const after = await queries.getSavingsScenario({ id: first.id });
    expect(after.rateTableChanged).toBe(true);
    expect(after.result.strategies.find((s) => s.key === "lump_sum")!.valuation!.finalTotal).toBe(
      1_002_391,
    );

    // Nhắc trước 7 ngày cho sổ đáo hạn 01/01/2028 → 25/12/2027; mốc đã qua → VALIDATION.
    const book = detail.result.strategies.find((s) => s.key === "lump_sum")!.books[0]!;
    const rk = crypto.randomUUID();
    const reminder = must(
      await actions.createSavingsReminder({
        idempotencyKey: rk,
        scenarioId: first.id,
        strategy: "lump_sum",
        bookId: book.id,
        daysBefore: 7,
      }),
    );
    expect(reminder.remindOn).toBe("2027-12-25");
    const replay = must(
      await actions.createSavingsReminder({
        idempotencyKey: rk,
        scenarioId: first.id,
        strategy: "lump_sum",
        bookId: book.id,
        daysBefore: 7,
      }),
    );
    expect(replay.replayed).toBe(true);
    const dupBook = await actions.createSavingsReminder({
      idempotencyKey: crypto.randomUUID(),
      scenarioId: first.id,
      strategy: "lump_sum",
      bookId: book.id,
      daysBefore: 3,
    });
    expect(dupBook.ok).toBe(false);
    const overview = await queries.getSavingsOverview();
    expect(overview.scenarios[0]!.reminderCount).toBe(1);
    expect(overview.reminders[0]).toMatchObject({ remindOn: "2027-12-25", due: false });

    const removed = must(await actions.deleteSavingsScenario({ id: first.id }));
    expect(removed.deletedReminders).toBe(1);
    expect((await t.db.select().from(sv.savingsReminders)).length).toBe(0);
    expect(await businessCounts()).toEqual(before);
  });
});

describe("D18: đơn vị tiền", () => {
  it("VND: VM mang currency, câu gợi ý định dạng ₫, hồ sơ thuế mặc định Không chịu thuế; kịch bản giữ đơn vị lúc lưu", async () => {
    const jpy = must(
      await actions.saveSavingsScenario({
        moneyEpoch: 0,
        idempotencyKey: crypto.randomUUID(),
        name: "Bản yên",
        computedCurrency: "JPY",
        calc: calc(),
      }),
    );
    await t.db.update(s.settings).set({ currency: "VND" });
    const overview = await queries.getSavingsOverview();
    expect(overview.currency).toBe("VND");
    expect(overview.defaultTaxKind).toBe("exempt");
    expect(overview.scenarios.find((x) => x.id === jpy.id)).toMatchObject({
      currency: "JPY",
      currencyDiffers: true,
    });
    const saved = await queries.getSavingsScenario({ id: jpy.id });
    expect(saved.result.currency).toBe("JPY");

    const vm = must(await actions.calculateSavings(calc()));
    expect(vm.currency).toBe("VND");
    const g14 = vm.suggestions.find((x) => x.code === "G14")!;
    expect(g14.message).toBe("Thuế ước tính 609\u00a0₫. Bạn nhận 2.391\u00a0₫ tiền lãi sau thuế.");
    expect(g14.message).not.toContain("¥");
    const vnd = must(
      await actions.saveSavingsScenario({
        moneyEpoch: 0,
        idempotencyKey: crypto.randomUUID(),
        name: "Bản đồng",
        computedCurrency: vm.currency,
        calc: calc(),
      }),
    );
    const list = await queries.getSavingsOverview();
    expect(list.scenarios.find((x) => x.id === vnd.id)).toMatchObject({
      currency: "VND",
      currencyDiffers: false,
    });
  });
});
