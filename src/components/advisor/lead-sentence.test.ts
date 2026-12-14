import { describe, expect, it } from "vitest";
import { leadSentence } from "./monthly-review-card";

describe("leadSentence", () => {
  it("bỏ tiền tố kỳ đã có ở tiêu đề thẻ, viết hoa chữ đầu", () => {
    expect(leadSentence("Kỳ 25/10–24/11: để dành được ¥97.444", "25/10–24/11")).toBe(
      "Để dành được ¥97.444",
    );
  });
  it("giữ nguyên câu không có tiền tố", () => {
    expect(leadSentence("Ăn ngoài là chỗ hở lớn nhất", "25/10–24/11")).toBe(
      "Ăn ngoài là chỗ hở lớn nhất",
    );
  });
  it("câu chỉ có tiền tố thì giữ nguyên", () => {
    expect(leadSentence("Kỳ 25/10–24/11", "25/10–24/11")).toBe("Kỳ 25/10–24/11");
  });
});

describe("sharedReason", () => {
  it("lý do lặp ≥ 2 dòng thì gộp; lý do riêng thì không", async () => {
    const { sharedReason } = await import("./allocation-planner");
    expect(sharedReason([{ reason: "A" }, { reason: "A" }, { reason: "B" }])).toBe("A");
    expect(sharedReason([{ reason: "A" }, { reason: null }])).toBeNull();
    expect(sharedReason([])).toBeNull();
  });
});
