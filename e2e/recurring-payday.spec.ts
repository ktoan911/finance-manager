import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/** D67: khoản định kỳ đến hạn tự vào Giao dịch; Nhận lương hỏi số lương trước tiên. */
test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Định kỳ: lịch đến hạn hôm nay được ghi vào Giao dịch", async ({ page }) => {
  await page.goto("/dong-tien?tab=dinh-ky");
  await page.getByTestId("add-recurring").click();
  const form = page.getByTestId("recurring-form");
  await form.getByLabel("Tên lịch").fill("Tiền nhà D67");
  await form.getByLabel("Số tiền (JPY)").fill("61000");
  await form.getByLabel("Tài khoản", { exact: true }).selectOption({ index: 1 });
  const auto = form.getByRole("checkbox", { name: /Tự ghi khi đến hạn/ });
  await expect(auto).toBeDisabled();
  await form.getByLabel(/^Danh mục/).selectOption({ index: 1 });
  await expect(auto).toBeChecked();
  await expectNoSeriousA11yViolations(page, "[data-testid=recurring-form]");
  await form.getByRole("button", { name: "Lưu lịch" }).click();
  await expect(page.getByText("Đã lưu lịch.")).toBeVisible();

  await page.goto("/giao-dich");
  await expect(page.getByText("Tiền nhà D67").filter({ visible: true }).first()).toBeVisible();
});

test("Nhận lương: hỏi số lương, rồi bắt buộc hỏi muốn tiết kiệm bao nhiêu", async ({ page }) => {
  await page.goto("/nhan-luong");
  const income = page.getByLabel("Tháng này bạn nhận bao nhiêu?");
  await expect(income).toBeVisible();
  await expect(page.getByTestId("payday-sweep")).toHaveCount(0);
  await expectNoSeriousA11yViolations(page, "main");

  await income.fill("");
  await page.getByTestId("payday-income-next").click();
  await expect(page.getByText("Nhập số lương thực nhận.")).toBeVisible();

  await income.fill("300000");
  await page.getByTestId("payday-income-next").click();
  const savings = page.getByLabel("Tháng này muốn tiết kiệm bao nhiêu?");
  await expect(savings).toHaveValue("");
  await page.getByTestId("payday-savings-next").click();
  await expect(page.getByText(/^Nhập số tiền muốn tiết kiệm/)).toBeVisible();
  await expect(page.getByTestId("payday-sweep")).toHaveCount(0);
  await page.getByRole("button", { name: /^20 %/ }).click();
  await expect(savings).toHaveValue(/60.?000/);
  await expect(page.getByTestId("payday-to-spend")).toContainText("240.000");
  await expectNoSeriousA11yViolations(page, "main");
  await page.getByTestId("payday-savings-next").click();
  await expect(page.getByTestId("payday-sweep")).toBeVisible();
  await page.getByRole("button", { name: "Bỏ qua" }).click();
  await expect(page.getByText("Lương tháng này:")).toContainText("300.000");
  await expect(page.getByText("Muốn tiết kiệm:")).toContainText("60.000");
  await page.getByTestId("payday-compute").click();
  await expect(page.getByTestId("payday-apply")).toBeVisible();
  await expect(page.getByTestId("payday-savings-check")).toContainText("60.000");
});
