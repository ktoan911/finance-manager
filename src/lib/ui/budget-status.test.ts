import { describe, expect, it } from "vitest";
import { budgetStatusText } from "./budget-status";

describe("budgetStatusText", () => {
  it("ca mẫu trước khi bù: Vượt ¥6.000", () => {
    expect(
      budgetStatusText({ adjustedLimit: 30000, spent: 36000, remaining: -6000 } as never),
    ).toEqual({ text: "Vượt ¥6.000", tone: "over" });
  });
  it("sau khi chuyển + ứng: Còn ¥0", () => {
    expect(
      budgetStatusText({ adjustedLimit: 36000, spent: 36000, remaining: 0 } as never).text,
    ).toBe("Còn ¥0");
  });
  it("hoàn tiền ròng và chưa có hạn mức", () => {
    expect(
      budgetStatusText({ adjustedLimit: 1000, spent: -500, remaining: 1500 } as never).text,
    ).toContain("Hoàn tiền ròng");
    expect(budgetStatusText({ adjustedLimit: 0, spent: 0, remaining: 0 } as never).text).toBe(
      "Chưa có hạn mức",
    );
  });
});
