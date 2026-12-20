import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { DEFAULT_REMIT_PLAN } from "./advisor";
import { summarizeSend } from "./send";

const fmt = (n: number) => `¥${n}`;
const plan = { ...DEFAULT_REMIT_PLAN, feeFixedJpy: 1_000, feePct: 0, maxFeePct: 2 };
const free = { available: 100_000, reserve: 20_000, spendable: 80_000 };
const base = { books: [], goals: [], budgetLeft: 0, free, plan, advice: null, fmt };

describe("D53: tóm tắt một lần gửi về nhà", () => {
  it("trong phần dùng tự do: không lấn quỹ, nên gửi", () => {
    const s = summarizeSend({ ...base, fromFree: 50_000 });
    expect(s.totalJpy).toBe(50_000);
    expect(s.feeJpy).toBe(1_000);
    expect(s.intoReserve).toBe(0);
    expect(s.verdict).toBe("nen_gui");
  });

  it("ngân sách gửi về nhà của kỳ dùng trước, phần còn lại mới lấy từ Tiết kiệm tự do", () => {
    const s = summarizeSend({ ...base, fromFree: 90_000, budgetLeft: 30_000 });
    expect(s.fromBudget).toBe(30_000);
    expect(s.intoReserve).toBe(0); // 60.000 ≤ 80.000 dùng tự do
  });

  it("lấn quỹ khẩn cấp → chưa nên gửi, nêu lý do", () => {
    const s = summarizeSend({ ...base, fromFree: 90_000 });
    expect(s.intoReserve).toBe(10_000);
    expect(s.verdict).toBe("khong_nen");
    expect(s.reasons.some((r) => r.tone === "bad" && r.text.includes("quỹ khẩn cấp"))).toBe(true);
  });

  it("rút sổ trước hạn: cộng tiền nhận, tính lãi mất; sổ và quỹ không lấy từ Tiết kiệm tự do", () => {
    const s = summarizeSend({
      ...base,
      fromFree: 0,
      books: [
        {
          id: "b1",
          name: "Sổ 1 năm",
          payout: 500_000,
          lostAccrued: 2_000,
          lostVsMaturity: 6_000,
          early: true,
          termsKnown: true,
          maturityDate: "2027-06-01" as LocalDate,
        },
      ],
      goals: [
        {
          id: "g1",
          name: "Về quê",
          amount: 20_000,
          held: 50_000,
          targetAmount: 100_000,
          targetDate: null,
        },
      ],
    });
    expect(s.totalJpy).toBe(520_000);
    expect(s.fromBooks).toBe(500_000);
    expect(s.fromGoals).toBe(20_000);
    expect(s.interestLost).toBe(6_000);
    expect(s.intoReserve).toBe(0);
    expect(s.goalsDelayed).toEqual(["Về quê"]);
    expect(s.verdict).toBe("khong_nen"); // mất 6.000 ≥ 1 % của 520.000
  });

  it("không chọn gì: chưa nên gửi", () => {
    expect(summarizeSend({ ...base, fromFree: 0 }).verdict).toBe("khong_nen");
  });
});
