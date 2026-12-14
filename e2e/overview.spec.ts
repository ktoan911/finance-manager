import { expect, test } from "@playwright/test";
import { collectConsoleErrors, expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Tổng quan: KPI, Bù kỳ sau, biểu đồ có bảng, bộ lọc trên URL", async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/tong-quan");
  await expect(page.getByRole("heading", { level: 1, name: "Tổng quan" })).toBeVisible();
  await expect(page.getByTestId("kpi-available")).toContainText("Còn tiêu được đến kỳ lương");
  await expect(page.getByTestId("kpi-balance")).toContainText("Số dư hiện tại");
  await expect(page.getByTestId("kpi-spent")).toContainText("Đã chi trong kỳ");
  await expect(page.getByTestId("advance-summary")).toContainText("Bù kỳ sau ¥4.000");
  await expect(page.getByTestId("advance-summary")).toContainText("Kỳ sau còn ¥26.000");
  await expect(page.getByTestId("time-filter-range")).toContainText("25/11–24/12");

  // Bảng số liệu tương đương biểu đồ
  const chart = page.getByRole("region", { name: "Dòng tiền thực tế và dự báo" });
  await chart.getByRole("button", { name: "Xem bảng số liệu" }).click();
  await expect(chart.getByRole("region", { name: "Bảng số dư theo ngày" })).toBeVisible();

  await expectNoSeriousA11yViolations(page);

  // Trước/sau cập nhật URL; Back quay về khoảng cũ
  await page.getByRole("link", { name: "Khoảng trước" }).click();
  await expect(page).toHaveURL(/anchor=2026-10-25/);
  await expect(page.getByTestId("time-filter-range")).toContainText("25/10–24/11");
  await page.goBack();
  await expect(page.getByTestId("time-filter-range")).toContainText("25/11–24/12");
  expect(errors.filter((e) => /Content Security Policy|Hydration/i.test(e))).toEqual([]);
});

test("Tổng quan: drill-down Đã chi sang Giao dịch và quay lại", async ({ page }) => {
  await page.goto("/tong-quan");
  await page.getByTestId("kpi-spent").getByRole("link", { name: "Xem giao dịch" }).click();
  await expect(page).toHaveURL(/\/giao-dich\?.*range=custom/);
  await expect(page.getByRole("heading", { level: 1, name: "Giao dịch" })).toBeVisible();
  await expect(page.getByTestId("back-link")).toHaveText(/Về Tổng quan/);
  await page.goBack();
  await expect(page).toHaveURL(/\/tong-quan(\?.*)?$/);
  await expect(page.getByRole("heading", { level: 1, name: "Tổng quan" })).toBeVisible();
});
