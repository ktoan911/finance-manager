import { describe, expect, it } from "vitest";
import { safeBackHref } from "./drilldown";

const BASE = "https://so-tien.example";

describe("safeBackHref (FE-1: chống open redirect)", () => {
  it.each([
    "/",
    "/?range=payPeriod&anchor=2026-10-25",
    "/ngan-sach?range=month&anchor=2026-12-01&lich-su=1",
    "/giao-dich?range=custom&from=2026-12-01&to=2026-12-31#top",
    "/tai-khoan",
  ])("giữ đường dẫn nội bộ %s", (v) => {
    const out = safeBackHref(v);
    expect(out).toBe(v);
    expect(new URL(out!, BASE).origin).toBe(BASE);
  });

  it.each([
    null,
    undefined,
    "",
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r/evil.example",
    "/\r\n/evil.example",
    "/\u0000/evil.example",
    "/\u007F/evil.example",
    "\t//evil.example",
    " /giao-dich",
    "/giao-dich ",
    "https://evil.example",
    "http:/evil.example",
    "javascript:alert(1)",
    "data:text/html,hi",
    "evil.example/",
    "?back=1",
    "/khong-ton-tai",
    "/api/auth/sign-out",
    "/" + "a".repeat(3000),
  ])("từ chối %j", (v) => {
    expect(safeBackHref(v as string | null | undefined)).toBeNull();
  });

  it("chuỗi đã decode từ ?back=%2F%09%2Fexample.com bị từ chối", () => {
    const back = new URLSearchParams("back=%2F%09%2Fexample.com").get("back");
    expect(safeBackHref(back)).toBeNull();
  });
});
