"use client";

import { createContext, useContext, useMemo } from "react";
import {
  CURRENCY_DEFAULTS,
  CURRENCY_SYMBOL,
  DEFAULT_CURRENCY,
  formatMoney,
  type Currency,
  type FormatMoneyOptions,
} from "@/domain/money";
import { moneyErrorText, readMoney } from "@/lib/ui/money";

const CurrencyContext = createContext<{ currency: Currency; moneyEpoch: number }>({
  currency: DEFAULT_CURRENCY,
  moneyEpoch: 0,
});

/** D18: đơn vị tiền của cả sổ, lấy từ máy chủ ở layout (app) (`AppStatusVM.currency`). */
export function CurrencyProvider({
  currency,
  moneyEpoch,
  children,
}: {
  currency: Currency;
  moneyEpoch: number;
  children: React.ReactNode;
}) {
  return (
    <CurrencyContext.Provider value={{ currency, moneyEpoch }}>{children}</CurrencyContext.Provider>
  );
}

export function useCurrency(): Currency {
  return useContext(CurrencyContext).currency;
}

export function useMoneyEpoch(): number {
  return useContext(CurrencyContext).moneyEpoch;
}

export interface MoneyApi {
  currency: Currency;
  /** "JPY" / "VND" (dùng trong nhãn "Số tiền (JPY)"). */
  code: Currency;
  symbol: string;
  /** Ký hiệu đứng trước số (JPY) hay sau số (VND). */
  symbolPosition: "prefix" | "suffix";
  format: (amount: number, options?: FormatMoneyOptions) => string;
  /** Đọc chuỗi ô nhập theo đơn vị: `null` khi trống/sai. */
  read: (raw: string, allowNegative?: boolean) => number | null;
  /** Câu lỗi theo copy-vi cho ô tiền. */
  error: (
    raw: string,
    opts?: { required?: boolean; allowZero?: boolean; allowNegative?: boolean },
  ) => string | undefined;
  /** Placeholder ô tiền: 500 / 50.000. */
  placeholder: string;
  /** "Ví dụ ¥500. Nhập số nguyên yên." / "Ví dụ 50.000 ₫. Nhập số nguyên đồng." */
  hint: string;
  /** "yên" / "đồng" (trong câu "Nhập số nguyên yên"). */
  unitWord: string;
  /** "Số tiền" → "Số tiền (JPY)". */
  label: (base: string) => string;
  /** Ví dụ theo đơn vị (copy-vi-currency): JPY dùng số gốc, VND nhân 100. */
  example: (jpyAmount: number) => string;
}

export function moneyApi(currency: Currency): MoneyApi {
  const ex = CURRENCY_DEFAULTS[currency].exampleAmount;
  const exampleValue = (jpy: number) => (currency === "VND" ? jpy * 100 : jpy);
  return {
    currency,
    code: currency,
    symbol: CURRENCY_SYMBOL[currency],
    symbolPosition: currency === "VND" ? "suffix" : "prefix",
    format: (amount, options) => formatMoney(amount, currency, options),
    read: (raw, allowNegative = false) => readMoney(raw, currency, allowNegative),
    error: (raw, opts) => moneyErrorText(raw, currency, opts),
    placeholder: formatMoney(ex, currency, { symbol: false }),
    hint:
      currency === "VND"
        ? `Ví dụ ${formatMoney(ex, currency)}. Nhập số nguyên đồng.`
        : `Ví dụ ${formatMoney(ex, currency)}. Nhập số nguyên yên.`,
    unitWord: currency === "VND" ? "đồng" : "yên",
    label: (base) => `${base} (${currency})`,
    example: (jpy) => formatMoney(exampleValue(jpy), currency, { symbol: false }),
  };
}

/** Định dạng/đọc tiền theo đơn vị của sổ (client component). */
export function useMoney(): MoneyApi {
  const currency = useCurrency();
  return useMemo(() => moneyApi(currency), [currency]);
}
