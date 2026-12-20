import { describe, expect, it } from "vitest";
import type { LocalDate } from "@/domain/dates";
import type { RatePpm } from "@/domain/savings/rate";
import {
  emergencyReserve,
  quoteWithdrawal,
  reserveTouch,
  savingsBookValue,
  type SavingsBookInput,
} from "./index";

const d = (s: string) => s as LocalDate;

describe("D53: quỹ khẩn cấp = 20 % Tiết kiệm tự do", () => {
  it("20 %, làm tròn xuống; không âm", () => {
    expect(emergencyReserve(100_000)).toBe(20_000);
    expect(emergencyReserve(12_345)).toBe(2_469);
    expect(emergencyReserve(0)).toBe(0);
    expect(emergencyReserve(-50_000)).toBe(0);
  });

  it("lấy trong phần dùng tự do không lấn quỹ; quá thì lấn, tối đa bằng quỹ", () => {
    expect(reserveTouch(100_000, 80_000)).toEqual({
      reserve: 20_000,
      spendable: 80_000,
      intoReserve: 0,
    });
    expect(reserveTouch(100_000, 85_000).intoReserve).toBe(5_000);
    // Lấy quá cả Tiết kiệm tự do: phần âm thêm là chi lố, chỉ tính phần quỹ bị lấn.
    expect(reserveTouch(100_000, 150_000).intoReserve).toBe(20_000);
    // Tiết kiệm tự do đã ≤ 0: không còn quỹ để lấn.
    expect(reserveTouch(-10_000, 5_000).intoReserve).toBe(0);
    expect(reserveTouch(100_000, 0).intoReserve).toBe(0);
  });
});

describe("D53: rút sổ trước hạn", () => {
  const book: SavingsBookInput = {
    principal: 1_000_000,
    ratePpm: 10_000 as RatePpm, // 1 %/năm
    compounding: "none",
    taxProfile: "exempt",
    openDate: d("2026-01-01"),
  };

  it("không kỳ hạn: nhận đủ lãi hợp đồng, không mất gì", () => {
    const q = quoteWithdrawal(book, { maturityDate: null, earlyRatePpm: null }, d("2026-07-01"));
    expect(q.early).toBe(false);
    expect(q.payout).toBe(savingsBookValue(book, d("2026-07-01")).value);
    expect(q.lostAccrued).toBe(0);
    expect(q.lostVsMaturity).toBeNull();
  });

  it("trước hạn: theo lãi rút trước hạn; mất so với hợp đồng và so với giữ tới hạn", () => {
    const terms = { maturityDate: d("2027-01-01"), earlyRatePpm: 200 as RatePpm }; // 0,02 %
    const q = quoteWithdrawal(book, terms, d("2026-07-01"));
    const contract = savingsBookValue(book, d("2026-07-01")).value;
    const atMaturity = savingsBookValue(book, d("2027-01-01")).value;
    expect(q.early).toBe(true);
    expect(q.termsKnown).toBe(true);
    expect(q.payout).toBeLessThan(contract);
    expect(q.payout).toBeGreaterThan(1_000_000);
    expect(q.lostAccrued).toBe(contract - q.payout);
    expect(q.maturityValue).toBe(atMaturity);
    expect(q.lostVsMaturity).toBe(atMaturity - q.payout);
  });

  it("trước hạn mà chưa nhập lãi rút trước hạn: tính như 0 %, báo chưa đủ thông tin", () => {
    const q = quoteWithdrawal(
      book,
      { maturityDate: d("2027-01-01"), earlyRatePpm: null },
      d("2026-07-01"),
    );
    expect(q.termsKnown).toBe(false);
    expect(q.payout).toBe(1_000_000);
  });

  it("đã tới hạn: nhận đủ lãi", () => {
    const terms = { maturityDate: d("2027-01-01"), earlyRatePpm: 0 as RatePpm };
    const q = quoteWithdrawal(book, terms, d("2027-01-01"));
    expect(q.early).toBe(false);
    expect(q.payout).toBe(savingsBookValue(book, d("2027-01-01")).value);
    expect(q.lostVsMaturity).toBe(0);
  });
});
