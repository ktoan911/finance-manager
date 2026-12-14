import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * D29 · Chuyển giữa các "hũ" (seed thật, "hôm nay" cố định 13/12/2026).
 * Ảnh: `SCREENSHOTS=1 pnpm test:e2e e2e/jars.spec.ts` → docs/screenshots/jars-{màn}-{desktop|mobile}.png
 */
test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

async function openDialog(page: Page) {
  await page.getByTestId("open-jar-transfer").first().click();
  const dialog = page.getByTestId("jar-transfer-dialog");
  await expect(dialog.getByTestId("jar-from")).toBeVisible();
  return dialog;
}

async function shot(page: Page, name: string) {
  if (!process.env.SCREENSHOTS) return;
  const project = test.info().project.name;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `docs/screenshots/jars-${name}-${project}.png`,
    animations: "disabled",
  });
}

test("Ngân sách: chuyển danh mục → quỹ, đổi chỗ một chạm, xem trước, hoàn tác", async ({
  page,
}) => {
  await page.goto("/ngan-sach");
  const dialog = await openDialog(page);
  const from = dialog.getByTestId("jar-from");
  const to = dialog.getByTestId("jar-to");
  // Danh sách hũ có số còn lại bên cạnh, chia nhóm.
  await expect(from.locator("optgroup")).toHaveCount(3);
  await expect(from.locator('option[value="goal:goal_travel"]')).toContainText("còn ¥");

  await from.selectOption("category:cat_shopping");
  await to.selectOption("goal:goal_travel");
  await dialog.getByTestId("jar-swap").click();
  await expect(from).toHaveValue("goal:goal_travel");
  await expect(to).toHaveValue("category:cat_shopping");
  await dialog.getByTestId("jar-swap").click();
  await expect(from).toHaveValue("category:cat_shopping");

  await dialog.getByTestId("jar-amount").fill("1000");
  await expect(dialog.getByTestId("jar-preview")).toContainText("Quỹ du lịch");
  await expectNoSeriousA11yViolations(page);
  await shot(page, "hop-thoai");

  await dialog.getByTestId("jar-submit").click();
  const toast = page.getByText(/Đã chuyển ¥1\.000 · Chuyển hũ: Mua sắm → Quỹ du lịch/);
  await expect(toast).toBeVisible();
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(page.getByText(/Đã hoàn tác: Chuyển hũ: Mua sắm → Quỹ du lịch/)).toBeVisible();
});

test("Không cho chuyển quá số còn lại của hũ nguồn", async ({ page }) => {
  await page.goto("/ngan-sach");
  const dialog = await openDialog(page);
  await dialog.getByTestId("jar-from").selectOption("goal:goal_travel");
  await dialog.getByTestId("jar-to").selectOption("category:cat_dining");
  await dialog.getByTestId("jar-amount").fill("99999999");
  await dialog.getByTestId("jar-submit").click();
  await expect(dialog.getByText(/^Tối đa ¥/)).toBeVisible();
});

test("Quỹ mục tiêu và trang chủ mở cùng hộp thoại", async ({ page }) => {
  await page.goto("/quy-muc-tieu");
  let dialog = await openDialog(page);
  await expect(dialog.getByRole("heading", { name: "Chuyển giữa các hũ" })).toBeVisible();
  await shot(page, "quy-muc-tieu");
  await page.keyboard.press("Escape");

  await page.goto("/quy-muc-tieu/goal_travel");
  await page.getByTestId("open-jar-transfer").click();
  dialog = page.getByTestId("jar-transfer-dialog");
  await expect(dialog.getByTestId("jar-from")).toHaveValue("goal:goal_travel");
  await page.keyboard.press("Escape");

  await page.goto("/");
  dialog = await openDialog(page);
  await expect(dialog.getByTestId("jar-to")).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await shot(page, "trang-chu");
});
