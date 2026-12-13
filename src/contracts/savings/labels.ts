/**
 * Nhãn tiếng Việt dùng chung server/client cho máy tính tiết kiệm (copy-vi-savings.md).
 * Thuần TS, không IO.
 */
import type { CompoundingValue, MaturityValue, StrategyValue, TaxKind, ValuationValue } from ".";

export const STRATEGY_LABEL: Record<StrategyValue, string> = {
  separate_books: "Mở từng sổ",
  single_book: "Gửi góp vào một sổ",
  lump_sum: "Gửi một lần",
  ordinary_only: "Không kỳ hạn",
};

export const STRATEGY_DESCRIPTION: Record<StrategyValue, string> = {
  separate_books: "Mỗi lần gửi mở một khoản có kỳ hạn riêng.",
  single_book: "Mỗi lần góp hưởng lãi từ ngày tiền vào. Bản tính này giả định chung ngày kết thúc.",
  lump_sum: "Chỉ dùng tiền ban đầu để tham chiếu.",
  ordinary_only: "Tiền góp giữ ở lãi suất không kỳ hạn bạn đã nhập.",
};

export const COMPOUNDING_LABEL: Record<CompoundingValue, string> = {
  none: "Lãi đơn đến đáo hạn",
  monthly: "Nhập gốc hằng tháng",
  semiannual: "Nhập gốc nửa năm",
  annual: "Nhập gốc hằng năm",
};

export const MATURITY_LABEL: Record<MaturityValue, string> = {
  to_ordinary: "Chuyển gốc và lãi về không kỳ hạn",
  rollover_principal: "Tái tục gốc",
  rollover_principal_and_interest: "Tái tục gốc và lãi ròng",
};

export const MATURITY_SHORT: Record<MaturityValue, string> = {
  to_ordinary: "Rút về",
  rollover_principal: "Tái tục gốc",
  rollover_principal_and_interest: "Tái tục",
};

export const VALUATION_LABEL: Record<ValuationValue, string> = {
  at_end: "Giả sử rút hết vào ngày xem",
  hold_to_maturity: "Giữ đến đáo hạn",
};

export const TAX_KIND_LABEL: Record<TaxKind, string> = {
  japan: "Nhật Bản · 20,315%",
  exempt: "Không chịu thuế · giả định",
  custom: "Tỷ lệ tùy chỉnh",
};

export const SEVERITY_LABEL = { warning: "Cảnh báo", advice: "Khuyên", info: "Thông tin" } as const;

/** `300` → `0,300%`. */
export function formatRatePercent(ratePpm: number): string {
  const sign = ratePpm < 0 ? "−" : "";
  const abs = Math.abs(ratePpm);
  return `${sign}${Math.floor(abs / 1000)},${String(abs % 1000).padStart(3, "0")}%`;
}

/** `12` → `1 năm`, `18` → `18 tháng`, `36` → `3 năm`. */
export function formatTerm(months: number): string {
  return months % 12 === 0 ? `${months / 12} năm` : `${months} tháng`;
}

/**
 * Đọc lãi suất người dùng gõ (phần trăm/năm) → RatePpm, `null` nếu trống, `undefined` nếu sai.
 * Chấp nhận một dấu `,` hoặc `.` thập phân, tối đa 3 chữ số lẻ, chữ số full-width, dấu `%`.
 */
export function parsePercentToPpm(
  raw: string,
  opts: { allowNegative?: boolean } = {},
): number | null | undefined {
  const s = raw
    .replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[\s 　]/g, "")
    .replace(/[−–]/g, "-")
    .replace(/%$/, "");
  if (s === "") return null;
  const m = /^(-?)(\d{1,3})(?:[.,](\d{0,3}))?$/.exec(s);
  if (!m) return undefined;
  if (m[1] && !opts.allowNegative) return undefined;
  const value = Number(m[2]) * 1000 + Number((m[3] ?? "").padEnd(3, "0"));
  if (value > 100_000) return undefined;
  return m[1] ? -value : value;
}

/** RatePpm → chuỗi để điền lại ô nhập: `300` → `0,3`. */
export function ppmToInput(ratePpm: number | null | undefined): string {
  if (ratePpm === null || ratePpm === undefined) return "";
  const sign = ratePpm < 0 ? "-" : "";
  const abs = Math.abs(ratePpm);
  const frac = String(abs % 1000)
    .padStart(3, "0")
    .replace(/0+$/, "");
  return `${sign}${Math.floor(abs / 1000)}${frac ? `,${frac}` : ""}`;
}
