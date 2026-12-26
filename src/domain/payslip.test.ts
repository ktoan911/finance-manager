import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAYSLIP_BASELINE,
  EMPTY_PAYSLIP,
  comparePayslip,
  parsePayslipJson,
  roundEmployeeShare,
} from "./payslip";

const slip = {
  ...EMPTY_PAYSLIP,
  gross: 455_000,
  commute: 38_000,
  health: 23_688,
  pension: 43_005,
  employment: 2_275,
  incomeTax: 7_200,
  residentTax: 0,
  net: 378_832,
};

describe("D59: phiếu lương so với mức chuẩn (tham khảo)", () => {
  it("làm tròn phần người lao động: ≤ 0,5 yên bỏ, > 0,5 lên", () => {
    expect(roundEmployeeShare(100.5)).toBe(100);
    expect(roundEmployeeShare(100.51)).toBe(101);
    expect(roundEmployeeShare(43_005)).toBe(43_005);
  });

  it("phiếu đúng ⇒ mọi dòng khớp, tổng lương − khấu trừ = thực nhận", () => {
    const c = comparePayslip(slip, DEFAULT_PAYSLIP_BASELINE);
    expect(c.checks.map((x) => [x.key, x.expected, x.status])).toEqual([
      ["pension", 43_005, "ok"],
      ["health", 23_688, "ok"],
      ["employment", 2_275, "ok"],
      ["incomeTax", 7_200, "ok"],
      ["residentTax", 0, "ok"],
    ]);
    expect(c.arithmetic).toMatchObject({ computedNet: 378_832, ok: true });
  });

  it("trừ thừa nenkin, có thuế thị dân bất ngờ, thực nhận lệch ⇒ báo; so với tháng trước", () => {
    const wrong = { ...slip, pension: 45_750, residentTax: 20_000, net: 350_000 };
    const c = comparePayslip(wrong, DEFAULT_PAYSLIP_BASELINE, slip);
    expect(c.checks.find((x) => x.key === "pension")).toMatchObject({
      status: "high",
      diff: 2_745,
    });
    expect(c.checks.find((x) => x.key === "residentTax")?.status).toBe("high");
    expect(c.arithmetic?.ok).toBe(false);
    expect(c.changes.map((x) => x.key)).toEqual(["pension", "residentTax", "net"]);
  });

  it("đọc JSON của model khoan dung; không có số nào ⇒ null", () => {
    const r = parsePayslipJson(
      '```json\n{"month":"2026-12","gross":"455,000","pension":43005,"net":null}\n```',
    );
    expect(r?.month).toBe("2026-12");
    expect(r?.data).toMatchObject({ gross: 455_000, pension: 43_005, net: null });
    expect(parsePayslipJson('{"month":"2026-12"}')).toBeNull();
    expect(parsePayslipJson("không đọc được")).toBeNull();
  });
});
