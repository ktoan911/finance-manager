/**
 * Kiểm định vòng 3 (docs/reviews/w1-frontend.md, FE-1): `safeBackHref` chỉ được nhận đường dẫn
 * cùng origin. Trình duyệt (WHATWG URL) bỏ ký tự tab/xuống dòng trong URL, nên "/\t/evil" thành
 * "//evil" (protocol-relative) và rời khỏi ứng dụng.
 */
import { describe, expect, it } from "vitest";
import { safeBackHref } from "@/lib/ui/drilldown";

const BASE = "http://127.0.0.1:3000";
const staysOnSite = (href: string | null) => href === null || new URL(href, BASE).origin === BASE;

describe("FE-1: safeBackHref", () => {
  it("đạt: chặn //, \\\\, URL tuyệt đối; giữ đường dẫn nội bộ có query", () => {
    expect(safeBackHref("//evil.example")).toBeNull();
    expect(safeBackHref("/\\evil.example")).toBeNull();
    expect(safeBackHref("https://evil.example")).toBeNull();
    expect(safeBackHref("/?range=payPeriod&anchor=2026-10-25")).toBe(
      "/?range=payPeriod&anchor=2026-10-25",
    );
  });

  it("FE-1 (đã sửa): ký tự tab/xuống dòng không biến thành liên kết ra ngoài", () => {
    for (const raw of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example"]) {
      expect(staysOnSite(safeBackHref(raw)), JSON.stringify(raw)).toBe(true);
    }
  });
});
