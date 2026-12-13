import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Ngân sách: ca mẫu ¥36.000 và hộp thoại Ứng kỳ sau", async ({ page }, info) => {
  await page.goto("/ngan-sach");
  await expect(page.getByRole("heading", { level: 1, name: "Ngân sách" })).toBeVisible();
  if (info.project.name === "desktop") {
    const row = page.getByTestId("budget-table").getByRole("row", { name: /Ăn ngoài/ });
    await expect(row).toContainText("¥30.000");
    await expect(row).toContainText("¥36.000");
  } else {
    await expect(page.getByTestId("budget-list")).toContainText("Ăn ngoài");
  }
  await expect(page.getByTestId("advance-summary")).toContainText("Bù kỳ sau ¥4.000");
  await expectNoSeriousA11yViolations(page);

  await page.getByTestId("open-advance").click();
  const dialog = page.getByTestId("advance-budget-dialog");
  await expect(dialog.getByRole("heading", { name: "Ứng kỳ sau" })).toBeVisible();
  await dialog.getByLabel("Danh mục nguồn").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Danh mục nhận").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Số tiền (JPY)").fill("2000");
  await dialog.getByLabel("Lý do").fill("Bù phần chi ăn ngoài");
  await dialog.getByTestId("advance-preview").click();
  // Bước xác nhận hiện số kỳ nguồn còn lại trước → sau
  await expect(dialog.getByText(/Còn lại kỳ nguồn trước \/ sau/)).toBeVisible();
  await expect(dialog.getByTestId("advance-confirm")).toBeVisible();
  await expectNoSeriousA11yViolations(page, "[data-testid=advance-budget-dialog]");
  await dialog.getByTestId("advance-confirm").click();
  await expect(page.getByText(/Đã ứng ¥2\.000/)).toBeVisible();
});

test("Ngân sách: lịch sử phân bổ có nút đảo", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Chạy một lần trên desktop");
  await page.goto("/ngan-sach");
  await page.getByRole("button", { name: "Lịch sử" }).click();
  const dialog = page.getByTestId("history-dialog");
  await expect(dialog.getByRole("heading", { name: "Lịch sử phân bổ" })).toBeVisible();
  await expect(dialog.getByText("Ứng").first()).toBeVisible();
});
