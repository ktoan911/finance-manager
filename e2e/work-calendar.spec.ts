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

/** D69: E2E không gọi AI thật nên trả lời của action đọc ảnh được giả lập. */
test("Gửi ảnh lịch nghỉ: xem lại ngày AI đọc được rồi lưu", async ({ page }) => {
  await loginAsOwner(page);
  await page.goto("/cai-dat#lich-nghi");
  const section = page.getByTestId("work-calendar");
  await expect(section.getByRole("button", { name: "Gửi ảnh lịch nghỉ" })).toBeVisible();
  const reply = {
    ok: true,
    data: {
      year: 2027,
      months: Array.from({ length: 12 }, (_, i) => i + 1),
      offDays: 124,
      checked: false,
      mismatches: [{ month: 6, read: 8, printed: 9 }],
      ranges: [
        { start: "2027-01-04", end: "2027-01-05", kind: "off" },
        { start: "2027-06-12", end: "2027-06-12", kind: "work" },
      ],
    },
  };
  await page.route("**/cai-dat*", async (route) => {
    // Trang còn gọi action khác (ghi khoản định kỳ đến hạn): chỉ giả lập lần gửi ảnh.
    if (!route.request().postData()?.includes("data:image/")) return route.fallback();
    await route.fulfill({
      contentType: "text/x-component",
      body: `0:{"a":"$@1","f":"","q":"","i":false}\n1:${JSON.stringify(reply)}\n`,
    });
  });
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 40, height: 40 } });
  await section
    .getByTestId("calendar-file")
    .setInputFiles({ name: "lich.png", mimeType: "image/png", buffer: png });
  const sheet = section.getByTestId("calendar-sheet");
  await expect(sheet).toContainText("124 ngày nghỉ");
  await expect(sheet).toContainText("tháng 6 đọc được 8 ngày, trên lịch ghi 9");
  await expectNoSeriousA11yViolations(page, "[data-testid=work-calendar]");
  await sheet.getByRole("button", { name: /^Bỏ 12/ }).click();
  await sheet.getByRole("button", { name: "Lưu vào lịch nghỉ" }).click();
  await expect(sheet).toHaveCount(0);
  const rows = section.getByRole("listitem");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Nghỉ");
  await section.getByRole("button", { name: /^Xóa / }).click();
  await expect(rows).toHaveCount(0);
});
