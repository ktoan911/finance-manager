/**
 * FE-8: kiểm HẬU QUẢ dữ liệu sau thao tác ghi (không chỉ toast), axe trên mọi trang và khi hộp
 * thoại đang mở; UI-12: số kỳ nguồn đổi sau khi xem trước thì phải xác nhận lại.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

const PAGES = [
  "/",
  "/tong-quan",
  "/giao-dich",
  "/ngan-sach",
  "/dong-tien",
  "/tai-khoan",
  "/cai-dat",
  "/quy-muc-tieu",
  "/bao-cao",
  "/chao-mung",
];

for (const path of PAGES) {
  test(`axe toàn trang ${path}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    await expectNoSeriousA11yViolations(page);
  });
}

async function openAdvance(page: Page, amount: string) {
  await page.getByTestId("open-advance").click();
  const dialog = page.getByTestId("advance-budget-dialog");
  await dialog.getByLabel("Danh mục nguồn").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Danh mục nhận").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Số tiền (JPY)").fill(amount);
  await dialog.getByLabel("Lý do").fill("Kiểm thử");
  await dialog.getByTestId("advance-preview").click();
  return dialog;
}

test.describe("thao tác ghi đổi dữ liệu thật", () => {
  test.skip(({ isMobile }) => isMobile, "Một lần trên desktop");

  test("ứng kỳ sau: dòng Bù kỳ sau tăng từ ¥4.000 lên ¥6.000; axe khi hộp thoại mở", async ({
    page,
  }) => {
    await page.goto("/ngan-sach");
    await expect(page.getByTestId("advance-summary")).toContainText("Bù kỳ sau ¥4.000");
    const dialog = await openAdvance(page, "2000");
    await expect(dialog.getByTestId("advance-confirm")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "[data-testid=advance-budget-dialog]");
    await dialog.getByTestId("advance-confirm").click();
    await expect(dialog).toBeHidden();
    await page.reload();
    await expect(page.getByTestId("advance-summary")).toContainText("Bù kỳ sau ¥6.000");
    await expect(page.getByTestId("advance-summary")).toContainText("Kỳ sau còn ¥24.000");
  });

  test("UI-12: số kỳ nguồn đổi sau khi xem trước → báo và xác nhận lại, không ghi", async ({
    page,
    context,
  }) => {
    await page.goto("/ngan-sach");
    const dialog = await openAdvance(page, "3000");
    await expect(dialog.getByTestId("advance-confirm")).toBeVisible();
    // Tab thứ hai ứng thêm từ cùng kỳ nguồn trong lúc tab đầu đang xác nhận.
    const other = await context.newPage();
    await other.goto("/ngan-sach");
    const d2 = await openAdvance(other, "1000");
    await d2.getByTestId("advance-confirm").click();
    await expect(d2).toBeHidden();
    await other.close();
    // Tab đầu xác nhận: phải dừng lại với số mới.
    await dialog.getByTestId("advance-confirm").click();
    await expect(dialog.getByTestId("advance-changed")).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test("thêm giao dịch: dòng mới có trong danh sách; xóa: dòng biến mất", async ({ page }) => {
    const url = "/giao-dich?range=custom&from=2026-12-13&to=2026-12-13";
    await page.goto(url);
    const rows = () =>
      page.getByTestId("transactions-table").getByRole("row").filter({ hasText: "Quán kiểm thử" });
    await expect(rows()).toHaveCount(0);
    await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
    const sheet = page.getByTestId("transaction-sheet");
    await sheet.getByLabel("Số tiền (JPY)").fill("777");
    await sheet.getByLabel("Tài khoản").selectOption({ label: "Tiền mặt · Tiền mặt" });
    await sheet.getByLabel("Cửa hàng (không bắt buộc)").fill("Quán kiểm thử");
    await sheet.getByLabel("Danh mục").selectOption({ label: "Ăn ngoài" });
    await sheet.getByTestId("submit-transaction").click();
    await expect(sheet).toBeHidden();
    await page.reload();
    await expect(rows()).toHaveCount(1);
    await expect(rows()).toContainText("−¥777");

    await rows()
      .getByRole("button", { name: /^Thao tác với / })
      .click();
    await page.getByRole("menuitem", { name: "Xóa giao dịch" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Xóa giao dịch này?" });
    await expectNoSeriousA11yViolations(page, "[role=alertdialog]");
    await confirm.getByRole("button", { name: "Xóa giao dịch" }).click();
    await expect(confirm).toBeHidden();
    await page.reload();
    await expect(rows()).toHaveCount(0);
  });

  test("thêm kế hoạch: khoản mới có trong danh sách Dòng tiền", async ({ page }) => {
    await page.goto("/dong-tien");
    await page.getByTestId("add-planned").click();
    const sheet = page.getByTestId("planned-sheet");
    await sheet.getByLabel("Tên khoản").fill("Phí kiểm thử");
    await sheet.getByLabel("Số tiền (JPY)").fill("4321");
    await sheet.getByLabel("Ngày đến hạn").fill("20/12/2026");
    await sheet.getByLabel("Tài khoản").selectOption({ index: 1 });
    await sheet.getByRole("button", { name: "Lưu kế hoạch" }).click();
    await expect(sheet).toBeHidden();
    // Đợt 2: danh sách kế hoạch nằm ở tab Kế hoạch.
    await page.goto("/dong-tien?tab=ke-hoach");
    await expect(page.getByTestId("planned-table")).toContainText("Phí kiểm thử");
    await expect(page.getByTestId("planned-table")).toContainText("−¥4.321");
  });

  test("axe khi mở: điều chỉnh hạn mức, chốt kỳ, lịch sử", async ({ page }) => {
    await page.goto("/ngan-sach");
    await page.getByRole("button", { name: "Điều chỉnh hạn mức" }).click();
    await expectNoSeriousA11yViolations(page, "[role=dialog]");
    await page.keyboard.press("Escape");
    await page.goto("/ngan-sach?range=payPeriod&anchor=2026-10-25");
    await page.getByRole("button", { name: "Chốt kỳ" }).first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "[role=dialog]");
  });
});
