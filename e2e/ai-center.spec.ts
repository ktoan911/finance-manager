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
  await expect(page.getByTestId("kpi-available")).toContainText("Tiền khả dụng đến kỳ lương");
  await expect(page.getByTestId("alerts-banner")).toBeVisible();
  // D47: số chính = còn tiêu được hôm nay (mức đầu ngày − đã tiêu), kèm mức từ mai và tự cập nhật.
  await expect(page.getByTestId("today-left")).toBeVisible();
  await expect(page.getByTestId("live-refresh")).toContainText("Cập nhật");
  await expect(page.getByTestId("daily-allowance")).toContainText(/\/ngày|ngày cuối/);
  await expect(page.getByTestId("kpi-budget-left")).toContainText("Ngân sách còn");
  // UX #6: đánh giá thu gọn mặc định, mở bằng nút; D25a: lý do giữ hạn mức hiện một lần mỗi nhóm.
  // Seed có kỳ đã đóng nên đánh giá được tạo lười khi mở trang.
  const toggle = page.getByTestId("review-toggle");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByTestId("plan-view")).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByTestId("plan-line-reason").first()).toContainText("kỳ dữ liệu");
  await expect(page.getByTestId("plan-saving-total")).toContainText("Để dành kỳ tới");
  await expectNoSeriousA11yViolations(page);
  await expect(page.getByRole("link", { name: /Tổng quan/ })).toHaveCount(0);
  await expect(page.getByTestId("review-kakeibo-link")).toHaveAttribute(
    "href",
    /\/ngan-sach\/kakeibo\?ky=\d{4}-\d{2}-\d{2}$/,
  );
  expect(errors.filter((e) => /Content Security Policy|Hydration/i.test(e))).toEqual([]);
});

test("Mobile: số chính đứng trước ô hỏi và đánh giá (UX #6)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Thứ tự riêng cho mobile");
  await page.goto("/");
  const y = async (id: string) => (await page.getByTestId(id).boundingBox())!.y;
  const numbers = await y("home-numbers");
  expect(numbers).toBeLessThan(await y("home-ask"));
  expect(await y("home-ask")).toBeLessThan(await y("monthly-review"));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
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

test("Desktop: sidebar không trùng lối vào trợ lý, có Chi hộ; Ctrl+K mở panel, bẫy Tab, Esc đóng, trả focus", async ({
  page,
}, info) => {
  test.skip(info.project.name === "mobile", "Sidebar chỉ có trên desktop");
  await page.goto("/ngan-sach");
  const nav = page.getByRole("navigation", { name: "Điều hướng chính" });
  // UX #18: trợ lý vào qua nút "Hỏi Sổ Tiền", không còn là mục nav; UX #29: có Chi hộ.
  await expect(nav.getByRole("link", { name: "Trợ lý AI" })).toHaveCount(0);
  await expect(nav.getByRole("link").first()).toHaveText("Trang chủ");
  await expect(nav.getByRole("link", { name: "Chi hộ" })).toHaveAttribute("href", "/nguoi");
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
  // Trang trợ lý toàn trang vẫn vào được từ panel (UX #18).
  await expect(panel.getByRole("link", { name: "Mở trợ lý toàn trang" })).toHaveAttribute(
    "href",
    "/tro-ly",
  );
  // UX: chỉ còn một nút ảnh (cạnh ô nhập, hiện khi trợ lý bật); đầu panel không lặp nút ảnh.
  await expect(panel.getByRole("button", { name: "Chụp hoặc tải ảnh hóa đơn" })).toHaveCount(0);
  await expectNoSeriousA11yViolations(page);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(page.getByTestId("nav-assistant")).toBeFocused();

  // Menu Thêm: có Chi hộ, không lặp Trợ lý AI.
  await page.getByRole("button", { name: /Mở thêm mục/ }).click();
  const more = page.getByRole("dialog", { name: "Thêm mục" });
  await expect(more.getByRole("link", { name: "Chi hộ" })).toBeVisible();
  await expect(more.getByRole("link", { name: "Trợ lý AI" })).toHaveCount(0);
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
  // D42: trang cuộn bằng tài liệu (không còn vùng cuộn lồng).
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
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
