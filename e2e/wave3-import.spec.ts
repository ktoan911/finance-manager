import { expect, test } from "@playwright/test";
import { collectConsoleErrors } from "./helpers/a11y";
import { a11y } from "./helpers/wave3";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Nhập CSV: chọn tệp, ánh xạ, kiểm tra lỗi và nghi trùng, xác nhận", async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/giao-dich/nhap");
  await expect(page.getByRole("heading", { level: 1, name: "Nhập CSV" })).toBeVisible();
  await a11y(page);
  await page.getByTestId("import-file-input").setInputFiles("e2e/fixtures/w3-sao-ke.csv");
  await expect(page.getByTestId("import-file-summary")).toContainText("Đã nhận dạng UTF-8");
  await expect(page.getByTestId("import-file-summary")).toContainText("Quán cơm A");
  await page.getByTestId("import-next").click();

  // Bước 2: ánh xạ đã đoán từ tiêu đề
  await expect(page.getByTestId("import-step-heading")).toContainText("Ánh xạ cột");
  await expect(page.getByLabel("Ngày", { exact: true })).toHaveValue("date");
  await expect(page.getByLabel("Tiền ra", { exact: true })).toHaveValue("out");
  // Gán trùng → lỗi sát bước
  await page.getByLabel("Số dư", { exact: true }).selectOption("date");
  await page.getByTestId("import-next").click();
  await expect(
    page.getByText("Một trường đang được gán từ nhiều cột. Kiểm tra ánh xạ."),
  ).toBeVisible();
  await page.getByLabel("Số dư", { exact: true }).selectOption("balance");
  await a11y(page);
  await page.getByTestId("import-next").click();

  // Bước 3: lỗi dòng + nghi trùng chặn tiếp tục
  await expect(page.getByTestId("import-step-heading")).toContainText("Kiểm tra");
  const summary = page.getByTestId("import-check-summary");
  await expect(summary).toContainText("dòng cần xử lý");
  await expect(page.getByTestId("import-row-2")).toContainText("Cần chọn danh mục");
  await expect(summary).toContainText("Còn 2 dòng cần sửa hoặc quyết định.");
  await expect(page.getByTestId("import-row-6")).toContainText("Dòng 6:");
  await page.getByRole("button", { name: "Bỏ qua dòng 6" }).click();
  const dup = page.getByTestId("import-row-5");
  await dup.getByRole("button", { name: "So sánh" }).click();
  await expect(page.getByTestId("duplicate-compare")).toContainText("Dòng 4");
  await dup.getByRole("button", { name: "Giữ cả hai" }).click();
  await expect(summary).toContainText("cần chọn danh mục");
  await page.getByLabel("Danh mục dòng 2").selectOption({ label: "Thu nhập" });
  await page.getByLabel("Danh mục dòng 3").selectOption({ label: "Ăn ngoài" });
  await page.getByLabel("Danh mục dòng 4").selectOption({ label: "Siêu thị" });
  await page.getByLabel("Danh mục dòng 5").selectOption({ label: "Siêu thị" });
  await expect(summary).not.toContainText("cần sửa");
  await expect(summary).not.toContainText("cần chọn danh mục");
  await expect(summary).toContainText("0 dòng cần xử lý");
  await expect(page.getByTestId("import-row-2")).toContainText("Hợp lệ");
  await a11y(page);
  await page.getByTestId("import-next").click();

  // Bước 4: xác nhận (stub trả NOT_IMPLEMENTED → bản nháp vẫn còn)
  await expect(page.getByTestId("import-confirm")).toContainText("4 dòng");
  await page.getByTestId("import-confirm-open").click();
  const dialog = page.getByRole("alertdialog", { name: "Nhập 4 dòng đã kiểm tra?" });
  await expect(dialog.getByRole("button", { name: "Kiểm tra lại" })).toBeFocused();
  await dialog.getByRole("button", { name: "Xác nhận nhập" }).click();
  await expect(page.getByTestId("import-result")).toContainText("Đã nhập 4 giao dịch.");
  await expect(page.getByRole("link", { name: "Đối soát tài khoản" })).toHaveAttribute(
    "href",
    /\/tai-khoan\/.+\/doi-soat\?from=2026-12-01&to=2026-12-05/,
  );
  expect(errors.filter((e) => !/DevTools/.test(e))).toEqual([]);
});

test("Nhập CSV: Shift-JIS và UTF-8 có BOM đọc đúng chữ", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop");
  await page.goto("/giao-dich/nhap");
  await page.getByTestId("import-file-input").setInputFiles("tests/fixtures/csv/bank-sjis.csv");
  await expect(page.getByTestId("import-file-summary")).toContainText("Shift-JIS / CP932");
  await expect(page.getByTestId("import-file-summary")).toContainText("セブンイレブン");
  await page.getByTestId("import-file-input").setInputFiles("tests/fixtures/csv/bank-utf8-bom.csv");
  await expect(page.getByTestId("import-file-summary")).toContainText("UTF-8 có BOM");
});

test("Nhập CSV: tệp rỗng báo lỗi ở bước chọn tệp", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop");
  await page.goto("/giao-dich/nhap");
  await page.getByTestId("import-file-input").setInputFiles({
    name: "rong.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(""),
  });
  await expect(page.getByText("Tệp không có dòng dữ liệu.")).toBeVisible();
});
