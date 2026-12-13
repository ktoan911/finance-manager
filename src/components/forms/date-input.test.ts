import { describe, expect, it } from "vitest";
import { formatViDate, parseViDate } from "./date-input";

describe("parseViDate / formatViDate (UI-1)", () => {
  it("đọc dd/mm/yyyy theo ngày trước tháng", () => {
    expect(parseViDate("13/12/2026")).toBe("2026-12-13");
    expect(parseViDate("1/2/2026")).toBe("2026-02-01");
    expect(parseViDate("13-12-2026")).toBe("2026-12-13");
  });
  it("từ chối ngày không có thật hoặc sai dạng", () => {
    expect(parseViDate("31/02/2026")).toBeNull();
    expect(parseViDate("12/13/2026")).toBeNull();
    expect(parseViDate("2026-12-13")).toBeNull();
  });
  it("hiển thị ISO thành dd/mm/yyyy", () => {
    expect(formatViDate("2026-12-13")).toBe("13/12/2026");
  });
});
