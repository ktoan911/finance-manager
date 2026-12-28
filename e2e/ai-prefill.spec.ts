import { expect, test, type Page } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * UX #14: thẻ "Mở form điền sẵn" của trợ lý dẫn tới `?ai=1&form=<tên>&…`. Trang đọc một lần, mở
 * đúng hộp thoại đã điền sẵn, rồi xóa các tham số AI khỏi URL (tải lại không mở lại).
 */
test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

const noAiParams = async (page: Page) =>
  expect.poll(() => new URL(page.url()).searchParams.has("ai")).toBe(false);

test("Thêm giao dịch: ngăn nhập mở sẵn số tiền, cửa hàng, ghi chú", async ({ page }) => {
  await page.goto(
    "/giao-dich?ai=1&form=transaction&type=expense&amount=1200&merchant=Qu%C3%A1n%20c%C6%A1m%20A&note=AI",
  );
  const sheet = page.getByTestId("transaction-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByLabel("Cửa hàng (không bắt buộc)")).toHaveValue("Quán cơm A");
  await expect(sheet.getByLabel("Ghi chú (không bắt buộc)")).toHaveValue("AI");
  await noAiParams(page);
});

test("Ngân sách: hộp thoại chuyển hạn mức mở sẵn lý do", async ({ page }) => {
  await page.goto(
    "/ngan-sach?ai=1&form=budget&dialog=transfer&amount=2000&reason=Ti%E1%BB%87c%20sinh%20nh%E1%BA%ADt",
  );
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Lý do")).toHaveValue("Tiệc sinh nhật");
  await noAiParams(page);
});

test("Quỹ mục tiêu: form tạo quỹ mở sẵn tên", async ({ page }) => {
  await page.goto("/quy-muc-tieu?ai=1&form=goal&name=Mua%20xe&targetAmount=500000");
  await expect(page.getByLabel("Tên quỹ")).toHaveValue("Mua xe");
  await noAiParams(page);
});

test("Dòng tiền: khoản kế hoạch mới mở sẵn tên và ngày", async ({ page }) => {
  await page.goto(
    "/dong-tien?ai=1&form=plan_item&label=Qu%C3%A0%20Gi%C3%A1ng%20sinh&date=2026-12-20&amount=15000&direction=out",
  );
  await expect(page.getByLabel("Tên khoản")).toHaveValue("Quà Giáng sinh");
  await noAiParams(page);
});

test("Vay & nợ: form tạo khoản mở sẵn người mới, số tiền; ghi trả mở đúng khoản theo tên", async ({
  page,
}) => {
  await page.goto(
    "/vay-no?ai=1&form=loan&direction=lent&person=Chi%20AI&amount=20000&dueDate=2026-12-31",
  );
  const form = page.getByTestId("loan-form");
  await expect(form.getByRole("heading", { name: "Thêm khoản cho vay" })).toBeVisible();
  await expect(form.getByLabel("Tên người mới")).toHaveValue("Chi AI");
  await expect(form.getByLabel("Số tiền (JPY)")).toHaveValue(/20[.,]?000/);
  await expect(form.getByLabel("Hạn trả", { exact: true })).toBeVisible();
  await noAiParams(page);
  await form.getByRole("button", { name: "Lưu khoản" }).click();
  await page.getByRole("button", { name: /Rút từ Tiết kiệm tự do/ }).click();
  await expect(page.getByText("Đã ghi khoản cho vay.")).toBeVisible();

  await page.goto("/vay-no?ai=1&form=loan_pay&person=chi%20ai&amount=5000");
  const pay = page.getByTestId("loan-payment-form");
  await expect(pay).toBeVisible();
  await expect(pay.getByLabel("Số tiền gốc (JPY)")).toHaveValue(/5[.,]?000/);
  await noAiParams(page);
});
