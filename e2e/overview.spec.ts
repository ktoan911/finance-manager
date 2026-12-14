import { expect, test } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * D31: trang Tổng quan đã gộp. Phần còn giá trị nằm ở Dòng tiền (biểu đồ số dư theo khoảng thời
 * gian, Số dư hiện tại), Ngân sách (thanh theo danh mục, Bù kỳ sau) và Báo cáo (chi so với kỳ
 * trước). Kiểm các nơi đó còn đủ, và menu không còn mục Tổng quan.
 */
test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Tổng quan đã gộp: nơi thay thế còn đủ số liệu", async ({ page }) => {
  await page.goto("/dong-tien?range=payPeriod&anchor=2026-10-25");
  await expect(page.getByTestId("cf-balance")).toContainText("Số dư hiện tại");
  await expect(page.getByTestId("forecast-range")).toContainText("Lịch sử 25/10–24/11");

  await page.goto("/ngan-sach");
  await expect(page.getByTestId("advance-summary")).toContainText("Bù kỳ sau ¥4.000");
  await expect(page.getByTestId("budget-summary")).toContainText("Đã chi");

  await page.goto("/bao-cao");
  await expect(page.getByRole("heading", { level: 1, name: "Báo cáo" })).toBeVisible();
  await expect(page.getByText("Kỳ trước cùng mốc").first()).toBeVisible();
});

test("Menu Thêm (mobile) không còn Tổng quan", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Menu Thêm chỉ có trên mobile");
  await page.goto("/giao-dich");
  await page.getByRole("button", { name: /^Mở thêm mục/ }).click();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Dòng tiền" })).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("link", { name: "Tổng quan" })).toHaveCount(0);
});
