/**
 * Kịch bản 10 · Đổi ngày lương rồi mở kỳ cũ; ngày lương 31 qua tháng 2 (spec §4, §7; D4).
 */
import { describe, expect, it } from "vitest";
import { updateSettings } from "@/server/actions/settings";
import { getBudgetPeriod } from "@/server/queries/budget";
import { getOverview } from "@/server/queries/overview";
import { getSettings } from "@/server/queries/settings";
import { expectOk, onboard, onboardOnly, setToday, withFreshDb } from "./support/app";

withFreshDb();

describe("10 · Lịch lương", () => {
  it("đổi ngày lương 25 → 10: kỳ đã tạo giữ mốc; lịch mới áp dụng sau kỳ cuối, có kỳ chuyển tiếp", async () => {
    setToday("2026-12-13");
    await onboard({ payDay: 25 });
    const res = expectOk(
      await updateSettings({ moneyEpoch: 0, payDay: 10 }),
      "updateSettings(payDay)",
    );
    expect(res.settings.payDay).toBe(10);
    expect(res.scheduleEffectiveFrom).toBe("2026-12-25");

    // Kỳ cũ (đã tạo) giữ nguyên mốc.
    const old = await getBudgetPeriod({ anchor: "2026-12-01" });
    expect(old.period).toMatchObject({
      start: "2026-11-25",
      endExclusive: "2026-12-25",
      isTransition: false,
    });
    expect(old.period.status).toBe("open");
    // Kỳ chuyển tiếp: từ hết kỳ cũ đến mốc đầu tiên của lịch mới.
    const transition = await getBudgetPeriod({ anchor: "2027-01-05" });
    expect(transition.period).toMatchObject({
      start: "2026-12-25",
      endExclusive: "2027-01-10",
      isTransition: true,
    });
    // Sau đó theo lịch mới.
    const next = await getBudgetPeriod({ anchor: "2027-01-15" });
    expect(next.period).toMatchObject({ start: "2027-01-10", endExclusive: "2027-02-10" });

    // Hôm nay vẫn thuộc kỳ cũ → ngày lương kế vẫn là 25/12.
    expect((await getOverview()).nextPayday).toBe("2026-12-25");
    const settings = await getSettings();
    expect(settings.schedule.history.map((h) => h.payDay)).toEqual(
      expect.arrayContaining([25, 10]),
    );

    // Mở lại kỳ cũ sau khi đã sang lịch mới: mốc vẫn như cũ.
    setToday("2027-01-20");
    const reopened = await getBudgetPeriod({ anchor: "2026-12-01" });
    expect(reopened.period).toMatchObject({ start: "2026-11-25", endExclusive: "2026-12-25" });
    expect((await getOverview()).nextPayday).toBe("2027-02-10");
  });

  it("ngày lương 31, năm nhuận: kỳ [31/01/2028, 29/02/2028) rồi [29/02/2028, 31/03/2028)", async () => {
    setToday("2028-02-15");
    await onboardOnly({
      payDay: 31,
      accounts: [
        {
          name: "Ngân hàng chính",
          type: "bank",
          openingBalance: 100_000,
          openingDate: "2028-01-01",
        },
      ],
      categories: [
        { name: "Ăn ngoài", kind: "expense", spendingGroup: "flexible", defaultLimit: 30_000 },
        { name: "Thu nhập", kind: "income" },
      ],
    });
    const ov = await getOverview();
    expect(ov.period).toMatchObject({ start: "2028-01-31", endExclusive: "2028-02-29" });
    expect(ov.nextPayday).toBe("2028-02-29");
    const after = await getBudgetPeriod({ anchor: "2028-02-29" });
    expect(after.period).toMatchObject({ start: "2028-02-29", endExclusive: "2028-03-31" });
  });

  it("ngày lương 31, năm thường: ngày lương tháng 2/2027 là 28/02", async () => {
    setToday("2027-02-15");
    await onboardOnly({
      payDay: 31,
      accounts: [
        {
          name: "Ngân hàng chính",
          type: "bank",
          openingBalance: 100_000,
          openingDate: "2027-01-01",
        },
      ],
      categories: [
        { name: "Ăn ngoài", kind: "expense", spendingGroup: "flexible", defaultLimit: 30_000 },
        { name: "Thu nhập", kind: "income" },
      ],
    });
    const ov = await getOverview();
    expect(ov.period).toMatchObject({ start: "2027-01-31", endExclusive: "2027-02-28" });
    // D28 (lương về sớm, mặc định bật): 28/02/2027 là Chủ nhật nên tiền về thứ Sáu 26/02,
    // đếm ngược tới ngày tiền về là 11 ngày; ranh giới kỳ (D4) vẫn là 28/02 như dòng trên.
    expect(ov.daysUntilPayday).toBe(11);
  });
});
