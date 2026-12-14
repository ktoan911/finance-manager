/**
 * D18: đổi đơn vị tiền JPY → VND trong Cài đặt (chỉ đổi ký hiệu, quy đổi theo tỷ giá) và D16.2
 * confirmDetach khi sửa giao dịch có chia tiền.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

const NBSP = " ";

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  reseed();
  await loginAsOwner(page);
});
test.afterAll(() => reseed());

async function changeCurrency(page: Page, mode: "relabel" | "convert", rate?: string) {
  await page.goto("/cai-dat");
  await expect(page.getByTestId("currency-current")).toContainText("Yên Nhật (JPY)");
  await page.getByTestId("open-change-currency").click();
  const dialog = page.getByTestId("change-currency-dialog");
  await expect(dialog.getByRole("heading", { name: /JPY đến VND/ })).toBeVisible();
  // Chưa chọn cách đổi → yêu cầu chọn.
  await dialog.getByTestId("currency-preview").click();
  await expect(dialog.getByText("Chọn một cách đổi để xem trước.")).toBeVisible();
  await dialog
    .getByRole("radio", { name: mode === "relabel" ? /Chỉ đổi ký hiệu/ : /Quy đổi theo tỷ giá/ })
    .check();
  if (rate) await dialog.getByTestId("rate-input").fill(rate);
  await expectNoSeriousA11yViolations(page, "[data-testid=change-currency-dialog]");
  await dialog.getByTestId("currency-preview").click();
  const preview = dialog.getByTestId("currency-preview-panel");
  await expect(preview).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await preview.getByRole("button", { name: "Tải bản sao lưu" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^so-tien-sao-luu_.*\.json\.gz$/);
  await dialog.getByTestId("currency-continue").click();
  const confirm = dialog.getByTestId("currency-confirm");
  await expect(confirm).toHaveText(
    mode === "relabel" ? "Xác nhận chỉ đổi ký hiệu" : "Xác nhận quy đổi",
  );
  await expect(dialog.getByRole("button", { name: "Quay lại" })).toBeFocused();
  await confirm.click();
  await expect(page.getByText("Đã đổi đơn vị tiền sang Đồng Việt Nam (VND).")).toBeVisible();
  await expect(page.getByTestId("currency-current")).toContainText("Đồng Việt Nam (VND)");
  await page.getByText("Lịch sử đổi đơn vị").click();
  await expect(
    page.getByText(`JPY → VND · ${mode === "relabel" ? "Chỉ đổi ký hiệu" : "Quy đổi theo tỷ giá"}`),
  ).toBeVisible();
}

test.describe("Luồng đầy đủ trên desktop", () => {
  test.skip(({ isMobile }) => isMobile, "Các xác nhận bảng desktop chạy một lần");

  test("FIN-1: Cài đặt từ tab cũ yêu cầu tải lại sau khi quy đổi", async ({ page }) => {
    await page.goto("/cai-dat");
    const form = page.getByRole("form", { name: "Kỳ lương và ngân sách" });
    const forecastDays = form.getByLabel("Dự báo thêm sau ngày lương (ngày)");
    await expect(form.getByLabel("Tiền dự phòng (JPY)")).toBeVisible();
    await forecastDays.fill("15");

    const settingsTab = await page.context().newPage();
    try {
      await changeCurrency(settingsTab, "convert", "100");
    } finally {
      await settingsTab.close();
    }

    await form.getByRole("button", { name: "Lưu cài đặt" }).click();
    const conflict = form.getByRole("alert");
    await expect(conflict).toContainText(
      "Đơn vị tiền của sổ vừa thay đổi. Tải lại trang để nhập theo VND.",
    );
    await conflict.getByRole("button", { name: "Tải lại" }).click();
    await expect(form.getByLabel("Tiền dự phòng (VND)")).toHaveValue("3.000.000");
    await expect(forecastDays).toHaveValue("14");
  });

  test("chỉ đổi ký hiệu: Ngân sách và Quỹ mục tiêu dùng VND", async ({ page }) => {
    await changeCurrency(page, "relabel");
    await page.goto("/ngan-sach");
    const row = page.getByTestId("budget-table").getByRole("row", { name: /Ăn ngoài/ });
    await expect(row).toContainText(`36.000${NBSP}₫`);
    await expect(row).not.toContainText("¥");
    await expect(page.getByTestId("advance-summary")).toContainText(`Bù kỳ sau 4.000${NBSP}₫`);
    // Ô tiền theo VND.
    await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
    await expect(page.getByTestId("transaction-sheet").getByLabel("Số tiền (VND)")).toBeVisible();

    await page.goto("/quy-muc-tieu");
    await expect(page.getByTestId("goals-total")).toContainText("₫");
    await page.getByTestId("create-goal").click();
    const goalForm = page.getByTestId("goal-form");
    const amount = goalForm.getByLabel("Số tiền mục tiêu (VND)");
    const saveGoal = goalForm.getByRole("button", { name: "Lưu quỹ" });
    const goalName = "Quỹ du lịch VND";
    await goalForm.getByLabel("Tên quỹ").fill(goalName);
    await amount.fill("¥1.200.000");
    await saveGoal.click();
    await expect(
      goalForm.getByText("Sổ đang dùng VND. Nhập số tiền theo đơn vị này."),
    ).toBeVisible();
    await amount.fill("1.200.000đ");
    await saveGoal.click();
    await expect(goalForm).toBeHidden();

    const goalCard = page
      .getByTestId("goal-list")
      .getByRole("listitem")
      .filter({ hasText: goalName });
    await expect(goalCard).toContainText(`1.200.000${NBSP}₫`);
    const listShortcut = goalCard.getByRole("link", { name: "Tính cách gửi tiết kiệm" });
    const savingsHref = (await listShortcut.getAttribute("href"))!;
    expect(savingsHref).toMatch(/^\/tiet-kiem\/tinh-nguoc\?quy=.+$/);
    const goalId = new URL(savingsHref, "http://localhost").searchParams.get("quy")!;
    await listShortcut.click();
    await expect(page.getByLabel("Dùng mục tiêu của quỹ")).toHaveValue(goalId);
    await expect(page.getByLabel("Mục tiêu (VND)")).toHaveValue("1.200.000");

    await page.goto("/quy-muc-tieu");
    await goalCard.getByRole("link", { name: new RegExp(goalName) }).click();
    await expect(page.getByTestId("goal-progress")).toContainText(`1.200.000${NBSP}₫`);
    const detailShortcut = page.getByRole("link", { name: "Tính cách gửi tiết kiệm" });
    await expect(detailShortcut).toHaveAttribute("href", savingsHref);
    await detailShortcut.click();
    await expect(page.getByLabel("Dùng mục tiêu của quỹ")).toHaveValue(goalId);
  });

  test("quy đổi theo tỷ giá 1 JPY = 180 VND: ca bắt buộc nhân tỷ giá", async ({ page }) => {
    await changeCurrency(page, "convert", "180");
    await page.goto("/ngan-sach");
    const row = page.getByTestId("budget-table").getByRole("row", { name: /Ăn ngoài/ });
    // Hạn mức sau điều chỉnh 36.000 × 180 và đã chi 36.000 × 180.
    await expect(row).toContainText(`6.480.000${NBSP}₫`);
    // Bù kỳ sau 4.000 × 180, kỳ sau còn 26.000 × 180.
    await expect(page.getByTestId("advance-summary")).toContainText(`Bù kỳ sau 720.000${NBSP}₫`);
    await expect(page.getByTestId("advance-summary")).toContainText(`Kỳ sau còn 4.680.000${NBSP}₫`);
  });

  test("Tiết kiệm dùng ô tiền của sổ và giữ nhãn đơn vị của kịch bản cũ", async ({ page }) => {
    const name = `Tiết kiệm bằng yên ${Date.now()}`;
    await page.goto("/tiet-kiem");
    const yenInput = page.getByLabel("Số tiền ban đầu (JPY)");
    await expect(yenInput.locator("..").getByText("¥", { exact: true })).toBeVisible();
    await yenInput.fill("¥50,000");
    await yenInput.blur();
    await expect(yenInput).toHaveValue("50.000");
    await page.getByRole("button", { name: "Tính và so sánh" }).click();
    await page.getByRole("button", { name: "Lưu kịch bản" }).click();
    const dialog = page.getByTestId("save-scenario-dialog");
    await dialog.getByLabel("Tên kịch bản").fill(name);
    await dialog.getByRole("button", { name: "Lưu kịch bản" }).click();
    await expect(dialog).toBeHidden();

    const settingsTab = await page.context().newPage();
    try {
      await changeCurrency(settingsTab, "relabel");
    } finally {
      await settingsTab.close();
    }
    await page.getByRole("button", { name: "Lưu kịch bản" }).click();
    await dialog.getByLabel("Tên kịch bản").fill(`${name} từ tab cũ`);
    await dialog.getByRole("button", { name: "Lưu kịch bản" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Đơn vị tiền của sổ vừa thay đổi");
    await dialog.getByRole("button", { name: "Về Máy tính để tính lại" }).click();
    const dongInput = page.getByLabel("Số tiền ban đầu (VND)");
    await expect(dongInput.locator("..").getByText("₫", { exact: true })).toBeVisible();
    await expect(page.getByText("Nhập số nguyên đồng.", { exact: true })).toBeVisible();
    await dongInput.fill("１２３.０００ ₫");
    await dongInput.blur();
    await expect(dongInput).toHaveValue("123.000");
    await page.getByRole("button", { name: "Tính và so sánh" }).click();
    await expect(page.getByTestId("kpi-final")).toContainText("₫");

    await page.getByRole("link", { name: "Tính ngược" }).click();
    const target = page.getByLabel("Mục tiêu (VND)");
    await target.fill("999.000đ");
    await target.blur();
    await expect(target).toHaveValue("999.000");

    await page.getByRole("link", { name: "Đã lưu" }).click();
    const scenario = page.getByTestId("scenario-item").filter({ hasText: name });
    await expect(scenario.getByTestId("currency-badge")).toHaveText("Lưu theo ¥");
  });

  test("D16.2: bỏ dòng tách có chia tiền → liệt kê liên kết rồi gửi lại với confirmDetach", async ({
    page,
  }) => {
    await page.goto("/giao-dich?range=custom&from=2026-12-13&to=2026-12-13");
    const row = page
      .getByTestId("transactions-table")
      .getByRole("row")
      .filter({ hasText: "Nhà hàng nhóm bạn" })
      .filter({ hasText: "−¥6.000" });
    await row.getByRole("button", { name: /^Thao tác với / }).click();
    await page.getByRole("menuitem", { name: "Sửa giao dịch" }).click();
    const sheet = page.getByTestId("transaction-sheet");
    await sheet.getByRole("button", { name: "Tách thêm dòng" }).click();
    await sheet.getByLabel("Danh mục dòng 2").selectOption({ label: "Ăn ngoài" });
    await sheet.getByLabel("Số tiền dòng 2").fill("6000");
    await sheet.getByRole("button", { name: "Xóa dòng 1" }).click();
    await sheet.getByTestId("submit-transaction").click();
    const dialog = page.getByRole("alertdialog", { name: "Gỡ liên kết khi lưu?" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("detach-list").getByRole("listitem").first()).toBeVisible();
    await expectNoSeriousA11yViolations(page, "[role=alertdialog]");
    await dialog.getByRole("button", { name: "Gỡ liên kết và lưu" }).click();
    await expect(page.getByText("Đã lưu thay đổi giao dịch.")).toBeVisible();
    await expect(sheet).toBeHidden();
  });
});
test("mobile: hành động xem trước nằm trong khung và KPI VND giữ số đầy đủ", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Kiểm tra bố cục mobile");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/cai-dat");
  await page.getByTestId("open-change-currency").click();
  const dialog = page.getByTestId("change-currency-dialog");
  await dialog.getByRole("radio", { name: /Quy đổi theo tỷ giá/ }).check();
  await dialog.getByTestId("rate-input").fill("180");
  await dialog.getByTestId("currency-preview").click();
  await dialog.getByText("Xem số bản ghi theo nhóm").click();
  await dialog.getByRole("button", { name: "Xem cách làm tròn" }).click();
  await expect(dialog.getByTestId("currency-continue")).toBeInViewport();
  await dialog.getByTestId("currency-continue").click();
  await dialog.getByTestId("currency-confirm").click();
  await expect(page.getByTestId("currency-current")).toContainText("VND");
  // D31: Tổng quan đã gộp; số dư hiện tại và "Thấp nhất" nằm ở Dòng tiền.
  await page.goto("/dong-tien");
  const balance = page.getByTestId("cf-balance");
  await expect(balance).toContainText("₫");
  const fits = await balance.evaluate((card) => {
    const value = card.querySelector("dd.num")!;
    return value.getBoundingClientRect().right <= card.getBoundingClientRect().right;
  });
  expect(fits).toBe(true);
  await expect(page.getByText(/^Thấp nhất .* · .*₫/)).toBeVisible();
});
