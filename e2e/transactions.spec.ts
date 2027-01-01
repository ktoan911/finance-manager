import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Giao dịch: danh sách, bộ lọc trên URL, a11y", async ({ page }, info) => {
  await page.goto("/giao-dich");
  await expect(page.getByRole("heading", { level: 1, name: "Giao dịch" })).toBeVisible();
  const list =
    info.project.name === "mobile"
      ? page.getByTestId("transactions-list")
      : page.getByTestId("transactions-table");
  await expect(list).toBeVisible();
  await expect(list.getByTestId("day-spending").first()).toContainText(/Đã tiêu ¥/);
  await expectNoSeriousA11yViolations(page);
  if (info.project.name === "desktop") {
    await page
      .getByRole("form", { name: "Bộ lọc" })
      .getByLabel("Loại giao dịch")
      .selectOption("transfer");
    await page
      .getByRole("form", { name: "Bộ lọc" })
      .getByRole("button", { name: "Áp dụng" })
      .click();
    await expect(page).toHaveURL(/type=transfer/);
    await expect(page.getByRole("button", { name: /Gỡ bộ lọc Chuyển nội bộ/ })).toBeVisible();
  }
});

test("Giao dịch: thêm khoản chi bằng ngăn nhập nhanh", async ({ page }, info) => {
  await page.goto("/giao-dich");
  if (info.project.name === "mobile") {
    await page.getByTestId("fab-add-transaction").click();
  } else {
    await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
  }
  const sheet = page.getByTestId("transaction-sheet");
  await expect(sheet.getByRole("heading", { name: "Thêm giao dịch" })).toBeVisible();
  const amount = sheet.getByLabel("Số tiền (JPY)");
  await expect(amount).toHaveAttribute("inputmode", "numeric");
  // UI-1: ngày hiển thị dd/mm/yyyy bất kể ngôn ngữ trình duyệt.
  await expect(sheet.getByLabel("Ngày giao dịch")).toHaveValue("13/12/2026");
  // Chạm vào biểu tượng lịch phải trúng chính ô date gốc (iPhone chỉ mở bộ chọn khi chạm vào nó).
  const picker = sheet.getByTestId("date-picker");
  await picker.click({ trial: true });
  const box = (await picker.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await picker.fill("2026-12-12");
  await expect(sheet.getByLabel("Ngày giao dịch")).toHaveValue("12/12/2026");
  await picker.fill("2026-12-13");
  await amount.fill("1200");
  await sheet.getByLabel("Tài khoản").selectOption({ label: "Tiền mặt · Tiền mặt" });
  await sheet.getByLabel("Danh mục").selectOption({ label: "Ăn ngoài" });

  // Tách dòng: tổng còn lệch theo thời gian thực
  await sheet.getByRole("button", { name: "Tách thêm dòng" }).click();
  await sheet.getByLabel("Số tiền dòng 1").fill("1000");
  await expect(sheet.getByTestId("split-summary")).toContainText("Còn phải chia ¥200");
  await sheet.getByLabel("Danh mục dòng 2").selectOption({ label: "Tiện ích" });
  await sheet.getByLabel("Số tiền dòng 2").fill("200");
  await expect(sheet.getByTestId("split-summary")).toContainText("Đã chia đủ");

  await expectNoSeriousA11yViolations(page, "[data-testid=transaction-sheet]");
  await sheet.getByTestId("submit-transaction").click();
  await expect(page.getByText("Đã thêm giao dịch.")).toBeVisible();
  await expect(sheet).toBeHidden();
});

test("Thêm chi nhanh (UX #8): tài khoản chọn sẵn, chip danh mục, nhớ lần trước", async ({
  page,
}, info) => {
  await page.goto("/");
  const open = async () => {
    if (info.project.name === "mobile") await page.getByTestId("fab-add-transaction").click();
    else await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
  };
  await open();
  const sheet = page.getByTestId("transaction-sheet");
  const amount = sheet.getByLabel("Số tiền (JPY)");
  await expect(amount).toHaveAttribute("placeholder", "0");
  // Lần đầu: tài khoản đã chọn sẵn nên chỉ cần số tiền + một chạm danh mục.
  await expect(sheet.getByLabel("Tài khoản")).not.toHaveValue("");
  await amount.fill("850");
  const chips = sheet.getByRole("group", { name: "Hay dùng" });
  await chips.getByRole("button", { name: "Siêu thị" }).click();
  await expect(chips.getByRole("button", { name: "Siêu thị" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await sheet.getByLabel("Tài khoản").selectOption({ label: "PASMO · Ví/PASMO" });
  await sheet.getByTestId("submit-transaction").click();
  await expect(page.getByText("Đã thêm giao dịch.")).toBeVisible();
  await expect(sheet).toBeHidden();

  // Lần sau: nhớ tài khoản, danh mục vừa dùng đứng đầu hàng chip.
  await open();
  await expect(sheet.getByLabel("Tài khoản")).toHaveValue(
    await sheet
      .getByLabel("Tài khoản")
      .locator("option", { hasText: "PASMO" })
      .getAttribute("value")
      .then((v) => v ?? ""),
  );
  await expect(chips.getByRole("button").first()).toHaveText("Siêu thị");
  await expectNoSeriousA11yViolations(page, "[data-testid=transaction-sheet]");
});

test("Giao dịch: xóa cần xác nhận, focus vào Hủy", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Chạy một lần trên desktop");
  await page.goto("/giao-dich");
  await page
    .getByRole("button", { name: /^Thao tác với / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Xóa giao dịch" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Xóa giao dịch này?" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Hủy" })).toBeFocused();
  await dialog.getByRole("button", { name: "Xóa giao dịch" }).click();
  await expect(page.getByText("Đã xóa giao dịch.")).toBeVisible();
});
