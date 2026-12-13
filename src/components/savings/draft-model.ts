/**
 * Mô hình đầu vào nháp của máy tính tiết kiệm (thuần, không React): giá trị dạng chuỗi như người
 * dùng gõ, đổi sang `SavingsCalcInput` cho server action, kèm lỗi theo trường (copy-vi-savings.md).
 * Không tính lãi ở đây; phép tính chạy ở server qua `@/domain/savings`.
 */
import type {
  CompoundingValue,
  MaturityValue,
  SavingsCalcInput,
  SavingsRateTableVM,
  StrategyValue,
  TaxKind,
  ValuationValue,
} from "@/contracts/savings";
import { parsePercentToPpm, ppmToInput } from "@/contracts/savings/labels";
import { addMonths, isBusinessDate, type LocalDate } from "@/domain/dates";
import { formatMoney, MAX_ABS_YEN, parseMoneyInput, type Currency } from "@/domain/money";

export interface SavingsDraft {
  startDate: string;
  horizonMonths: string;
  initialDeposit: string;
  monthlyDeposit: string;
  rateTableId: string | null;
  termMonths: string;
  rate: string;
  ordinaryRate: string;
  earlyRate: string;
  compounding: CompoundingValue;
  interimPayoutMonths: string;
  onMaturity: MaturityValue;
  interestBaseUnit: string;
  termRates: { termMonths: number; ratePpm: number }[];
  autoFitTerm: boolean;
  singleBookMode: "common_end" | "per_contribution";
  taxKind: TaxKind;
  customTax: string;
  valuation: ValuationValue;
  needAmount: string;
  needDate: string;
  earlyWithdrawalDate: string;
  inflation: string;
  lowRate: string;
  highRate: string;
  target: string;
  goalId: string | null;
  selected: StrategyValue | null;
}

export function defaultDraft(
  today: LocalDate,
  taxKind: TaxKind = "japan",
  currency: Currency = "JPY",
): SavingsDraft {
  const vnd = currency === "VND";
  return {
    startDate: today,
    horizonMonths: "12",
    // Ví dụ hợp với đơn vị (D18).
    initialDeposit: vnd ? "10.000.000" : "100.000",
    monthlyDeposit: vnd ? "2.000.000" : "25.000",
    rateTableId: null,
    termMonths: "3",
    rate: "0,3",
    ordinaryRate: "0,1",
    earlyRate: "",
    compounding: "none",
    interimPayoutMonths: "",
    onMaturity: "rollover_principal_and_interest",
    interestBaseUnit: "1",
    termRates: [],
    autoFitTerm: false,
    singleBookMode: "common_end",
    taxKind,
    customTax: "",
    valuation: "at_end",
    needAmount: "",
    needDate: "",
    earlyWithdrawalDate: "",
    inflation: "",
    lowRate: "",
    highRate: "",
    target: "",
    goalId: null,
    selected: null,
  };
}

/** Điền sản phẩm từ một dòng bảng lãi (kỳ hạn chọn), kèm các kỳ khác cho "tự tìm kỳ phù hợp". */
export function applyRateTable(
  draft: SavingsDraft,
  table: SavingsRateTableVM,
  termMonths?: number,
): SavingsDraft {
  const row = table.rows.find((r) => r.termMonths === termMonths) ?? table.rows[0];
  if (!row) return draft;
  return {
    ...draft,
    rateTableId: table.id,
    termMonths: String(row.termMonths),
    rate: ppmToInput(row.ratePpm),
    compounding: row.compounding,
    interimPayoutMonths: row.interimPayoutMonths ? String(row.interimPayoutMonths) : "",
    onMaturity: row.onMaturity,
    ordinaryRate: ppmToInput(table.ordinaryRatePpm),
    earlyRate: ppmToInput(table.earlyWithdrawalRatePpm),
    interestBaseUnit: String(table.interestBaseUnit),
    termRates: table.rows
      .filter((r) => r.termMonths !== row.termMonths)
      .map((r) => ({ termMonths: r.termMonths, ratePpm: r.ratePpm })),
  };
}

export type DraftErrors = Record<string, string>;

const RATE_ERROR = "Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy.";
const TAX_ERROR = "Nhập thuế suất từ 0% đến 100%, tối đa ba chữ số sau dấu phẩy.";

function money(
  raw: string,
  errors: DraftErrors,
  key: string,
  opts: { required: boolean; positive?: boolean; currency: Currency },
) {
  const c = opts.currency;
  const MONEY_ERROR = `Nhập số nguyên ${c === "VND" ? "đồng" : "yên"} từ ${formatMoney(0, c)} trở lên.`;
  const MONEY_MAX = `Số tiền tối đa có thể nhập là ${formatMoney(MAX_ABS_YEN, c)}.`;
  const r = parseMoneyInput(raw, c);
  if (!r.ok) {
    if (r.error === "empty") {
      if (opts.required) {
        errors[key] = opts.positive ? `Nhập mục tiêu lớn hơn ${formatMoney(0, c)}.` : MONEY_ERROR;
      }
      return null;
    }
    errors[key] = r.error === "out_of_range" ? MONEY_MAX : MONEY_ERROR;
    return null;
  }
  if (opts.positive && r.value <= 0) {
    errors[key] =
      key === "target"
        ? `Nhập mục tiêu lớn hơn ${formatMoney(0, c)}.`
        : `Nhập số tiền lớn hơn ${formatMoney(0, c)}.`;
    return null;
  }
  return r.value as number;
}

function rate(
  raw: string,
  errors: DraftErrors,
  key: string,
  required: boolean,
  message = RATE_ERROR,
) {
  const v = parsePercentToPpm(raw);
  if (v === undefined) {
    errors[key] = message;
    return null;
  }
  if (v === null && required) {
    errors[key] = message;
    return null;
  }
  return v;
}

function intIn(
  raw: string,
  min: number,
  max: number,
  errors: DraftErrors,
  key: string,
  message: string,
) {
  const t = raw.trim();
  if (!/^\d+$/.test(t) || Number(t) < min || Number(t) > max) {
    errors[key] = message;
    return null;
  }
  return Number(t);
}

/** Ngày kết thúc (ngày xem) theo số tháng, hoặc `null` nếu đầu vào chưa hợp lệ. */
export function draftEndDate(draft: SavingsDraft): LocalDate | null {
  const h = Number(draft.horizonMonths);
  if (!isBusinessDate(draft.startDate) || !Number.isInteger(h) || h < 1 || h > 600) return null;
  return addMonths(draft.startDate, h);
}

export interface DraftParse {
  input: SavingsCalcInput | null;
  errors: DraftErrors;
}

/**
 * Kiểm đầu vào như copy-vi-savings.md ("Lỗi và trạng thái dùng chung"), rồi dựng input cho action.
 * Server kiểm lại bằng Zod + domain; lỗi server gắn về cùng khóa trường.
 */
export function parseDraft(draft: SavingsDraft, currency: Currency = "JPY"): DraftParse {
  const errors: DraftErrors = {};
  if (!isBusinessDate(draft.startDate)) {
    errors.startDate = draft.startDate
      ? "Chọn ngày từ 01/01/2000 đến 31/12/2100."
      : "Nhập ngày theo dd/mm/yyyy.";
  }
  const horizon = intIn(
    draft.horizonMonths,
    1,
    600,
    errors,
    "horizonMonths",
    "Nhập số tháng từ 1 đến 600.",
  );
  const initial =
    money(draft.initialDeposit, errors, "initialDeposit", { required: false, currency }) ?? 0;
  const monthly =
    money(draft.monthlyDeposit, errors, "monthlyDeposit", { required: false, currency }) ?? 0;
  if (!errors.initialDeposit && !errors.monthlyDeposit && horizon !== null) {
    if (initial + monthly * horizon > MAX_ABS_YEN) {
      errors.monthlyDeposit = "Tổng vượt giới hạn tính. Thử giảm số tiền hoặc rút ngắn thời gian.";
    }
  }
  const term = intIn(
    draft.termMonths,
    1,
    120,
    errors,
    "product.termMonths",
    "Nhập kỳ hạn lớn hơn 0.",
  );
  const ratePpm = rate(draft.rate, errors, "product.ratePpm", true);
  const ordinary = rate(draft.ordinaryRate, errors, "product.ordinaryRatePpm", false);
  const early = rate(draft.earlyRate, errors, "product.earlyWithdrawalRatePpm", false);
  let interim: number | null = null;
  if (draft.interimPayoutMonths.trim() !== "") {
    interim = intIn(
      draft.interimPayoutMonths,
      1,
      120,
      errors,
      "product.interimPayoutMonths",
      "Nhập kỳ hạn lớn hơn 0.",
    );
    if (interim !== null && draft.compounding !== "none") {
      errors["product.interimPayoutMonths"] = "Trả lãi giữa kỳ chỉ dùng với lãi đơn.";
    }
  }
  const unit = intIn(
    draft.interestBaseUnit || "1",
    1,
    1_000_000,
    errors,
    "product.interestBaseUnit",
    `Đơn vị gốc tính lãi từ ${formatMoney(1, currency)}.`,
  );
  let customTax: number | null = null;
  if (draft.taxKind === "custom")
    customTax = rate(draft.customTax, errors, "tax.customRatePpm", true, TAX_ERROR);

  const end = draftEndDate(draft);
  let need: { amount: number; date: string } | null = null;
  const hasNeedAmount = draft.needAmount.trim() !== "";
  const hasNeedDate = draft.needDate.trim() !== "";
  if (hasNeedAmount || hasNeedDate) {
    if (!hasNeedAmount || !hasNeedDate) {
      errors[hasNeedAmount ? "need.date" : "need.amount"] = "Nhập cả ngày và số tiền cần rút.";
    } else {
      const amount = money(draft.needAmount, errors, "need.amount", {
        required: true,
        positive: true,
        currency,
      });
      if (!isBusinessDate(draft.needDate)) errors["need.date"] = "Nhập ngày theo dd/mm/yyyy.";
      else if (end && (draft.needDate < draft.startDate || draft.needDate > end)) {
        errors["need.date"] = "Ngày cần tiền phải nằm trong tầm nhìn.";
      }
      if (amount !== null && !errors["need.date"]) need = { amount, date: draft.needDate };
    }
  }
  let earlyDate: string | null = null;
  if (draft.earlyWithdrawalDate.trim() !== "") {
    if (!isBusinessDate(draft.earlyWithdrawalDate))
      errors.earlyWithdrawalDate = "Nhập ngày theo dd/mm/yyyy.";
    else if (
      end &&
      (draft.earlyWithdrawalDate < draft.startDate || draft.earlyWithdrawalDate > end)
    ) {
      errors.earlyWithdrawalDate = "Ngày cần tiền phải nằm trong tầm nhìn.";
    } else earlyDate = draft.earlyWithdrawalDate;
  }
  let inflation: number | null = null;
  if (draft.inflation.trim() !== "") {
    const v = parsePercentToPpm(draft.inflation, { allowNegative: true });
    if (v === undefined || v === null || v <= -100_000) {
      errors.inflationPpm = "Lạm phát giả định phải lớn hơn −100% và tối đa 100%.";
    } else inflation = v;
  }
  let scenarios: { lowPpm: number; highPpm: number } | null = null;
  if (draft.lowRate.trim() !== "" || draft.highRate.trim() !== "") {
    const low = rate(draft.lowRate, errors, "rateScenarios.lowPpm", true);
    const high = rate(draft.highRate, errors, "rateScenarios.highPpm", true);
    if (low !== null && high !== null) scenarios = { lowPpm: low, highPpm: high };
  }
  const target =
    draft.target.trim() === ""
      ? null
      : money(draft.target, errors, "target", { required: true, positive: true, currency });

  if (Object.keys(errors).length > 0) return { input: null, errors };
  return {
    errors,
    input: {
      startDate: draft.startDate,
      horizonMonths: horizon!,
      initialDeposit: initial,
      monthlyDeposit: monthly,
      product: {
        termMonths: term!,
        ratePpm: ratePpm!,
        compounding: draft.compounding,
        interimPayoutMonths: interim,
        onMaturity: draft.onMaturity,
        ordinaryRatePpm: ordinary,
        earlyWithdrawalRatePpm: early,
        interestBaseUnit: unit ?? 1,
        termRates: draft.termRates,
      },
      tax: { kind: draft.taxKind, customRatePpm: customTax },
      autoFitTerm: draft.autoFitTerm,
      singleBookMode: draft.singleBookMode,
      valuation: draft.valuation,
      need,
      earlyWithdrawalDate: earlyDate,
      rateScenarios: scenarios,
      inflationPpm: inflation,
      target,
      rateTableId: draft.rateTableId,
      selected: draft.selected,
    },
  };
}

/** Đổi input đã lưu (kịch bản) về nháp để "Sao chép để thử". */
export function draftFromInput(input: SavingsCalcInput, base: SavingsDraft): SavingsDraft {
  const p = input.product;
  const num = (v: unknown) => (v === null || v === undefined ? "" : String(v));
  const yenText = (v: unknown) =>
    v === null || v === undefined ? "" : Number(v).toLocaleString("de-DE").replace(/,/g, ".");
  return {
    ...base,
    startDate: String(input.startDate),
    horizonMonths: num(input.horizonMonths),
    initialDeposit: yenText(input.initialDeposit),
    monthlyDeposit: yenText(input.monthlyDeposit),
    rateTableId: (input.rateTableId as string | null | undefined) ?? null,
    termMonths: num(p.termMonths),
    rate: ppmToInput(Number(p.ratePpm)),
    ordinaryRate: p.ordinaryRatePpm === null ? "" : ppmToInput(Number(p.ordinaryRatePpm)),
    earlyRate: p.earlyWithdrawalRatePpm == null ? "" : ppmToInput(Number(p.earlyWithdrawalRatePpm)),
    compounding: (p.compounding as CompoundingValue | undefined) ?? "none",
    interimPayoutMonths: num(p.interimPayoutMonths),
    onMaturity: (p.onMaturity as MaturityValue | undefined) ?? "rollover_principal_and_interest",
    interestBaseUnit: num(p.interestBaseUnit ?? 1),
    termRates: (p.termRates ?? []).map((t) => ({
      termMonths: Number(t.termMonths),
      ratePpm: Number(t.ratePpm),
    })),
    autoFitTerm: Boolean(input.autoFitTerm),
    singleBookMode: input.singleBookMode ?? "common_end",
    taxKind: input.tax.kind,
    customTax: input.tax.customRatePpm == null ? "" : ppmToInput(Number(input.tax.customRatePpm)),
    valuation: input.valuation ?? "at_end",
    needAmount: input.need ? yenText(input.need.amount) : "",
    needDate: input.need ? String(input.need.date) : "",
    earlyWithdrawalDate: num(input.earlyWithdrawalDate),
    inflation: input.inflationPpm == null ? "" : ppmToInput(Number(input.inflationPpm)),
    lowRate: input.rateScenarios ? ppmToInput(Number(input.rateScenarios.lowPpm)) : "",
    highRate: input.rateScenarios ? ppmToInput(Number(input.rateScenarios.highPpm)) : "",
    target: input.target == null ? "" : yenText(input.target),
    selected: (input.selected as StrategyValue | null | undefined) ?? null,
  };
}

/** Khóa so sánh để biết kết quả có cần tính lại không. */
export function inputKey(input: SavingsCalcInput | null): string {
  return input ? JSON.stringify(input) : "";
}
