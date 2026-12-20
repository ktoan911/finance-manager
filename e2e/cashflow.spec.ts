import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Dòng tiền: câu trả lời trước, cách tính, biểu đồ chọn ngày, thêm khoản", async ({ page }) => {
  await page.goto("/dong-tien");
  await expect(page.getByRole("heading", { level: 1, name: "Dòng tiền" })).toBeVisible();
  // D49: câu trả lời "còn tiêu được" đứng đầu, biểu đồ ở sau.
  const chartTop = (await page.getByTestId("forecast-chart").boundingBox())?.y ?? 0;
  const summaryTop = (await page.getByTestId("cf-summary").boundingBox())?.y ?? 0;
  expect(summaryTop).toBeLessThan(chartTop);
  await expect(page.getByTestId("tab-du-bao")).toHaveText("Tổng quan");
  await expect(page.getByTestId("cf-balance")).toContainText("Số dư hiện tại");
  await expect(page.getByTestId("cf-available")).toContainText("Còn tiêu được đến kỳ lương");
  const day = page.getByTestId("selected-day");
  const before = await day.textContent();
  await page.getByRole("button", { name: "Ngày sau" }).click();
  await expect(day).not.toHaveText(before ?? "");
  await expect(page.getByTestId("components-table")).toContainText("Tổng còn tiêu được");
  await expectNoSeriousA11yViolations(page);

  await page.getByTestId("add-planned").click();
  const sheet = page.getByTestId("planned-sheet");
  await sheet.getByLabel("Tên khoản").fill("Tiền điện thoại");
  await sheet.getByLabel("Số tiền (JPY)").fill("3000");
  await sheet.getByLabel("Tài khoản").selectOption({ index: 1 });
  await sheet.getByRole("button", { name: "Lưu kế hoạch" }).click();
  await expect(page.getByText("Đã lưu kế hoạch.")).toBeVisible();
});
