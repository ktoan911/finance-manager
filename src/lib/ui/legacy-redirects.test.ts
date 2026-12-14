import { describe, expect, it } from "vitest";
import { legacyRedirectTarget } from "./legacy-redirects";

describe("legacyRedirectTarget (D31)", () => {
  it("Tổng quan và URL cũ có bộ lọc thời gian về Trang chủ", () => {
    expect(legacyRedirectTarget("/tong-quan", new URLSearchParams())).toBe("/");
    expect(legacyRedirectTarget("/tong-quan", new URLSearchParams("range=month"))).toBe("/");
    expect(
      legacyRedirectTarget("/", new URLSearchParams("range=payPeriod&anchor=2026-10-25")),
    ).toBe("/");
  });
  it("không đụng trang khác hoặc tham số khác", () => {
    expect(legacyRedirectTarget("/", new URLSearchParams())).toBeNull();
    expect(legacyRedirectTarget("/", new URLSearchParams("mo=them-chi"))).toBeNull();
    expect(legacyRedirectTarget("/ngan-sach", new URLSearchParams("range=month"))).toBeNull();
    expect(legacyRedirectTarget("/tong-quan-x", new URLSearchParams())).toBeNull();
  });
});
