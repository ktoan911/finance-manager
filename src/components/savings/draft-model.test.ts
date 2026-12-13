import { describe, expect, it } from "vitest";
import { savingsCalcInputSchema } from "@/contracts/savings";
import { parsePercentToPpm, ppmToInput } from "@/contracts/savings/labels";
import {
  applyRateTable,
  defaultDraft,
  draftEndDate,
  draftFromInput,
  parseDraft,
} from "./draft-model";

const today = "2026-12-13" as const;

describe("parsePercentToPpm / ppmToInput", () => {
  it("dấu phẩy hoặc chấm, tối đa 3 số lẻ, full-width", () => {
    expect(parsePercentToPpm("0,3")).toBe(300);
    expect(parsePercentToPpm("0.300%")).toBe(300);
    expect(parsePercentToPpm("０，２５")).toBe(250);
    expect(parsePercentToPpm("")).toBeNull();
    expect(parsePercentToPpm("0,1234")).toBeUndefined();
    expect(parsePercentToPpm("-1")).toBeUndefined();
    expect(parsePercentToPpm("-2", { allowNegative: true })).toBe(-2000);
    expect(parsePercentToPpm("101")).toBeUndefined();
    expect(ppmToInput(300)).toBe("0,3");
    expect(ppmToInput(20_315)).toBe("20,315");
    expect(ppmToInput(2000)).toBe("2");
  });
});

describe("parseDraft", () => {
  it("mặc định: ¥100.000 + 12 × ¥25.000, hợp lệ với schema server", () => {
    const { input, errors } = parseDraft(defaultDraft(today));
    expect(errors).toEqual({});
    expect(input).toMatchObject({
      initialDeposit: 100_000,
      monthlyDeposit: 25_000,
      horizonMonths: 12,
    });
    expect(savingsCalcInputSchema.safeParse(input).success).toBe(true);
    expect(draftEndDate(defaultDraft(today))).toBe("2027-12-13");
  });

  it("báo lỗi tại trường theo copy-vi", () => {
    const { input, errors } = parseDraft({
      ...defaultDraft(today),
      initialDeposit: "-1",
      rate: "0,1234",
      termMonths: "0",
      needAmount: "1000",
      taxKind: "custom",
      customTax: "",
    });
    expect(input).toBeNull();
    expect(errors).toMatchObject({
      initialDeposit: "Nhập số nguyên yên từ ¥0 trở lên.",
      "product.ratePpm": "Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy.",
      "product.termMonths": "Nhập kỳ hạn lớn hơn 0.",
      "need.date": "Nhập cả ngày và số tiền cần rút.",
      "tax.customRatePpm": "Nhập thuế suất từ 0% đến 100%, tối đa ba chữ số sau dấu phẩy.",
    });
  });

  it("ngày cần tiền phải trong tầm nhìn; tổng vượt D3", () => {
    expect(
      parseDraft({ ...defaultDraft(today), needAmount: "1", needDate: "2029-01-01" }).errors[
        "need.date"
      ],
    ).toBe("Ngày cần tiền phải nằm trong tầm nhìn.");
    expect(
      parseDraft({ ...defaultDraft(today), initialDeposit: "1000000000000", monthlyDeposit: "1" })
        .errors.monthlyDeposit,
    ).toBe("Tổng vượt giới hạn tính. Thử giảm số tiền hoặc rút ngắn thời gian.");
  });

  it("bảng lãi điền kỳ chính + kỳ khác; sao chép từ input giữ nguyên", () => {
    const d = applyRateTable(
      defaultDraft(today),
      {
        id: "t1",
        institution: "A",
        productName: "B",
        label: "A · B",
        recordedOn: today,
        source: null,
        ordinaryRatePpm: 100,
        ordinaryRateLabel: "",
        earlyWithdrawalRatePpm: null,
        earlyWithdrawalLabel: "",
        interestBaseUnit: 1,
        updatedAt: 0,
        rows: [
          {
            id: "r1",
            termMonths: 3,
            termLabel: "",
            ratePpm: 300,
            rateLabel: "",
            compounding: "none",
            compoundingLabel: "",
            interimPayoutMonths: 1,
            onMaturity: "rollover_principal",
            onMaturityLabel: "",
          },
          {
            id: "r2",
            termMonths: 12,
            termLabel: "",
            ratePpm: 400,
            rateLabel: "",
            compounding: "none",
            compoundingLabel: "",
            interimPayoutMonths: null,
            onMaturity: "to_ordinary",
            onMaturityLabel: "",
          },
        ],
      },
      12,
    );
    expect(d).toMatchObject({
      rateTableId: "t1",
      termMonths: "12",
      rate: "0,4",
      ordinaryRate: "0,1",
      termRates: [
        {
          termMonths: 3,
          ratePpm: 300,
          compounding: "none",
          interimPayoutMonths: 1,
          onMaturity: "rollover_principal",
        },
      ],
    });
    const input = parseDraft(d).input!;
    expect(parseDraft(draftFromInput(input, defaultDraft(today))).input).toEqual(input);
  });
});
