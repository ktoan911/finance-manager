import { describe, expect, it } from "vitest";
import { isoDatesToVi } from "./text-dates";

describe("isoDatesToVi", () => {
  it("đổi ngày ISO trong câu sang dd/MM, có năm khi khác năm", () => {
    expect(isoDatesToVi("Ngày 2026-12-14 · Tiền mặt", 2026)).toBe("Ngày 14/12 · Tiền mặt");
    expect(isoDatesToVi("hạn 2027-01-05", 2026)).toBe("hạn 05/01/2027");
  });
  it("giữ nguyên chuỗi không phải ngày hợp lệ", () => {
    expect(isoDatesToVi("mã 2026-13-40 và 12345-67-89", 2026)).toBe("mã 2026-13-40 và 12345-67-89");
  });
});
