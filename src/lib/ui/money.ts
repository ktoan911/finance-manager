import { formatMoney, MAX_ABS_YEN, parseMoneyInput, type Currency } from "@/domain/money";

/** Đọc số tiền từ chuỗi ô nhập theo đơn vị (D18): `null` khi trống/sai. */
export function readMoney(raw: string, currency: Currency, allowNegative = false): number | null {
  const r = parseMoneyInput(raw, currency, { allowNegative });
  return r.ok ? r.value : null;
}

/** Câu lỗi ô tiền theo copy-vi/copy-vi-currency. */
export function moneyErrorText(
  raw: string,
  currency: Currency,
  opts: { required?: boolean; allowZero?: boolean; allowNegative?: boolean } = {},
): string | undefined {
  const { required = true, allowZero = false, allowNegative = false } = opts;
  const unit = currency === "VND" ? "đồng" : "yên";
  const r = parseMoneyInput(raw, currency, { allowNegative });
  if (!r.ok) {
    if (r.error === "empty") return required ? "Nhập số tiền." : undefined;
    if (r.error === "out_of_range")
      return `Số tiền tối đa là ${formatMoney(MAX_ABS_YEN, currency)}.`;
    if (r.error === "negative") return `Nhập số nguyên ${unit} lớn hơn 0.`;
    // Dán ký hiệu của đơn vị khác (copy-vi-currency "Sai đơn vị khi dán").
    const other = currency === "VND" ? /[¥￥円]|JPY|yen/i : /[₫đĐ]|VND/i;
    if (other.test(raw)) return `Sổ đang dùng ${currency}. Nhập số tiền theo đơn vị này.`;
    return `Nhập số tiền nguyên theo ${currency}.`;
  }
  if (!allowZero && r.value <= 0) return `Nhập số nguyên ${unit} lớn hơn 0.`;
  return undefined;
}

/**
 * Nhãn trục tiền (UI-8, D18): desktop ghi đủ ("¥1.000.000" / "1.000.000 ₫"); mobile rút gọn
 * "¥1,2 triệu", "¥36 nghìn" / "1,2 triệu ₫", "36 nghìn ₫".
 */
export function axisMoney(v: number, compact: boolean, currency: Currency): string {
  if (!compact) return formatMoney(Math.round(v), currency);
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  const fmt = (n: number) => n.toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  let body: string | null = null;
  if (abs >= 1_000_000) body = `${fmt(abs / 1_000_000)} triệu`;
  else if (abs >= 1_000) body = `${fmt(Math.round(abs / 1000))} nghìn`;
  if (body === null) return formatMoney(Math.round(v), currency);
  return currency === "VND" ? `${sign}${body} ₫` : `${sign}¥${body}`;
}
