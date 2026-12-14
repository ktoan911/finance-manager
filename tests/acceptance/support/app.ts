/**
 * Tiện ích cho kịch bản nghiệm thu. CHỈ gọi `src/server/actions/*` và `src/server/queries/*`
 * theo chữ ký trong `src/contracts` (không gọi repo/domain, không ghi DB trực tiếp).
 */
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect } from "vitest";
import type { CompleteOnboardingInput, Result } from "@/contracts";
import { createPlannedItem } from "@/server/actions/planned";
import { completeOnboarding } from "@/server/actions/settings";
import { createTransaction, createTransfer } from "@/server/actions/transactions";
import { getFormOptions } from "@/server/queries/reference";
import { createTestDb, type TestDb } from "../../support/test-db";
import { harness } from "./state";
import { updateAdvisorSettings } from "@/server/actions/advisor";

export const key = () => randomUUID();

/** Cố định "bây giờ" theo giờ Tokyo: `setToday("2026-12-13")` → 12:00 Tokyo ngày đó. */
export function setToday(date: string, time = "03:00:00Z") {
  process.env.APP_FIXED_NOW = `${date}T${time}`;
}

/** Mỗi test: DB libSQL mới đã migrate, đăng nhập là chủ sở hữu. */
export function withFreshDb() {
  let t: TestDb | undefined;
  beforeEach(async () => {
    t = await createTestDb();
    harness.db = t.db;
    harness.auth.mode = "owner";
    harness.getDb.mockClear();
  });
  afterEach(() => {
    harness.db = null;
    t?.cleanup();
    t = undefined;
  });
}

/** Trả `data` nếu ok; nếu không thì fail kèm mã lỗi để dễ đọc báo cáo. */
export function expectOk<T>(res: Result<T>, what = "action"): T {
  if (!res.ok) {
    expect.fail(
      `${what} trả lỗi ${res.error.code}: ${res.error.message} ${JSON.stringify(res.error.fieldErrors ?? {})}`,
    );
  }
  return res.data;
}

export const ACCOUNTS = {
  cash: "Tiền mặt",
  bank: "Ngân hàng chính",
  pasmo: "PASMO",
  card: "Thẻ tín dụng",
} as const;

export const CATEGORIES = {
  rent: "Tiền nhà",
  dining: "Ăn ngoài",
  groceries: "Siêu thị",
  train: "Tàu điện",
  shopping: "Mua sắm",
  fees: "Phí",
  income: "Thu nhập",
} as const;

export const OPENING_DATE = "2026-11-01";

/** Thiết lập ban đầu chuẩn (D11, hư cấu). Số dư thanh khoản ban đầu = 20.000 + 300.000 + 0 = 320.000. */
export function standardOnboarding(
  overrides: Partial<CompleteOnboardingInput> = {},
): CompleteOnboardingInput {
  return {
    moneyEpoch: 0,
    payDay: 25,
    budgetMode: "pay_period",
    reserveAmount: 0,
    accounts: [
      { name: ACCOUNTS.cash, type: "cash", openingBalance: 20_000, openingDate: OPENING_DATE },
      { name: ACCOUNTS.bank, type: "bank", openingBalance: 300_000, openingDate: OPENING_DATE },
      { name: ACCOUNTS.pasmo, type: "ewallet", openingBalance: 0, openingDate: OPENING_DATE },
      { name: ACCOUNTS.card, type: "credit_card", openingBalance: 0, openingDate: OPENING_DATE },
    ],
    categories: [
      { name: CATEGORIES.rent, kind: "expense", spendingGroup: "fixed", defaultLimit: 80_000 },
      {
        name: CATEGORIES.dining,
        kind: "expense",
        spendingGroup: "flexible",
        rolloverPolicy: "carry",
        defaultLimit: 30_000,
      },
      {
        name: CATEGORIES.groceries,
        kind: "expense",
        spendingGroup: "essential",
        rolloverPolicy: "return_unassigned",
        defaultLimit: 40_000,
      },
      {
        name: CATEGORIES.train,
        kind: "expense",
        spendingGroup: "essential",
        rolloverPolicy: "carry",
        defaultLimit: 10_000,
      },
      {
        name: CATEGORIES.shopping,
        kind: "expense",
        spendingGroup: "flexible",
        rolloverPolicy: "carry",
        defaultLimit: 20_000,
      },
      { name: CATEGORIES.fees, kind: "expense", spendingGroup: "one_off", defaultLimit: null },
      { name: CATEGORIES.income, kind: "income" },
    ],
    ...overrides,
  };
}

export interface Ids {
  acc: Record<keyof typeof ACCOUNTS, string>;
  cat: Record<keyof typeof CATEGORIES, string>;
  firstPeriodStart: string;
}

/** Chạy thiết lập ban đầu qua action rồi lấy id theo tên qua `getFormOptions()`. */
export async function onboard(overrides: Partial<CompleteOnboardingInput> = {}): Promise<Ids> {
  const res = expectOk(
    await completeOnboarding(standardOnboarding(overrides)),
    "completeOnboarding",
  );
  // D25b §4: "AI tự phân bổ và tự bù" mặc định BẬT sẽ tự chuyển hạn mức khi chi vượt. Nghiệm thu
  // Đợt 1 kiểm cơ chế thủ công của D6 (chuyển/ứng/chuyển dư theo chính sách) nên tắt tự động;
  // hành vi tự động có test riêng ở tests/integration/advisor-d25b.test.ts.
  expectOk(await updateAdvisorSettings({ autoEnabled: false }), "updateAdvisorSettings");
  const opts = await getFormOptions();
  const accountId = (name: string) => {
    const a = opts.accounts.find((x) => x.name === name);
    if (!a) expect.fail(`getFormOptions thiếu tài khoản "${name}"`);
    return a.id;
  };
  const categoryId = (name: string) => {
    const c = opts.categories.find((x) => x.name === name);
    if (!c) expect.fail(`getFormOptions thiếu danh mục "${name}"`);
    return c.id;
  };
  return {
    acc: {
      cash: accountId(ACCOUNTS.cash),
      bank: accountId(ACCOUNTS.bank),
      pasmo: accountId(ACCOUNTS.pasmo),
      card: accountId(ACCOUNTS.card),
    },
    cat: {
      rent: categoryId(CATEGORIES.rent),
      dining: categoryId(CATEGORIES.dining),
      groceries: categoryId(CATEGORIES.groceries),
      train: categoryId(CATEGORIES.train),
      shopping: categoryId(CATEGORIES.shopping),
      fees: categoryId(CATEGORIES.fees),
      income: categoryId(CATEGORIES.income),
    },
    firstPeriodStart: res.firstPeriodStart,
  };
}

/** Dòng ngân sách theo tên danh mục. */
export function line<T extends { category: { name: string } }>(lines: T[], name: string): T {
  const found = lines.find((l) => l.category.name === name);
  if (!found) expect.fail(`không có dòng ngân sách "${name}"`);
  return found;
}

// ---------------------------------------------------------------------------
// Ghi nhanh qua action
// ---------------------------------------------------------------------------

export async function addCategorized(
  type: "income" | "expense" | "refund",
  p: { date: string; accountId: string; categoryId: string; amount: number; merchant?: string },
) {
  return expectOk(
    await createTransaction({
      moneyEpoch: 0,
      type,
      idempotencyKey: key(),
      date: p.date,
      accountId: p.accountId,
      amount: p.amount,
      merchant: p.merchant ?? null,
      splits: [{ categoryId: p.categoryId, amount: p.amount }],
    }),
    `createTransaction(${type})`,
  ).transaction;
}

export const addExpense = (p: Parameters<typeof addCategorized>[1]) => addCategorized("expense", p);

export async function addTransfer(p: {
  date: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  fee?: { amount: number; categoryId: string };
}) {
  return expectOk(
    await createTransfer({ moneyEpoch: 0, idempotencyKey: key(), note: null, fee: null, ...p }),
    "createTransfer",
  ).transaction;
}

export async function addPlanned(p: {
  date: string;
  direction: "in" | "out";
  amount: number;
  accountId: string;
  label: string;
  confirmed?: boolean;
}) {
  return expectOk(
    await createPlannedItem({ moneyEpoch: 0, idempotencyKey: key(), confirmed: false, ...p }),
    "createPlannedItem",
  ).plannedItem;
}

/** Chỉ chạy thiết lập ban đầu (bộ tài khoản/danh mục tùy ý), không tra id. */
export async function onboardOnly(overrides: Partial<CompleteOnboardingInput> = {}) {
  return expectOk(await completeOnboarding(standardOnboarding(overrides)), "completeOnboarding");
}
