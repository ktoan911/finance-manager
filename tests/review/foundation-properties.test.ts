/**
 * Kiểm định độc lập vòng 1b (docs/reviews/w1-foundation.md): kiểm tra THUỘC TÍNH cho kỳ/ngày/tiền.
 * Thay vì sinh ngẫu nhiên (fast-check), duyệt VÉT CẠN mọi ngày trong một khoảng nhiều năm × mọi ngày
 * lương 1–31: miền nhỏ nên vét cạn mạnh hơn lấy mẫu, và không thêm dependency.
 * Phần tiền dùng bộ sinh giả ngẫu nhiên có seed cố định (tái hiện được).
 */
import { describe, expect, it } from "vitest";
import {
  addDays,
  calendarMonthContaining,
  diffDays,
  isLocalDate,
  makeLocalDate,
  parseLocalDate,
  payPeriodContaining,
  periodContaining,
  PERIOD_KINDS,
  quarterContaining,
  shiftPeriod,
  tokyoDateOf,
  weekContaining,
  yearContaining,
  type DateRange,
  type LocalDate,
} from "@/domain/dates";
import {
  allocateByWeights,
  formatYen,
  MAX_ABS_YEN,
  parseYenInput,
  splitEvenly,
  yen,
} from "@/domain/money";

function* days(from: LocalDate, toExclusive: LocalDate): Generator<LocalDate> {
  for (let d = from; d < toExclusive; d = addDays(d, 1)) yield d;
}

/** Duyệt các kỳ liên tiếp phủ [from, to) và kiểm: mỗi ngày thuộc đúng một kỳ, không chồng, không hở. */
function assertTiling(
  name: string,
  containing: (d: LocalDate) => DateRange,
  from: LocalDate,
  to: LocalDate,
  lengthBounds: [number, number],
) {
  let current = containing(from);
  expect(current.start <= from && from < current.endExclusive, `${name} chứa ${from}`).toBe(true);
  for (const d of days(from, to)) {
    if (d >= current.endExclusive) {
      const next = containing(d);
      // Liền nhau: kỳ mới bắt đầu đúng ở mốc kết thúc kỳ trước (không chồng, không hở).
      if (next.start !== current.endExclusive) {
        throw new Error(
          `${name}: hở/chồng tại ${d}: ${JSON.stringify(current)} → ${JSON.stringify(next)}`,
        );
      }
      current = next;
    }
    const r = containing(d);
    if (r.start !== current.start || r.endExclusive !== current.endExclusive) {
      throw new Error(`${name}: ${d} → ${JSON.stringify(r)} khác ${JSON.stringify(current)}`);
    }
    if (!(r.start <= d && d < r.endExclusive))
      throw new Error(`${name}: ${d} ngoài ${JSON.stringify(r)}`);
    const len = diffDays(r.start, r.endExclusive);
    if (len < lengthBounds[0] || len > lengthBounds[1]) {
      throw new Error(`${name}: độ dài ${len} ngoài ${lengthBounds.join("–")} tại ${d}`);
    }
  }
}

// Vét cạn ~12k ngày mỗi payDay: chậm khi máy tải cao, nên nới timeout để CI không chập chờn.
describe(
  "review FND: kỳ lương, vét cạn 1999-01-01 … 2033-01-01 × payDay 1–31",
  { timeout: 30_000 },
  () => {
    for (let payDay = 1; payDay <= 31; payDay++) {
      it(`payDay ${payDay}: phủ kín, liền nhau, mốc đúng ngày lương (dời cuối tháng)`, () => {
        assertTiling(
          `pay${payDay}`,
          (d) => payPeriodContaining(d, payDay),
          "1999-01-01",
          "2033-01-01",
          [28, 31],
        );
        // Mốc bắt đầu luôn là min(payDay, số ngày của tháng).
        let d: LocalDate = "1999-01-01";
        while (d < "2033-01-01") {
          const r = payPeriodContaining(d, payDay);
          const { year, month, day } = parseLocalDate(r.start);
          const dim = new Date(Date.UTC(year, month, 0)).getUTCDate();
          expect(day).toBe(Math.min(payDay, dim));
          d = r.endExclusive;
        }
      });
    }
  },
);

describe(
  "review FND: kỳ lịch (tuần/tháng/quý/năm), vét cạn 1999 … 2033",
  { timeout: 30_000 },
  () => {
    it("tuần bắt đầu thứ Hai, 7 ngày", () => {
      assertTiling("week", weekContaining, "1999-01-01", "2033-01-01", [7, 7]);
      for (const d of days("2024-01-01", "2025-01-01")) {
        const start = weekContaining(d).start;
        expect(new Date(`${start}T00:00:00Z`).getUTCDay()).toBe(1);
      }
    });
    it("tháng, quý, năm phủ kín", () => {
      assertTiling("month", calendarMonthContaining, "1999-01-01", "2033-01-01", [28, 31]);
      assertTiling("quarter", quarterContaining, "1999-01-01", "2033-01-01", [90, 92]);
      assertTiling("year", yearContaining, "1999-01-01", "2033-01-01", [365, 366]);
    });
    it("shiftPeriod(+n) rồi (−n) quay về đúng kỳ ban đầu, với mọi loại kỳ", () => {
      for (const kind of PERIOD_KINDS) {
        for (const payDay of [1, 25, 28, 29, 30, 31]) {
          for (const d of days("2027-12-01", "2028-04-01")) {
            const ctx = { payDay };
            const r = periodContaining(kind, d, ctx);
            for (const n of [1, 2, 13]) {
              const back = shiftPeriod(kind, shiftPeriod(kind, r, n, ctx), -n, ctx);
              expect(back, `${kind} ${payDay} ${d} ${n}`).toEqual(r);
            }
          }
        }
      }
    });
  },
);

describe("review FND: ranh giới ngày Tokyo", () => {
  it("mọi ngày 2023-2029: 14:59:59.999Z còn là ngày D, 15:00:00Z đã là D+1 (giờ Tokyo)", () => {
    for (const d of days("2023-01-01", "2030-01-01")) {
      expect(tokyoDateOf(Date.parse(`${d}T14:59:59.999Z`))).toBe(d);
      expect(tokyoDateOf(Date.parse(`${d}T15:00:00.000Z`))).toBe(addDays(d, 1));
    }
  });
});

/** PRNG xác định (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("review FND: tiền (seed cố định 20261213)", () => {
  const rand = rng(20261213);
  const randomYen = () => {
    const mag = [10, 1_000, 1_000_000, MAX_ABS_YEN][Math.floor(rand() * 4)]!;
    return Math.round((rand() * 2 - 1) * mag);
  };

  it("parseYenInput(formatYen(x)) === x với 20.000 giá trị (gồm âm, 0, ±1e12)", () => {
    const values = [0, 1, -1, MAX_ABS_YEN, -MAX_ABS_YEN, 999, 1000, -1000];
    for (let i = 0; i < 20_000; i++) values.push(randomYen());
    for (const x of values) {
      for (const opts of [{}, { symbol: false }, { sign: "always" as const }]) {
        const s = formatYen(x, opts);
        const p = parseYenInput(s, { allowNegative: true });
        expect(p, `${x} → ${s}`).toEqual({ ok: true, value: x === 0 ? 0 : x });
      }
    }
  });

  it("splitEvenly/allocateByWeights giữ tổng, phần dư ở cuối, mọi phần cùng dấu với tổng", () => {
    for (let i = 0; i < 5_000; i++) {
      const total = yen(randomYen());
      const parts = 1 + Math.floor(rand() * 12);
      const even = splitEvenly(total, parts);
      expect(even.reduce((a, b) => a + b, 0)).toBe(total);
      expect(even).toHaveLength(parts);
      const base = even[0]!;
      for (const v of even.slice(0, -1)) expect(v).toBe(base);
      expect(Math.abs(even.at(-1)! - base)).toBeLessThan(parts);
      const weights = Array.from({ length: parts }, () => 1 + Math.floor(rand() * 100));
      const w = allocateByWeights(total, weights);
      expect(w.reduce((a, b) => a + b, 0)).toBe(total);
      for (const v of w) expect(Math.sign(v) === 0 || Math.sign(v) === Math.sign(total)).toBe(true);
    }
  });

  it("parseYenInput: full-width, ¥/￥/円/JPY, nhóm nghìn, khoảng trắng", () => {
    const ok: [string, number][] = [
      ["３６，０００", 36000],
      ["￥３６．０００", 36000],
      ["36.000円", 36000],
      ["¥ 36 000", 36000],
      ["36000 JPY", 36000],
      ["−¥4.000", -4000],
      ["－４０００", -4000],
      ["1.000.000.000.000", MAX_ABS_YEN],
    ];
    for (const [s, v] of ok)
      expect(parseYenInput(s, { allowNegative: true }), s).toEqual({ ok: true, value: v });
    for (const s of [
      "36.5",
      "1,000.000",
      "1e5",
      "0x10",
      "Infinity",
      "12,34",
      "¥",
      "1.000.000.000.001",
    ]) {
      expect(parseYenInput(s, { allowNegative: true }).ok, s).toBe(false);
    }
  });
});

describe("review FND: isLocalDate từ chối ngày không có thật", () => {
  it("29/02 chỉ ở năm nhuận; tháng 13, ngày 32, định dạng lệch bị loại", () => {
    expect(isLocalDate("2028-02-29")).toBe(true);
    expect(isLocalDate("2100-02-29")).toBe(false);
    expect(isLocalDate("2000-02-29")).toBe(true);
    for (const s of [
      "2026-13-01",
      "2026-04-31",
      "2026-1-01",
      "2026-01-01T00:00",
      " 2026-01-01",
      "２０２６-01-01",
    ]) {
      expect(isLocalDate(s), s).toBe(false);
    }
    expect(makeLocalDate(2026, 12, 25)).toBe("2026-12-25");
  });
});
