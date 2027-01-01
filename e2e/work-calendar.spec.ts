import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/** D68: mức tiêu hằng ngày theo lịch đi làm / nghỉ ("hôm nay" e2e là Chủ nhật 13/12/2026). */
test.beforeAll(() => reseed());

test("Đổi lịch nghỉ ở Cài đặt thì mức hôm nay ở Trang chủ đổi theo", async ({ page }) => {
  await loginAsOwner(page);
  await page.goto("/");
  const numbers = page.getByTestId("home-numbers");
  await expect(numbers.getByTestId("today-spent")).toContainText("ngày nghỉ");
  await expect(numbers.getByTestId("daily-allowance")).toContainText("ngày đi làm");
  await expect(numbers.getByRole("list", { name: "Mức tiêu các ngày tới" })).toContainText("T2");
  await expectNoSeriousA11yViolations(page, "[data-testid=home-numbers]");

  await page.goto("/cai-dat#lich-nghi");
  const section = page.getByTestId("work-calendar");
  const sunday = section.getByRole("button", { name: "CN: nghỉ Chủ nhật" });
  await expect(sunday).toHaveAttribute("aria-pressed", "true");
  await expectNoSeriousA11yViolations(page, "[data-testid=work-calendar]");
  await sunday.click();
  await expect(page.getByText("Đã lưu lịch nghỉ.").first()).toBeVisible();
  await expect(sunday).toHaveAttribute("aria-pressed", "false");

  await section.getByLabel("Từ ngày").fill("29/12/2026");
  await section.getByLabel("Đến ngày (nếu nhiều ngày)").fill("30/12/2026");
  await section.getByRole("button", { name: "Thêm", exact: true }).click();
  await expect(section.getByRole("listitem")).toContainText("Nghỉ");

  await page.goto("/");
  await expect(numbers.getByTestId("today-spent")).toContainText("ngày đi làm");

  // Trả lại như cũ: lịch là tùy chọn, `reseed()` không xóa.
  await page.goto("/cai-dat#lich-nghi");
  await section.getByRole("button", { name: /^Xóa / }).click();
  await expect(section.getByRole("listitem")).toHaveCount(0);
  await sunday.click();
  await expect(sunday).toHaveAttribute("aria-pressed", "true");
  await page.goto("/");
  await expect(numbers.getByTestId("today-spent")).toContainText("ngày nghỉ");
});
