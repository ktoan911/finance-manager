import { expect, type Page } from "@playwright/test";

/**
 * Đăng nhập chủ sở hữu bằng đăng nhập dev (D8: chỉ khi NODE_ENV !== 'production' và
 * AUTH_DEV_LOGIN=1). Cookie session được gắn vào context của `page`.
 * TODO(coordinator): nếu worker auth đổi đường dẫn đăng nhập dev, sửa tại đây.
 */
export async function loginAsOwner(page: Page): Promise<void> {
  const res = await page.context().request.post("/api/auth/dev-login");
  expect(res.ok(), `dev-login trả ${res.status()}`).toBeTruthy();
}
