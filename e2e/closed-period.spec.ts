import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

const PREV = "/ngan-sach?range=payPeriod&anchor=2026-10-25";

/** Chốt kỳ 25/10–24/11 qua giao diện (kỳ đã kết thúc theo đồng hồ cố định 13/12/2026). */
export async function closePreviousPeriod(page: Page) {
  await page.goto(PREV);
  await expect(page.getByTestId("time-filter-range")).toContainText("25/10–24/11");
  await page.getByRole("button", { name: "Chốt kỳ" }).first().click();
  const dialog = page.getByRole("dialog", { name: /Chốt kỳ 25\/10–24\/11/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /Xác nhận chốt kỳ|Tiếp tục chốt/ }).click();
  await expect(page.getByText("Đã chốt kỳ 25/10–24/11.")).toBeVisible();
}

test("Ngân sách: chốt kỳ, Số liệu khi chốt và cờ xem lại sau thay đổi", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Chạy một lần trên desktop");
  await closePreviousPeriod(page);
  const panel = page.getByTestId("closed-snapshot");
  await expect(panel).toContainText("Số liệu khi chốt");
  await expect(panel).toContainText("Chưa có thay đổi sau khi chốt.");

  // Thêm giao dịch có ngày thuộc kỳ đã chốt → backend tạo cờ xem lại.
  await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
  const sheet = page.getByTestId("transaction-sheet");
  await sheet.getByLabel("Số tiền (JPY)").fill("500");
  await sheet.getByLabel("Ngày giao dịch").fill("10/11/2026");
  await sheet.getByLabel("Tài khoản").selectOption({ label: "Tiền mặt · Tiền mặt" });
  await sheet.getByLabel("Danh mục").selectOption({ label: "Ăn ngoài" });
  await sheet.getByTestId("submit-transaction").click();
  await expect(sheet).toBeHidden();

  await page.goto(PREV);
  await expect(page.getByText("Kỳ đã chốt có thay đổi cần xem lại")).toBeVisible();
  await expect(panel).toContainText("Số liệu sau thay đổi");
  await expect(panel.getByRole("row", { name: /Ăn ngoài/ })).toContainText("Có thay đổi");
  await expectNoSeriousA11yViolations(page);
});
