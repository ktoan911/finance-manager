import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Chào mừng: ba bước thiết lập", async ({ page }) => {
  await page.goto("/chao-mung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Chào mừng đến Sổ Tiền" }),
  ).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("start-setup").click();

  await expect(page.getByText("Bước 1/3")).toBeVisible();
  await page.getByLabel("Ngày nhận lương").fill("31");
  await expect(page.getByText(/Kỳ xem trước:/)).toBeVisible();
  await page.getByTestId("setup-next").click();

  await expect(page.getByText("Bước 2/3")).toBeVisible();
  await page.getByLabel("Số dư đầu (JPY)").fill("85000");
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("setup-next").click();

  await expect(page.getByText("Bước 3/3")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Danh mục mẫu" })).toBeVisible();
  await page.getByTestId("setup-finish").click();
  await expect(page).toHaveURL(/\/$/);
});
