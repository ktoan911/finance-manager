import { expect, test } from "@playwright/test";
import { collectConsoleErrors } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";
import { a11y } from "./helpers/wave3";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

const noisy = (errors: string[]) => errors.filter((e) => !/DevTools/.test(e));

test("Đối soát: nhập số dư sao kê, thấy chênh lệch và ghi nhận cần xem lại", async ({
  page,
}, info) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/tai-khoan/acc_bank/doi-soat");
  await expect(page.getByRole("heading", { level: 1, name: "Đối soát" })).toBeVisible();
  await expect(page.getByTestId("reconcile-kpis")).toContainText("Nhập số dư sao kê để so sánh.");
  await a11y(page);
  // Khoảng ngược → lỗi sát trường
  await page.getByLabel("Từ ngày").fill("10/12/2026");
  await page.getByLabel("Đến ngày").fill("01/12/2026");
  await page.getByRole("button", { name: "So sánh" }).click();
  await expect(page.getByText("Ngày kết thúc phải từ ngày bắt đầu trở đi.")).toBeVisible();
  await page.getByLabel("Từ ngày").fill("25/11/2026");
  await page.getByLabel("Đến ngày").fill("13/12/2026");
  await page.getByLabel("Số dư cuối sao kê").fill("1");
  await page.getByRole("button", { name: "So sánh" }).click();
  await expect(page).toHaveURL(/statement=1/);
  await expect(page.getByTestId("reconcile-kpis")).toContainText("Số dư cuối kỳ chênh");
  // UI3-1: khoảng đang xem còn chênh → không được báo "Đã đối soát" (bản ghi cũ nằm ở Lịch sử).
  await expect(page.getByTestId("reconcile-status")).toContainText("Cần xem lại");
  await expect(page.getByTestId("reconcile-status")).not.toContainText("Đã đối soát");
  await expect(page.getByText("Chưa có sao kê theo ngày để tìm dòng chênh.")).toBeVisible();
  const days =
    info.project.name === "mobile"
      ? page.getByTestId("reconcile-days-list")
      : page.getByTestId("reconcile-days");
  await expect(days).toBeVisible();
  await a11y(page);
  if (info.project.name === "desktop") {
    await page.getByTestId("reconcile-save").click();
    const dialog = page.getByRole("alertdialog", { name: "Lưu trạng thái cần xem lại?" });
    await dialog.getByRole("button", { name: "Lưu để xem lại" }).click();
    await expect(dialog.getByText("Nhập ghi chú cho khoản chênh.")).toBeVisible();
    await dialog.getByLabel("Ghi chú đối soát").fill("Chờ sao kê bổ sung");
    await dialog.getByRole("button", { name: "Lưu để xem lại" }).click();
    await expect(page.getByText("Đã lưu ghi chú cần xem lại.")).toBeVisible();
  }
  expect(noisy(errors)).toEqual([]);
});

test("Tài khoản và Giao dịch có lối vào Đợt 3", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Desktop");
  await page.goto("/tai-khoan");
  await page.getByRole("button", { name: "Thao tác với Ngân hàng chính" }).click();
  await page.getByRole("menuitem", { name: "Đối soát" }).click();
  await expect(page).toHaveURL(/\/tai-khoan\/acc_bank\/doi-soat/);
  await page.goto("/giao-dich");
  await expect(page.getByRole("link", { name: "Nhập CSV" })).toHaveAttribute(
    "href",
    "/giao-dich/nhap",
  );
  await page.getByTestId("export-open").click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toContainText("giao dịch");
  await dialog.getByLabel("UTF-8", { exact: true }).check();
  await expect(dialog.getByTestId("export-download")).toHaveAttribute(
    "href",
    /\/api\/export\/transactions\.csv\?.*range=.*enc=utf-8$/,
  );
  const res = await page.request.get(
    (await dialog.getByTestId("export-download").getAttribute("href"))!,
  );
  expect(res.status()).toBe(200);
  expect(res.headers()["content-disposition"]).toContain("attachment");
  await a11y(page, "[data-testid=export-dialog]");
});

test("Chi hộ: số còn cần nhận theo người và chi tiết khoản chia", async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/nguoi");
  await expect(page.getByTestId("people-list")).toContainText("An");
  await a11y(page);
  await page.goto("/nguoi?giao-dich=tx_w3b_dinner");
  await expect(page.getByTestId("participants-table")).toContainText("Bình");
  await expect(page.getByTestId("my-net-cost")).toContainText("¥");
  await a11y(page);
  await page.getByRole("button", { name: "Chia tiền" }).click();
  const dialog = page.getByTestId("cost-share-dialog");
  await expect(dialog.getByTestId("cost-share-summary")).toContainText("Tổng tiền được chia");
  await a11y(page, "[data-testid=cost-share-dialog]");
  await dialog.getByRole("button", { name: "Xem trước" }).click();
  await expect(dialog.getByTestId("cost-share-preview")).toContainText("Lưu cách chia");
  expect(noisy(errors)).toEqual([]);
});

test("Quy tắc gợi ý: thử tên, đổi thứ tự bằng bàn phím", async ({ page }, info) => {
  await page.goto("/cai-dat/quy-tac");
  await expect(page.getByTestId("rules-list")).toContainText("Siêu thị");
  await a11y(page);
  const tester = page.getByRole("form", { name: "Thử quy tắc" });
  await tester.getByLabel("Tên giao dịch").fill("PASMO チャージ");
  await tester.getByRole("button", { name: "Thử", exact: true }).click();
  await expect(page.getByTestId("rule-test-result")).toContainText("Quy tắc");
  if (info.project.name === "desktop") {
    const down = page.getByRole("button", { name: /^Xuống: / }).first();
    await down.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /^Xuống: / }).nth(1)).toBeFocused();
    await page.getByRole("button", { name: "Thêm quy tắc" }).first().click();
    await page.getByRole("button", { name: "Lưu quy tắc" }).click();
    await expect(page.getByText("Nhập tên và cụm chữ cho quy tắc.").first()).toBeVisible();
    await page.getByLabel("Gợi ý thành").selectOption("transfer");
    await page.getByRole("button", { name: "Lưu quy tắc" }).click();
    await expect(page.getByText("Chọn tài khoản đối ứng.")).toBeVisible();
  }
});

test("Cảnh báo theo ngưỡng: danh sách, mức hiện tại, kiểm ngưỡng sai", async ({ page }) => {
  await page.goto("/cai-dat/canh-bao");
  await expect(page.getByTestId("alerts-list")).toContainText("Ăn ngoài");
  await a11y(page);
  await page.getByRole("button", { name: "Thêm cảnh báo" }).click();
  await page.getByLabel("Ngưỡng (%)").fill("0");
  await page.getByRole("button", { name: "Lưu cảnh báo" }).click();
  await expect(page.getByText("Chọn danh mục đang dùng.")).toBeVisible();
  await expect(page.getByText("Nhập ngưỡng lớn hơn 0.")).toBeVisible();
});

test("Sao lưu: tệp hỏng, phiên bản chưa hỗ trợ, xem trước và xác nhận ghi đè", async ({
  page,
}, info) => {
  test.skip(info.project.name === "mobile", "Desktop (thao tác ghi đè toàn bộ)");
  await page.goto("/cai-dat/sao-luu");
  await a11y(page);
  const input = page.getByTestId("restore-file-input");
  await input.setInputFiles({
    name: "hong.json",
    mimeType: "application/json",
    buffer: Buffer.from("{oops"),
  });
  await expect(page.getByText("Không đọc được tệp JSON.")).toBeVisible();

  const backup = await page.request.get("/api/backup");
  expect(backup.status()).toBe(200);
  const json = (await backup.json()) as { schemaVersion: number };
  await input.setInputFiles({
    name: "moi-qua.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...json, schemaVersion: 99 })),
  });
  await expect(page.getByText(/Phiên bản tệp 99 chưa được hỗ trợ/).first()).toBeVisible();
  await expect(page.getByTestId("restore-continue")).toBeDisabled();

  await input.setInputFiles({
    name: "ban-sao.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(json)),
  });
  await expect(page.getByTestId("restore-table")).toContainText("Giao dịch");
  await page.getByTestId("restore-continue").click();
  const dialog = page.getByRole("alertdialog", { name: "Thay thế dữ liệu tài chính hiện tại?" });
  await expect(dialog.getByRole("button", { name: "Quay lại" })).toBeFocused();
  await a11y(page, '[role="alertdialog"]');
  await dialog.getByRole("button", { name: "Xác nhận khôi phục" }).click();
  await expect(page.getByTestId("restore-result")).toContainText("Đã khôi phục");
});

test("Cài đặt có lối vào quy tắc, cảnh báo, sao lưu; Tổng quan hiện cảnh báo", async ({ page }) => {
  await page.goto("/cai-dat");
  await expect(page.getByRole("link", { name: /Sao lưu và khôi phục/ })).toBeVisible();
  await page.goto("/");
  await expect(page.getByTestId("alerts-banner")).toBeVisible();
});
