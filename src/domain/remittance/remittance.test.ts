import { describe, expect, it } from "vitest";
import { asLocalDate as d } from "@/domain/dates";
import {
  fxStats,
  lastMonths,
  looksLikeRemittance,
  mergeFxPoint,
  parseErApiRate,
  parseFawazRate,
  yenToVnd,
  type FxPoint,
} from "./index";

const pt = (date: string, rate: number): FxPoint => ({ date: d(date), rate, source: "t" });

describe("D38: tỷ giá và gửi tiền về nhà", () => {
  it("đọc hai nguồn tỷ giá, từ chối dữ liệu lạ", () => {
    expect(parseFawazRate({ date: "2026-12-12", jpy: { vnd: 161.79001992, usd: 0.0064 } })).toEqual(
      {
        date: "2026-12-12",
        rate: 161.79001992,
      },
    );
    expect(parseFawazRate({ date: "x", jpy: { vnd: 161 } })).toBeNull();
    expect(parseFawazRate({ date: "2026-12-12", jpy: { vnd: 0 } })).toBeNull();
    expect(
      parseErApiRate({
        result: "success",
        time_last_update_unix: 1_797_292_800,
        rates: { VND: 162.4 },
      }),
    ).toEqual({ date: "2026-12-15", rate: 162.4 });
    expect(parseErApiRate({ result: "error" })).toBeNull();
  });

  it("gộp lịch sử theo ngày, thống kê 30 ngày", () => {
    let h: FxPoint[] = [];
    h = mergeFxPoint(h, pt("2026-12-14", 160));
    h = mergeFxPoint(h, pt("2026-11-01", 150));
    h = mergeFxPoint(h, pt("2026-12-15", 163));
    h = mergeFxPoint(h, pt("2026-12-14", 161));
    expect(h.map((p) => p.date)).toEqual(["2026-11-01", "2026-12-14", "2026-12-15"]);
    expect(fxStats(h)).toEqual({
      latest: pt("2026-12-15", 163),
      previous: pt("2026-12-14", 161),
      changePct: 1.24,
      avg30: 162,
      high30: 163,
      low30: 161,
      vsAvg30Pct: 0.62,
      points30: 2,
    });
    expect(fxStats([])).toBeNull();
  });

  it("quy đổi, 12 tháng, nhận danh mục", () => {
    expect(yenToVnd(50_000, 161.79)).toBe(8_090_000);
    const months = lastMonths(
      new Map([
        ["2026-12", 50_000],
        ["2026-01", 30_000],
      ]),
      d("2026-12-15"),
    );
    expect(months).toHaveLength(12);
    expect(months[0]).toEqual({ month: "2026-01", label: "1/26", amount: 30_000 });
    expect(months[11]).toEqual({ month: "2026-12", label: "12/26", amount: 50_000 });
    expect(looksLikeRemittance("Gửi tiền về nhà")).toBe(true);
    expect(looksLikeRemittance("仕送り")).toBe(true);
    expect(looksLikeRemittance("Ăn ngoài")).toBe(false);
  });
});
