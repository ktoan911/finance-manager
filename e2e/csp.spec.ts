import { expect, test } from "@playwright/test";
import { collectConsoleErrors } from "./helpers/a11y";

/** Bản build production: CSP có nonce, không có lỗi CSP trên trang đăng nhập; trang tài chính chuyển hướng. */
test("production: CSP nonce và chuyển hướng tới /login", async ({ page }) => {
  const errors = collectConsoleErrors(page);
  const res = await page.goto("/");
  expect(res?.url()).toMatch(/\/login$/);
  const csp = (await page.request.get("/login")).headers()["content-security-policy"] ?? "";
  expect(csp).toContain("'nonce-");
  await expect(page.getByRole("heading", { name: "Đăng nhập" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(errors.filter((e) => /Content Security Policy|Refused to/i.test(e))).toEqual([]);
});
