import { expect, test, type Page } from "@playwright/test";
import { collectConsoleErrors, expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";

/**
 * Máy tính lãi tiết kiệm (savings-spec, D15/D15a). Chỉ mô phỏng: không ghi giao dịch.
 * Bảng `savings_*` không nằm trong reset fixture nên mỗi dự án dùng tên riêng.
 */
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

async function setField(page: Page, label: string | RegExp, value: string) {
  const input = page.getByLabel(label, { exact: typeof label === "string" });
  await input.fill(value);
  await input.blur();
}

async function calculate(page: Page) {
  await page.getByRole("button", { name: "Tính và so sánh" }).click();
  await expect(page).toHaveURL(/\/tiet-kiem\/so-sanh$/);
  await expect(page.getByTestId("compare-heading")).toBeVisible();
}

test("điều hướng tới Tiết kiệm và so sánh bốn chiến lược", async ({ page }, info) => {
  await page.goto("/");
  // Chờ hydrate xong trước khi mở sheet "Thêm" (tránh lệch thuộc tính aria-hidden của trang Tổng quan).
  await page.waitForLoadState("networkidle");
  if (info.project.name === "mobile") {
    await page.getByRole("button", { name: /Mở thêm mục/ }).click();
    await page.getByRole("link", { name: "Tiết kiệm" }).click();
  } else {
    await page
      .getByRole("navigation", { name: "Điều hướng chính" })
      .getByRole("link", { name: "Tiết kiệm" })
      .click();
  }
  await expect(page).toHaveURL(/\/tiet-kiem$/);
  const errors = collectConsoleErrors(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Tiết kiệm · Máy tính" })).toBeVisible();
  // Mặc định: ¥100.000 ban đầu + 12 lần ¥25.000 = ¥400.000.
  await expect(page.getByTestId("schedule-preview")).toContainText("12 lần góp · Gốc ¥400.000");
  await expectNoSeriousA11yViolations(page);

  await calculate(page);
  await expect(page.getByTestId("compare-scope")).toContainText("Cùng 12 lần góp · Gốc ¥400.000");
  await expect(page.getByTestId("kpi-final")).toContainText("¥");
  // Gửi một lần dùng gốc khác → mốc tham chiếu.
  if (info.project.name === "desktop") {
    const table = page.getByTestId("strategy-table");
    await expect(table.getByRole("row", { name: /Mở từng sổ/ })).toBeVisible();
    await expect(table.getByRole("row", { name: /Gửi một lần.*Mốc tham chiếu/ })).toBeVisible();
  } else {
    await expect(page.getByTestId("strategy-cards").getByText("Mốc tham chiếu")).toBeVisible();
  }
  // Gợi ý luôn có "Vì sao có gợi ý này?" (G14 thuế với hồ sơ Nhật).
  const g14 = page.getByTestId("suggestion-G14");
  await expect(g14).toContainText("Thuế ước tính");
  await g14.getByRole("button", { name: "Vì sao có gợi ý này?" }).click();
  await expect(g14).toContainText("Thuế quốc gia (15,315 %)");
  // Bảng số liệu thay thế biểu đồ.
  await page.getByRole("button", { name: "Xem bảng số liệu" }).click();
  await expect(page.getByTestId("savings-month-table")).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors.filter((e) => !/Download the React DevTools/.test(e))).toEqual([]);
});

test("chọn lịch góp riêng và tính cả khoản đúng ngày kết thúc", async ({ page }) => {
  await page.goto("/tiet-kiem");
  await setField(page, "Ngày gửi ban đầu", "13/01/2027");
  await setField(page, "Ngày góp lần đầu", "13/01/2027");
  await setField(page, "Ngày góp hằng tháng", "31");
  await page.getByLabel("Tính tới", { exact: true }).selectOption("date");
  await setField(page, "Ngày muốn có tiền", "31/03/2027");
  const preview = page.getByTestId("schedule-preview");
  await expect(preview).toContainText("3 lần góp · Gốc ¥175.000");
  await preview.getByText("Xem từng khoản góp").click();
  await expect(preview).toContainText("28/02/2027 · Góp lần 2");
  await expect(preview).toContainText("31/03/2027 · Góp lần 3");
  await calculate(page);
  await expect(page.getByTestId("compare-scope")).toContainText("Cùng 3 lần góp · Gốc ¥175.000");
});

test("cảnh báo thiếu tiền dẫn tới phương án đủ tiền rút", async ({ page, isMobile }) => {
  await page.goto("/tiet-kiem");
  await page.getByRole("button", { name: "Nhu cầu rút tiền (không bắt buộc)" }).click();
  await setField(page, "Ngày cần tiền", "13/06/2027");
  await setField(page, "Số tiền cần rút (JPY)", "200000");
  await calculate(page);
  const liquidity = page.getByTestId("kpi-withdrawable");
  await expect(liquidity).toContainText("Rút được không mất lãi vào 13/06/2027");
  const warning = page.getByTestId("suggestion-G03");
  await warning.getByRole("link", { name: "Xem phương án đủ ¥200.000" }).click();
  await expect(page).toHaveURL(isMobile ? /#the-ordinary_only$/ : /#so-sanh-ordinary_only$/);
});

test("nhập sai: báo tại trường; lãi 0% cho tổng cuối bằng gốc (G12)", async ({ page }) => {
  await page.goto("/tiet-kiem");
  await setField(page, "Lãi suất năm (%)", "0,1234");
  await page.getByRole("button", { name: "Tính và so sánh" }).click();
  await expect(
    page.getByText("Nhập lãi suất từ 0% trở lên, tối đa ba chữ số sau dấu phẩy."),
  ).toBeVisible();
  await expect(page.getByLabel("Lãi suất năm (%)")).toBeFocused();

  await setField(page, "Lãi suất năm (%)", "0");
  await setField(page, "Lãi không kỳ hạn (%)", "0");
  await calculate(page);
  await expect(page.getByTestId("kpi-final")).toContainText("¥400.000");
  await expect(page.getByTestId("suggestion-G12")).toContainText(
    "Lãi suất 0%. Tổng cuối bằng tổng tiền góp.",
  );
});

test("tính ngược: 0%, mục tiêu ¥400.000 với ¥100.000 ban đầu cần ¥25.000/tháng", async ({
  page,
}) => {
  await page.goto("/tiet-kiem");
  await setField(page, "Lãi suất năm (%)", "0");
  await setField(page, "Lãi không kỳ hạn (%)", "0");
  await page.getByRole("link", { name: "Tính ngược" }).click();
  await expect(page).toHaveURL(/\/tiet-kiem\/tinh-nguoc$/);
  await setField(page, "Mục tiêu (JPY)", "400000");
  await setField(page, "Hạn mục tiêu (tháng)", "12");
  await page.getByRole("button", { name: "Tính mức góp" }).click();
  const row = page.getByTestId("solve-separate_books");
  await expect(row).toContainText("Cần ¥25.000/tháng với 12 lần góp.");
  await row.getByText("Xem cách kiểm lại").click();
  await expect(row).toContainText("Góp ¥24.999/tháng chỉ đạt ¥399.988");

  await page.getByRole("button", { name: "Cần bao lâu" }).click();
  await expect(page).toHaveURL(/che-do=thoi-gian/);
  await setField(page, "Mức góp mỗi tháng (JPY)", "25000");
  await page.getByRole("button", { name: "Tính thời gian" }).click();
  await expect(page.getByTestId("solve-ordinary_only")).toContainText("Đạt mục tiêu sau 12 tháng");
  await expectNoSeriousA11yViolations(page);
  await page.getByRole("button", { name: "Xem số rút được vào ngày cần" }).click();
  await expect(page).toHaveURL(/\/tiet-kiem\/so-sanh#so-rut-duoc$/);
  await expect(page.getByTestId("kpi-withdrawable")).toBeVisible();
});

test("bảng lãi: trùng kỳ hạn báo lỗi, lưu rồi dùng trong Máy tính", async ({ page }, info) => {
  const product = `Định kỳ ${info.project.name}`;
  await page.goto("/tiet-kiem/lai-suat");
  await page.getByRole("button", { name: "Thêm bảng lãi" }).first().click();
  const dialog = page.getByTestId("rate-table-editor");
  await dialog.getByLabel("Tổ chức").fill("Ngân hàng A");
  await dialog.getByLabel("Tên sản phẩm").fill(product);
  await dialog.getByLabel("Lãi không kỳ hạn (%)").fill("0,1");
  await dialog.getByLabel("Kỳ hạn dòng 1 (tháng)").fill("3");
  await dialog.getByLabel("Lãi suất dòng 1 (%)").fill("0,3");
  await dialog.getByRole("button", { name: "Thêm kỳ hạn" }).click();
  await dialog.getByLabel("Kỳ hạn dòng 2 (tháng)").fill("3");
  await dialog.getByLabel("Lãi suất dòng 2 (%)").fill("0,4");
  await dialog.getByRole("button", { name: "Lưu bảng lãi" }).click();
  await expect(dialog.getByText("Kỳ hạn này đã có trong bảng.", { exact: false })).toBeVisible();
  await dialog.getByLabel("Kỳ hạn dòng 2 (tháng)").fill("12");
  await dialog.getByRole("button", { name: "Lưu bảng lãi" }).click();
  await expect(dialog).toBeHidden();
  await page.getByLabel("Tổ chức · sản phẩm").selectOption({ label: `Ngân hàng A · ${product}` });
  const table = page.getByTestId("rate-table");
  await expect(table).toContainText("0,300%/năm");
  await expectNoSeriousA11yViolations(page);
  await page.getByRole("button", { name: "Dùng bảng lãi này" }).click();
  await expect(page).toHaveURL(/\/tiet-kiem$/);
  await expect(page.getByLabel("Lãi suất năm (%)")).toHaveValue("0,3");
  await expect(page.getByText(`Ngân hàng A · ${product}`, { exact: false })).toBeVisible();
});

test("lưu kịch bản, mở lại, lịch đáo hạn và nhắc; xóa kịch bản", async ({ page }, info) => {
  const name = `Du lịch ${info.project.name} ${Date.now()}`;
  await page.goto("/tiet-kiem");
  await calculate(page);
  await page.getByRole("button", { name: "Lưu kịch bản" }).click();
  const dialog = page.getByTestId("save-scenario-dialog");
  await dialog.getByLabel("Tên kịch bản").fill(name);
  await dialog.getByRole("button", { name: "Lưu kịch bản" }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole("link", { name: "Đã lưu" }).click();
  const item = page.getByTestId("scenario-item").filter({ hasText: name });
  await expect(item).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await item.getByRole("link", { name: "Mở kết quả cũ" }).click();
  await expect(page.getByText(`Kịch bản ${name}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sao chép để thử" })).toBeVisible();

  await page.goto("/tiet-kiem/da-luu");
  await page
    .getByTestId("scenario-item")
    .filter({ hasText: name })
    .getByRole("link", { name: "Đáo hạn" })
    .click();
  await expect(page).toHaveURL(/dao-han\?kich-ban=/);
  await expect(page.getByTestId("maturity-month")).toBeVisible();
  const list = page.getByTestId("maturity-list");
  await expect(list).toBeVisible();
  await list.getByRole("button", { name: "Nhắc trước đáo hạn" }).first().click();
  await page.getByRole("button", { name: "Lưu nhắc" }).click();
  await expect(list.getByText(/Nhắc vào \d{2}\/\d{2}\/\d{4}/).first()).toBeVisible();
  await expectNoSeriousA11yViolations(page);

  await page.goto("/tiet-kiem/da-luu");
  const again = page.getByTestId("scenario-item").filter({ hasText: name });
  await again.getByRole("button", { name: "Xóa kịch bản" }).click();
  await expect(page.getByText("1 lời nhắc đáo hạn gắn với bản này cũng sẽ bị xóa.")).toBeVisible();
  await page.getByRole("button", { name: "Xóa kịch bản" }).last().click();
  await expect(page.getByTestId("scenario-item").filter({ hasText: name })).toHaveCount(0);
});

test("trạng thái trống: So sánh và Đáo hạn chưa có kết quả", async ({ page }) => {
  await page.goto("/tiet-kiem/so-sanh");
  await expect(
    page.getByText("Chưa có kết quả. Nhập số tiền và lãi suất để bắt đầu."),
  ).toBeVisible();
  await page.goto("/tiet-kiem/dao-han");
  await expect(page.getByText("Chưa có lịch đáo hạn")).toBeVisible();
  await expectNoSeriousA11yViolations(page);
});
