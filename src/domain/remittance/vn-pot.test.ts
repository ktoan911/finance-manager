import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import { potLedger } from "./vn-pot";

const d = (s: string) => s as LocalDate;
const base = { ratePct: 7.3, termMonths: 6, openingVnd: 0, openingDate: null, usageDate: null };

describe("D57: tiền ở quê cộng dồn + lãi theo tháng", () => {
  it("lãi theo ngày, nhập cuối tháng; tháng sau cộng tiếp; tháng này tạm tính", () => {
    // 7,3 %/năm ⇒ 0,02 %/ngày ⇒ 36.500.000 × 0,0002 = 7.300 ₫/ngày.
    const l = potLedger(
      [
        { date: d("2026-11-15"), vnd: 36_500_000, jpy: 0, estimated: false },
        { date: d("2026-12-16"), vnd: 10_000_000, jpy: 0, estimated: true },
      ],
      base,
      d("2026-12-20"),
    );
    // Tháng 11: lãi từ 16/11 đến 30/11 = 15 ngày × 7.300.
    expect(l.months[0]).toMatchObject({
      month: "2026-11",
      deposited: 36_500_000,
      interest: 109_500,
    });
    expect(l.months[0]!.closing).toBe(36_609_500);
    // Tháng 12 (tới hôm qua 19/12): số dư đầu tháng có lãi 19 ngày, tiền gửi 16/12 có lãi 17–19 (3 ngày).
    const dec = l.months[1]!;
    expect(dec.partial).toBe(true);
    expect(dec.deposited).toBe(10_000_000);
    expect(dec.interest).toBe(Math.round(36_609_500 * 0.0002 * 19 + 10_000_000 * 0.0002 * 3));
    expect(l.balance).toBe(36_609_500 + 10_000_000 + dec.interest);
    expect(l.principal).toBe(46_500_000);
    expect(l.interestTotal).toBe(109_500 + dec.interest);
    expect(l.estimatedCount).toBe(1);
  });

  it("mỗi lần gửi là một sổ kỳ hạn: nhắc đáo hạn, tái tục; gần ngày cần tiền thì cho đáo hạn", () => {
    const l = potLedger(
      [{ date: d("2026-06-20"), vnd: 20_000_000, jpy: 0, estimated: false }],
      { ...base, usageDate: d("2027-03-01") },
      d("2026-12-13"),
    );
    expect(l.tranches[0]).toMatchObject({ nextMaturity: "2026-12-20", daysLeft: 7 });
    expect(l.tranches[0]!.advice.kind).toBe("mature");
    const renew = potLedger(
      [{ date: d("2026-06-20"), vnd: 20_000_000, jpy: 0, estimated: false }],
      base,
      d("2026-12-13"),
    );
    expect(renew.tranches[0]!.advice.kind).toBe("renew");
    expect(renew.tranches[0]!.valueAtMaturity).toBe(Math.round(20_000_000 * (1 + 0.073 / 2)));
  });

  it("số dư ban đầu tính lãi từ ngày đặt; chưa gửi gì thì 0", () => {
    expect(potLedger([], base, d("2026-12-13")).balance).toBe(0);
    const l = potLedger(
      [],
      { ...base, openingVnd: 100_000_000, openingDate: d("2026-12-01") },
      d("2026-12-11"),
    );
    expect(l.balance).toBe(100_000_000 + Math.round(100_000_000 * 0.0002 * 9));
  });
});
