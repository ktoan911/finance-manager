import { expect, test } from "@playwright/test";
import { collectConsoleErrors, expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * D26 · AI làm trung tâm: trang chủ mới, nav mới, panel trợ lý mở từ mọi trang, URL cũ của Tổng
 * quan chuyển hướng. E2E chạy không cấu hình nhà cung cấp AI nên khung chat hiện "chưa bật"; phần tư vấn
 * (D25) có thể chưa có server, nên chỉ kiểm thẻ đánh giá hiện ra (có số, rỗng hoặc báo lỗi).
 */
test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Trang chủ: ô hỏi, đánh giá tháng, số chính (D31: không còn lối sang Tổng quan)", async ({
  page,
}) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Trang chủ" })).toBeVisible();
  await expect(page.getByTestId("home-ask")).toBeVisible();
  await expect(page.getByTestId("monthly-review")).toBeVisible();
  await expect(page.getByTestId("kpi-available")).toContainText("Còn tiêu được đến kỳ lương");
  await expect(page.getByTestId("kpi-budget-left")).toContainText("Ngân sách còn");
  await expect(page.getByTestId("alerts-banner")).toBeVisible();
  // D25a: seed mới có 1 kỳ đầy đủ nên dòng thiết yếu/cố định ghi lý do giữ hạn mức.
  await expect(page.getByTestId("plan-line-reason").first()).toContainText("kỳ dữ liệu");
  await expectNoSeriousA11yViolations(page);
  await expect(page.getByRole("link", { name: /Tổng quan/ })).toHaveCount(0);
  await expect(page.getByTestId("review-kakeibo-link")).toHaveAttribute(
    "href",
    /\/ngan-sach\/kakeibo\?ky=\d{4}-\d{2}-\d{2}$/,
  );
  expect(errors.filter((e) => /Content Security Policy|Hydration/i.test(e))).toEqual([]);
});

test("D31: /tong-quan và URL cũ /?range=… chuyển hướng 307 về Trang chủ", async ({ page }) => {
  for (const path of [
    "/tong-quan",
    "/tong-quan?range=month&anchor=2026-10-01",
    "/?range=payPeriod&anchor=2026-10-25",
  ]) {
    const res = await page.request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBe(307);
    expect(new URL(res.headers()["location"] ?? "", "http://x").pathname, path).toBe("/");
  }
  await page.goto("/tong-quan");
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole("heading", { level: 1, name: "Trang chủ" })).toBeVisible();
});

test("Desktop: sidebar có Trợ lý AI đầu tiên; Ctrl+K mở panel, bẫy Tab, Esc đóng, trả focus", async ({
  page,
}, info) => {
  test.skip(info.project.name === "mobile", "Sidebar chỉ có trên desktop");
  await page.goto("/ngan-sach");
  const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
  await expect(nav.getByRole("link").first()).toHaveText("Trợ lý AI");
  await expect(nav.getByRole("link", { name: "Tổng quan" })).toHaveCount(0);

  await page.locator("body").click({ position: { x: 600, y: 10 } });
  await page.keyboard.press("Control+k");
  const panel = page.getByRole("dialog", { name: "Trợ lý Sổ Tiền" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Đang xem: Ngân sách");
  // Nền phía sau không nhận focus/thao tác.
  expect(await page.locator("main#noi-dung").evaluate((m) => !!m.closest("[inert]"))).toBe(true);
  await expectNoSeriousA11yViolations(page);
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    expect(await panel.evaluate((p) => p.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  const trigger = page.getByTestId("sidebar-ask-assistant");
  await trigger.click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Đóng trợ lý" }).click();
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("Mobile: thanh dưới 5 ô với nút Trợ lý ở giữa mở toàn màn hình", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Thanh dưới chỉ có trên mobile");
  await page.goto("/giao-dich");
  const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
  const items = nav.getByRole("listitem");
  await expect(items).toHaveCount(5);
  await expect(items.nth(0)).toHaveText("Trang chủ");
  await expect(items.nth(1)).toHaveText("Giao dịch");
  await expect(items.nth(2)).toHaveText("Trợ lý");
  await expect(items.nth(3)).toHaveText("Ngân sách");
  await expect(items.nth(4)).toHaveText("Thêm");

  await page.getByTestId("nav-assistant").click();
  const panel = page.getByRole("dialog", { name: "Trợ lý Sổ Tiền" });
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("Đang xem: Giao dịch");
  const box = await panel.boundingBox();
  expect(box?.width).toBe(390);
  expect(box?.height).toBe(844);
  await expect(panel.getByRole("button", { name: "Chụp hoặc tải ảnh hóa đơn" })).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByTestId("nav-assistant")).toBeFocused();
});

test("Mobile: nút + tròn không chồng nút Trợ lý, cuối trang cuộn lên trên nút", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "mobile", "Nút nổi chỉ có trên mobile");
  await page.goto("/");
  const fab = page.getByRole("button", { name: "Thêm giao dịch", exact: true });
  await expect(fab).toHaveAttribute("data-testid", "fab-add-transaction");
  await expect(fab).toHaveText("");
  const f = (await fab.boundingBox())!;
  const ai = (await page.getByTestId("nav-assistant").boundingBox())!;
  const separate = f.x >= ai.x + ai.width || f.x + f.width <= ai.x || f.y + f.height <= ai.y;
  expect(separate, "nút + chồng nút Trợ lý").toBe(true);
  await page.evaluate(() => {
    const root = document.querySelector("[data-scroll-root]")!;
    root.scrollTop = root.scrollHeight;
  });
  const last = (await page.locator("main#noi-dung > *").last().boundingBox())!;
  expect(last.y + last.height, "nội dung cuối bị nút + che").toBeLessThanOrEqual(f.y);
  await fab.click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("Trang Trợ lý: phím tắt chỉ focus ô chat của trang, không mở panel thứ hai", async ({
  page,
}) => {
  await page.goto("/tro-ly");
  await expect(page.getByRole("heading", { level: 1, name: "Trợ lý AI" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(page.getByTestId("assistant-panel")).toHaveCount(0);
});
