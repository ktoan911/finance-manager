import { expect, test, type Page } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

/**
 * Ảnh chụp tài liệu (dữ liệu fixture hư cấu, "hôm nay" cố định 13/12/2026).
 * Chạy: `SCREENSHOTS=1 pnpm test:e2e --grep @screenshots` → docs/screenshots/{trang}-{desktop|mobile}.png
 * Desktop chụp cả trang ở khung 1440×900; mobile chụp đúng khung 390×844.
 */
test.skip(!process.env.SCREENSHOTS, "Đặt SCREENSHOTS=1 để chụp ảnh tài liệu");

async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  const project = test.info().project.name;
  // Ẩn chỉ báo dev của Next để ảnh sạch.
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `docs/screenshots/${name}-${project}.png`,
    fullPage: opts.fullPage ?? project === "desktop",
    animations: "disabled",
  });
}

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("@screenshots Tổng quan", async ({ page }) => {
  await page.goto("/tong-quan");
  await expect(page.getByTestId("advance-summary")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "tong-quan");
});

test("@screenshots Giao dịch", async ({ page }) => {
  await page.goto("/giao-dich");
  await page.waitForLoadState("networkidle");
  await shot(page, "giao-dich");
});

test("@screenshots Thêm giao dịch", async ({ page }, info) => {
  await page.goto("/giao-dich");
  await page.waitForLoadState("networkidle");
  if (info.project.name === "mobile") await page.getByTestId("fab-add-transaction").click();
  else await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
  const sheet = page.getByTestId("transaction-sheet");
  await sheet.getByLabel("Số tiền (JPY)").fill("1200");
  await sheet.getByLabel("Tài khoản").selectOption({ label: "Tiền mặt · Tiền mặt" });
  await sheet.getByLabel("Cửa hàng (không bắt buộc)").fill("Quán cơm A");
  await sheet.getByLabel("Danh mục").selectOption({ label: "Ăn ngoài" });
  await sheet.getByRole("button", { name: "Tách thêm dòng" }).click();
  await sheet.getByLabel("Số tiền dòng 1").fill("1000");
  await sheet.getByLabel("Danh mục dòng 2").selectOption({ label: "Tiện ích" });
  await sheet.getByLabel("Ghi chú (không bắt buộc)").focus();
  await shot(page, "them-giao-dich", { fullPage: false });
});

test("@screenshots Ngân sách", async ({ page }) => {
  await page.goto("/ngan-sach");
  await page.waitForLoadState("networkidle");
  await shot(page, "ngan-sach");
});

test("@screenshots Ứng kỳ sau", async ({ page }) => {
  await page.goto("/ngan-sach");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("open-advance").click();
  const dialog = page.getByTestId("advance-budget-dialog");
  await dialog.getByLabel("Danh mục nguồn").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Danh mục nhận").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Số tiền (JPY)").fill("4000");
  await dialog.getByLabel("Lý do").fill("Bù phần chi ăn ngoài");
  await dialog.getByTestId("advance-preview").click();
  await expect(dialog.getByTestId("advance-confirm")).toBeVisible();
  await shot(page, "ung-ky-sau", { fullPage: false });
});

test("@screenshots Dòng tiền", async ({ page }) => {
  await page.goto("/dong-tien");
  await page.waitForLoadState("networkidle");
  await shot(page, "dong-tien");
});

test("@screenshots Chào mừng", async ({ page }) => {
  await page.goto("/chao-mung");
  await page.getByTestId("start-setup").click();
  await page.getByTestId("setup-next").click();
  await page.getByLabel("Số dư đầu (JPY)").fill("85000");
  await page.getByRole("button", { name: "Thêm tài khoản" }).click();
  await page.getByLabel("Tên tài khoản").nth(1).fill("PASMO");
  await page.getByLabel("Loại tài khoản").nth(1).selectOption({ label: "Ví/PASMO" });
  await page.getByLabel("Số dư đầu (JPY)").nth(1).fill("5000");
  await shot(page, "chao-mung");
});

test("@screenshots Ứng kỳ sau làm kỳ nguồn thiếu", async ({ page }) => {
  await page.goto("/ngan-sach");
  await page.waitForLoadState("networkidle");
  await page.getByTestId("open-advance").click();
  const dialog = page.getByTestId("advance-budget-dialog");
  await dialog.getByLabel("Danh mục nguồn").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Danh mục nhận").selectOption({ label: "Ăn ngoài" });
  await dialog.getByLabel("Số tiền (JPY)").fill("30000");
  await dialog.getByLabel("Lý do").fill("Bù phần chi ăn ngoài");
  await dialog.getByTestId("advance-preview").click();
  await expect(dialog.getByRole("heading", { name: "Kỳ nguồn sẽ thiếu ngân sách" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Vẫn ứng ¥30.000" })).toBeVisible();
  await shot(page, "ung-ky-sau-thieu", { fullPage: false });
});

test("@screenshots Ngân sách có danh mục vượt", async ({ page }) => {
  // Đảo khoản ứng ¥4.000 và chuyển ¥2.000 bằng action thật → Ăn ngoài vượt hạn mức (chữ + số).
  await page.goto("/ngan-sach");
  await page.waitForLoadState("networkidle");
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Lịch sử" }).click();
    const history = page.getByTestId("history-dialog");
    await history.getByRole("button", { name: "Đảo khoản" }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Xác nhận đảo" }).click();
    await expect(page.getByText("Đã đảo khoản phân bổ.").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.reload();
  }
  await expect(
    page
      .getByText(/^Vượt ¥/)
      .filter({ visible: true })
      .first(),
  ).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "ngan-sach-vuot");
});

test("@screenshots Kỳ thiếu dữ liệu", async ({ page }) => {
  await page.goto("/?range=payPeriod&anchor=2025-06-01");
  await expect(page.getByTestId("no-data-notice")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "tong-quan-thieu-du-lieu");
});

test("@screenshots Kỳ đã chốt có thay đổi", async ({ page }, info) => {
  // Chạy cuối cùng: chốt kỳ trước rồi thêm một khoản có ngày trong kỳ đó.
  await page.goto("/ngan-sach?range=payPeriod&anchor=2026-10-25");
  {
    await page.getByRole("button", { name: "Chốt kỳ" }).first().click();
    const dialog = page.getByRole("dialog", { name: /Chốt kỳ 25\/10–24\/11/ });
    await dialog.getByRole("button", { name: /Xác nhận chốt kỳ|Tiếp tục chốt/ }).click();
    await expect(page.getByText("Đã chốt kỳ 25/10–24/11.")).toBeVisible();
    if (info.project.name === "mobile") await page.getByTestId("fab-add-transaction").click();
    else await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
    const sheet = page.getByTestId("transaction-sheet");
    await sheet.getByLabel("Số tiền (JPY)").fill("500");
    await sheet.getByLabel("Ngày giao dịch").fill("10/11/2026");
    await sheet.getByLabel("Tài khoản").selectOption({ label: "Tiền mặt · Tiền mặt" });
    await sheet.getByLabel("Danh mục").selectOption({ label: "Ăn ngoài" });
    await sheet.getByTestId("submit-transaction").click();
    await expect(sheet).toBeHidden();
    await page.goto("/ngan-sach?range=payPeriod&anchor=2026-10-25");
  }
  await expect(page.getByTestId("closed-snapshot")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "ngan-sach-da-chot");
});

// --- D18: đơn vị tiền (chạy cuối vì đổi dữ liệu; nạp lại seed trước và sau) -------------------
test.describe("@screenshots đơn vị tiền", () => {
  test.beforeEach(() => reseed());
  test.afterAll(() => reseed());

  test("@screenshots currency chào mừng", async ({ page }) => {
    await page.goto("/chao-mung");
    await page.getByTestId("start-setup").click();
    await page.getByRole("radio", { name: /Đồng Việt Nam \(VND\)/ }).check();
    await shot(page, "currency-chao-mung");
  });

  test("@screenshots currency đổi đơn vị", async ({ page }) => {
    await page.goto("/cai-dat");
    await page.getByTestId("open-change-currency").click();
    const dialog = page.getByTestId("change-currency-dialog");
    await dialog.getByRole("radio", { name: /Quy đổi theo tỷ giá/ }).check();
    await dialog.getByTestId("rate-input").fill("180");
    await shot(page, "currency-doi-don-vi", { fullPage: false });
    await dialog.getByTestId("currency-preview").click();
    await expect(dialog.getByTestId("currency-preview-panel")).toBeVisible();
    await dialog.getByText("Xem số bản ghi theo nhóm").click();
    await shot(page, "currency-xem-truoc", { fullPage: false });
    await dialog.getByTestId("currency-continue").click();
    await expect(dialog.getByTestId("currency-confirm")).toBeVisible();
    await shot(page, "currency-xac-nhan", { fullPage: false });
    await dialog.getByTestId("currency-confirm").click();
    await expect(page.getByText(/Đã đổi đơn vị tiền sang/)).toBeVisible();
    await page.goto("/tong-quan");
    await expect(page.getByTestId("advance-summary")).toBeVisible();
    await page.waitForLoadState("networkidle");
    await shot(page, "currency-tong-quan");
    await page.goto("/ngan-sach");
    await page.waitForLoadState("networkidle");
    await shot(page, "currency-ngan-sach");
  });
});
