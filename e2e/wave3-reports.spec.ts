import { expect, test } from "@playwright/test";
import { collectConsoleErrors } from "./helpers/a11y";
import { a11y } from "./helpers/wave3";
import { loginAsOwner } from "./helpers/auth";

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Báo cáo: so sánh cùng mốc, bảng theo danh mục, a11y", async ({ page }, info) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/bao-cao");
  await expect(page.getByRole("heading", { level: 1, name: "Báo cáo" })).toBeVisible();
  await expect(page.getByTestId("report-kpis")).toContainText("Kỳ này");
  await expect(page.getByTestId("report-compare-caption")).toContainText("So với");
  await expect(page.getByTestId("report-groups")).toContainText("Chưa phân nhóm");
  const table =
    info.project.name === "mobile"
      ? page.getByTestId("breakdown-list")
      : page.getByTestId("breakdown-table");
  await expect(table).toContainText("Ăn ngoài");
  await a11y(page);
  expect(errors.filter((e) => !/Download the React DevTools/.test(e))).toEqual([]);
});

test("Báo cáo: đổi thước đo, trung bình, sắp xếp trên URL", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Chạy luồng URL một lần trên desktop");
  await page.goto("/bao-cao");
  await page.getByTestId("measure-wallet").click();
  await expect(page).toHaveURL(/measure=wallet/);
  await expect(page.getByTestId("wallet-flows")).toContainText("Thay đổi ròng");
  await page.getByTestId("compare-average").click();
  await expect(page).toHaveURL(/cmp=avg/);
  await expect(page.getByTestId("average-periods")).toContainText("kỳ được dùng");
  await page.getByRole("link", { name: "Theo cửa hàng" }).click();
  await expect(page).toHaveURL(/by=merchant/);
  await page.getByRole("link", { name: /sắp xếp theo Số lần mua/ }).click();
  await expect(page).toHaveURL(/sort=count/);
  await expect(page.getByRole("columnheader", { name: /Số lần mua/ })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
});

test("Báo cáo: drill-down tới giao dịch gốc và quay lại", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop");
  await page.goto("/bao-cao");
  await page.getByRole("link", { name: "Xem giao dịch gốc của Ăn ngoài" }).click();
  await expect(page).toHaveURL(/\/giao-dich\?.*category=cat_dining/);
  await expect(page.getByTestId("transactions-table")).toContainText("Quán");
  await page.getByTestId("back-link").click();
  await expect(page).toHaveURL(/\/bao-cao/);
});

test("Báo cáo: kỳ chưa có dữ liệu giữ mốc và gợi ý nhập", async ({ page }) => {
  await page.goto("/bao-cao?range=month&anchor=2025-01-01");
  await expect(page.getByText("Chưa có dữ liệu kỳ này.").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Nhập CSV" })).toBeVisible();
});
