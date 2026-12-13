/** Nạp dữ liệu cho tính dòng tiền (D7). Tính toán nằm ở `src/domain/cashflow`. */
import { eq } from "drizzle-orm";
import * as s from "@/db/schema";
import {
  computeAvailableUntilPayday,
  computeCurrentBalance,
  computeForecast,
  type AvailableUntilPayday,
  type CashflowInput,
  type CurrentBalance,
  type Forecast,
} from "@/domain/cashflow";
import type { LocalDate } from "@/domain/dates";
import { yen } from "@/domain/money";
import type { Executor } from "./executor";
import { toCashflowAccount, toPlannedFlow } from "./mappers";
import { loadLedger } from "./transactions";

export async function loadCashflowInput(ex: Executor, today: LocalDate): Promise<CashflowInput> {
  const [accounts, transactions, planned] = await Promise.all([
    ex.select().from(s.accounts),
    loadLedger(ex),
    ex.select().from(s.plannedItems).where(eq(s.plannedItems.status, "planned")),
  ]);
  return {
    accounts: accounts.map(toCashflowAccount),
    transactions,
    planned: planned.map(toPlannedFlow),
    today,
  };
}

export interface CashflowSnapshot {
  current: CurrentBalance;
  available: AvailableUntilPayday;
  forecast: Forecast;
}

/** Ba chỉ số riêng của D7 từ một lần nạp dữ liệu. */
export async function computeCashflow(
  ex: Executor,
  opts: { today: LocalDate; nextPayday: LocalDate; reserve: number; extraDays: number },
): Promise<CashflowSnapshot> {
  const input = await loadCashflowInput(ex, opts.today);
  return {
    current: computeCurrentBalance(input.accounts, input.transactions, opts.today),
    available: computeAvailableUntilPayday({
      ...input,
      nextPayday: opts.nextPayday,
      reserve: yen(opts.reserve),
    }),
    forecast: computeForecast({ ...input, nextPayday: opts.nextPayday, extraDays: opts.extraDays }),
  };
}
