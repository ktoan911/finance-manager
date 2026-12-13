import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyRateTable, defaultDraft, parseDraft } from "@/components/savings/draft-model";
import type { ChangeCurrencyInput, Result } from "@/contracts";
import type { SavingsCalcInput } from "@/contracts/savings";
import type { Db } from "@/db/create-client";
import { savingsScenarios } from "@/db/savings-schema";
import * as s from "@/db/schema";
import { asLocalDate } from "@/domain/dates";
import { buildFixture, FX } from "@/fixtures/build-fixture";
import { insertFixture } from "@/fixtures/insert-fixture";
import { advanceBudget } from "@/server/actions/budget";
import { matchPlannedItem, unmatchPlannedItem } from "@/server/actions/planned";
import {
  calculateSavings,
  saveSavingsScenario,
  upsertSavingsRateTable,
} from "@/server/actions/savings";
import { changeCurrency, updateSettings } from "@/server/actions/settings";
import { deleteTransaction, updateTransaction } from "@/server/actions/transactions";
import { getCashflow } from "@/server/queries/cashflow";
import { getAppStatus, getSettings } from "@/server/queries/settings";
import { remainderKeyOf } from "@/server/repo/matching";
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

const TODAY = asLocalDate("2026-12-13");
const PLAN_ID = "plan_electric_A";
const TX_ID = "fin-electricity";
let t: TestDb;

beforeEach(async () => {
  vi.stubEnv("APP_FIXED_NOW", `${TODAY}T03:00:00Z`);
  t = await createTestDb();
  state.db = t.db;
  await insertFixture(t.db, buildFixture(TODAY));
});

afterEach(() => {
  t?.cleanup();
  vi.unstubAllEnvs();
});

function must<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.data;
}

async function convertToVnd() {
  const input = {
    idempotencyKey: crypto.randomUUID(),
    to: "VND",
    mode: "convert",
    rateNum: 100,
    rateDen: 1,
  } satisfies ChangeCurrencyInput;
  const preview = must(await changeCurrency({ ...input, dryRun: true }));
  const confirmed = must(
    await changeCurrency({ ...input, previewFingerprint: preview.previewFingerprint! }),
  );
  expect(confirmed.settings.currency).toBe("VND");
}

async function insertElectricityPayment() {
  await t.db.insert(s.transactions).values({
    id: TX_ID,
    type: "expense",
    date: TODAY,
    amount: 5_000,
    accountId: FX.accounts.bank,
    merchant: "Điện lực",
  });
  await t.db.insert(s.transactionSplits).values({
    id: `${TX_ID}-split`,
    transactionId: TX_ID,
    categoryId: FX.categories.utilities,
    amount: 5_000,
  });
}

const currencyChanged = {
  ok: false,
  error: {
    code: "CONFLICT",
    message: "Đơn vị tiền của sổ vừa thay đổi. Tải lại trang để nhập theo VND.",
    details: { reason: "currency_changed" },
  },
};

it("FIN-1: bản sửa giao dịch mở trước D18 không được ghi đè tiền đã quy đổi", async () => {
  await insertElectricityPayment();
  const { moneyEpoch } = await getAppStatus();
  const before = await t.db.select().from(s.transactions).where(eq(s.transactions.id, TX_ID)).get();
  await convertToVnd();

  const update = await updateTransaction({
    moneyEpoch,
    id: TX_ID,
    expectedUpdatedAt: before!.updatedAt,
    type: "expense",
    date: TODAY,
    accountId: FX.accounts.bank,
    amount: before!.amount,
    merchant: before!.merchant,
    note: "Sửa ghi chú từ tab cũ",
    splits: [{ id: `${TX_ID}-split`, categoryId: FX.categories.utilities, amount: before!.amount }],
  });

  const current = await t.db
    .select()
    .from(s.transactions)
    .where(eq(s.transactions.id, TX_ID))
    .get();
  const split = await t.db
    .select()
    .from(s.transactionSplits)
    .where(eq(s.transactionSplits.id, `${TX_ID}-split`))
    .get();
  expect(update).toMatchObject(currencyChanged);
  expect(current).toMatchObject({ amount: 500_000, note: before!.note });
  expect(split?.amount).toBe(500_000);
});

it("FIN-1: lưu số ngày dự báo không ghi đè tiền dự phòng đã quy đổi", async () => {
  const { moneyEpoch } = await getAppStatus();
  const { settings } = await getSettings();
  expect(settings.reserveAmount).toBe(30_000);
  await convertToVnd();

  const result = await updateSettings({
    moneyEpoch,
    reserveAmount: settings.reserveAmount,
    payDay: settings.payDay,
    budgetMode: settings.budgetMode,
    forecastExtraDays: settings.forecastExtraDays + 1,
  });

  expect(result).toMatchObject(currencyChanged);
  expect((await getSettings()).settings).toMatchObject({
    reserveAmount: 3_000_000,
    forecastExtraDays: settings.forecastExtraDays,
  });
});

it("FIN-1: UI-12 từ chối xác nhận cũ sau quy đổi kể cả khi nguồn vẫn còn 0", async () => {
  const { moneyEpoch } = await getAppStatus();
  const fromPeriodStart = asLocalDate("2026-12-25");
  const input = {
    moneyEpoch,
    toPeriodStart: asLocalDate("2026-11-25"),
    toCategoryId: FX.categories.dining,
    fromPeriodStart,
    fromCategoryId: FX.categories.dining,
  };
  must(await advanceBudget({ ...input, idempotencyKey: crypto.randomUUID(), amount: 26_000 }));
  const pending = { ...input, idempotencyKey: crypto.randomUUID(), amount: 10_000 };
  const preview = must(await advanceBudget({ ...pending, dryRun: true }));
  const source = preview.effects.find((effect) => effect.periodStart === fromPeriodStart);
  expect(source).toMatchObject({ remainingBefore: 0, remainingAfter: -10_000 });
  await convertToVnd();

  const result = await advanceBudget({
    ...pending,
    expectedSourceRemaining: source!.remainingBefore,
  });
  const movement = await t.db
    .select()
    .from(s.budgetMovements)
    .where(eq(s.budgetMovements.idempotencyKey, pending.idempotencyKey))
    .get();
  expect(result).toMatchObject(currencyChanged);
  expect(movement).toBeUndefined();
});

const partialMatch = {
  moneyEpoch: 0,
  plannedItemId: PLAN_ID,
  transactionId: TX_ID,
  remainder: "keep",
} as const;

function electricityRemainder() {
  return t.db
    .select()
    .from(s.plannedItems)
    .where(eq(s.plannedItems.idempotencyKey, remainderKeyOf(PLAN_ID)))
    .get();
}

function editElectricityPayment(amount: number) {
  return updateTransaction({
    moneyEpoch: 0,
    id: TX_ID,
    type: "expense",
    date: TODAY,
    accountId: FX.accounts.bank,
    merchant: "Điện lực",
    amount,
    splits: [{ id: `${TX_ID}-split`, categoryId: FX.categories.utilities, amount }],
  });
}

it("FIN-2: khớp lại với lựa chọn giữ phải đưa 1.800 yên trở lại dự báo", async () => {
  await insertElectricityPayment();
  must(await matchPlannedItem(partialMatch));
  const original = await electricityRemainder();
  expect(original).toMatchObject({ status: "planned", amount: 1_800 });
  must(await unmatchPlannedItem({ plannedItemId: PLAN_ID }));
  expect(await electricityRemainder()).toMatchObject({ id: original!.id, status: "cancelled" });
  must(await matchPlannedItem(partialMatch));

  const row = await electricityRemainder();
  expect(row).toMatchObject({ id: original!.id, status: "planned" });
  const forecast = await getCashflow();
  expect(forecast.plannedItems.find((planned) => planned.id === row?.id)?.amount).toBe(1_800);
});

it("FIN-2: dùng lại phần còn lại với số tiền và ngày của lần khớp mới", async () => {
  await insertElectricityPayment();
  must(await matchPlannedItem(partialMatch));
  const original = await electricityRemainder();
  must(await unmatchPlannedItem({ plannedItemId: PLAN_ID }));
  must(await editElectricityPayment(1_000));
  const remainderDate = asLocalDate("2026-12-15");
  must(await matchPlannedItem({ ...partialMatch, remainderDate }));
  expect(await electricityRemainder()).toMatchObject({
    id: original!.id,
    status: "planned",
    amount: 5_800,
    date: remainderDate,
  });
});

it("FIN-3: xóa giao dịch khớp một phần chỉ trả 6.800 yên về dự báo", async () => {
  await insertElectricityPayment();
  must(await matchPlannedItem(partialMatch));
  const remainder = await electricityRemainder();
  expect(remainder).toMatchObject({ status: "planned", amount: 1_800 });
  must(await deleteTransaction({ id: TX_ID }));

  expect(await electricityRemainder()).toMatchObject({ status: "cancelled" });
  const plan = await t.db.select().from(s.plannedItems).where(eq(s.plannedItems.id, PLAN_ID)).get();
  expect(plan).toMatchObject({ status: "planned", matchedTransactionId: null, amount: 6_800 });

  const forecast = await getCashflow();
  const remaining = forecast.plannedItems.filter(
    (planned) => planned.id === PLAN_ID || planned.id === remainder!.id,
  );
  expect(remaining.reduce((sum, planned) => sum + planned.amount, 0)).toBe(6_800);
});

it("FIN-4: tự chọn dòng 6 tháng phải dùng cách xử lý đáo hạn của dòng đó", async () => {
  const table = must(
    await upsertSavingsRateTable({
      moneyEpoch: 0,
      institution: "Ngân hàng thử nghiệm",
      productName: "Tiền gửi có kỳ hạn",
      recordedOn: TODAY,
      ordinaryRatePpm: 0,
      rows: [
        { termMonths: 6, ratePpm: 10_000, onMaturity: "to_ordinary" },
        { termMonths: 24, ratePpm: 5_000, onMaturity: "rollover_principal_and_interest" },
      ],
    }),
  );
  const draft = applyRateTable(
    {
      ...defaultDraft(asLocalDate("2027-01-01"), "exempt", "JPY"),
      initialDeposit: "1000000",
      monthlyDeposit: "0",
      autoFitTerm: true,
    },
    table,
    24,
  );
  const parsed = parseDraft(draft, "JPY");
  expect(parsed.errors).toEqual({});
  const vm = must(await calculateSavings(parsed.input!));
  const lump = vm.strategies.find((strategy) => strategy.key === "lump_sum")!;
  expect({
    bookTerms: lump.books.map((book) => book.termMonths),
    finalTotal: lump.valuation?.finalTotal,
  }).toEqual({ bookTerms: [6], finalTotal: 1_049_589 });
});

it("FIN-5: không lưu lại số đã tính theo JPY với nhãn VND", async () => {
  const calc = {
    startDate: "2027-01-01",
    horizonMonths: 12,
    initialDeposit: 1_000_000,
    monthlyDeposit: 0,
    product: { termMonths: 12, ratePpm: 300, ordinaryRatePpm: 0 },
    tax: { kind: "japan" },
  } satisfies SavingsCalcInput;
  const preview = must(await calculateSavings(calc));
  expect(preview).toMatchObject({ currency: "JPY", totalPrincipal: 1_000_000 });
  await convertToVnd();

  const idempotencyKey = crypto.randomUUID();
  const { moneyEpoch } = await getAppStatus();
  const input = { idempotencyKey, moneyEpoch, name: "Kịch bản từ tab cũ", calc };
  const result = await saveSavingsScenario({ ...input, computedCurrency: preview.currency });
  expect(result).toMatchObject(currencyChanged);
  const saved = await t.db
    .select()
    .from(savingsScenarios)
    .where(eq(savingsScenarios.idempotencyKey, idempotencyKey))
    .get();
  expect(saved).toBeUndefined();

  const recalculated = must(await calculateSavings(calc));
  const fresh = must(
    await saveSavingsScenario({ ...input, computedCurrency: recalculated.currency }),
  );
  expect(fresh.replayed).toBe(false);
});

it("FIN-6: sửa tiền điện từ 5.000 xuống 1.000 cập nhật phần còn lại lên 5.800", async () => {
  await insertElectricityPayment();
  must(await matchPlannedItem(partialMatch));
  const remainder = await electricityRemainder();
  expect(remainder).toMatchObject({ status: "planned", amount: 1_800 });

  must(await editElectricityPayment(1_000));

  const forecast = await getCashflow();
  const remaining = forecast.plannedItems.filter(
    (planned) => planned.id === PLAN_ID || planned.id === remainder!.id,
  );
  expect(remaining.reduce((sum, planned) => sum + planned.amount, 0)).toBe(5_800);
});

it("FIN-6: trả đủ đóng phần còn lại và lần sửa thiếu tiền dùng lại phần đó", async () => {
  await insertElectricityPayment();
  const remainderDate = asLocalDate("2026-12-15");
  must(await matchPlannedItem({ ...partialMatch, remainderDate }));
  const original = await electricityRemainder();
  must(await editElectricityPayment(6_800));
  expect(await electricityRemainder()).toMatchObject({ id: original!.id, status: "cancelled" });
  const forecast = await getCashflow();
  expect(forecast.plannedItems.some((item) => item.id === original?.id)).toBe(false);
  must(await editElectricityPayment(5_000));
  expect(await electricityRemainder()).toMatchObject({
    id: original!.id,
    status: "planned",
    amount: 1_800,
    date: remainderDate,
  });
});

it("FIN-6: lựa chọn đóng vẫn có hiệu lực khi sửa lên đủ rồi xuống thiếu", async () => {
  await insertElectricityPayment();
  must(await matchPlannedItem({ ...partialMatch, remainder: "close" }));
  must(await editElectricityPayment(7_000));
  must(await editElectricityPayment(5_000));
  expect(await electricityRemainder()).toBeUndefined();
});
