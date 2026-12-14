import { expect, test, type Page } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * Ảnh D30 (ui-pages). Chạy: `SCREENSHOTS=1 pnpm test:e2e e2e/ui-pages-screenshots.spec.ts`
 * → docs/screenshots/pages-{tên}-{desktop|mobile}.png. Bật ≈ ₫ (tỷ giá 170) để ảnh có số quy đổi.
 */
test.skip(!process.env.SCREENSHOTS, "Đặt SCREENSHOTS=1 để chụp ảnh tài liệu");
test.beforeAll(() => reseed());

async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  const project = test.info().project.name;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `docs/screenshots/pages-${name}-${project}.png`,
    fullPage: opts.fullPage ?? project === "desktop",
    animations: "disabled",
  });
}

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
  await page.goto("/cai-dat");
  await page.evaluate(() =>
    localStorage.setItem("so-tien:approx-vnd", JSON.stringify({ enabled: true, num: 170, den: 1 })),
  );
});

test("@screenshots trang chủ: dải Cần chú ý + ≈ ₫", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("home-reminders")).toBeVisible();
  await page.waitForLoadState("networkidle");
  if (test.info().project.name === "mobile") {
    await page.getByTestId("home-reminders").scrollIntoViewIfNeeded();
  }
  await shot(page, "home");
});

test("@screenshots ngân sách: dòng tổng, menu Chốt kỳ", async ({ page }) => {
  await page.goto("/ngan-sach");
  await expect(page.getByTestId("budget-summary")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "budget");
  await page.getByTestId("budget-formula").click();
  await shot(page, "budget-formula", { fullPage: false });
});

test("@screenshots chuyển ngân sách", async ({ page }) => {
  await page.goto("/ngan-sach");
  await page.getByTestId("open-transfer-budget").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, "budget-transfer", { fullPage: false });
});

test("@screenshots dòng tiền mở đầu bằng biểu đồ", async ({ page }) => {
  await page.goto("/dong-tien");
  await expect(page.getByTestId("cf-summary")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "cashflow");
});

test("@screenshots giao dịch: Hoàn tác sau khi xóa", async ({ page }) => {
  await page.goto("/giao-dich");
  await page
    .getByRole("button", { name: /^Thao tác với / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Xóa giao dịch" }).click();
  await page
    .getByRole("alertdialog", { name: "Xóa giao dịch này?" })
    .getByRole("button", { name: "Xóa giao dịch" })
    .click();
  await expect(page.getByText("Đã xóa giao dịch.")).toBeVisible();
  await shot(page, "transactions-undo", { fullPage: false });
});

test("@screenshots cài đặt: quy đổi phụ ≈ ₫", async ({ page }) => {
  await page.goto("/cai-dat");
  const section = page.getByTestId("approx-vnd-settings");
  await section.scrollIntoViewIfNeeded();
  await shot(page, "settings-approx", { fullPage: false });
});

test("@screenshots lối tắt Chụp hóa đơn", async ({ page }) => {
  await page.goto("/?mo=chup-hoa-don");
  await expect(page.getByTestId("receipt-shortcut-dialog")).toBeVisible();
  await shot(page, "shortcut-receipt", { fullPage: false });
});
