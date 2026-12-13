import { expect, test, type Page } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * Ảnh chụp Đợt 3 (dữ liệu seed hư cấu, "hôm nay" 13/12/2026):
 * `SCREENSHOTS=1 pnpm exec playwright test -c playwright.w3.config.ts --grep @screenshots`
 * → docs/screenshots/w3-{màn}-{desktop|mobile}.png
 */
test.skip(!process.env.SCREENSHOTS, "Đặt SCREENSHOTS=1 để chụp ảnh tài liệu");
test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

async function shot(page: Page, name: string, fullPage?: boolean) {
  const project = test.info().project.name;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `docs/screenshots/w3-${name}-${project}.png`,
    fullPage: fullPage ?? project === "desktop",
    animations: "disabled",
  });
}

test("@screenshots Báo cáo", async ({ page }) => {
  await page.goto("/bao-cao");
  await expect(page.getByTestId("report-kpis")).toBeVisible();
  await shot(page, "bao-cao");
  await page.goto("/bao-cao?measure=wallet&cmp=avg&by=merchant");
  await expect(page.getByTestId("wallet-flows")).toBeVisible();
  await shot(page, "bao-cao-vi");
  await page.goto("/bao-cao?range=month&anchor=2025-01-01");
  await shot(page, "bao-cao-trong", false);
});

test("@screenshots Nhập CSV", async ({ page }) => {
  await page.goto("/giao-dich/nhap");
  await page.getByTestId("import-file-input").setInputFiles("tests/fixtures/csv/bank-sjis.csv");
  await expect(page.getByTestId("import-file-summary")).toBeVisible();
  await shot(page, "nhap-chon-tep");
  await page.getByTestId("import-next").click();
  await expect(page.getByTestId("mapping-table")).toBeVisible();
  await shot(page, "nhap-anh-xa");
  await page.getByTestId("import-next").click();
  await expect(page.getByTestId("import-check")).toBeVisible();
  await shot(page, "nhap-kiem-tra");
});

test("@screenshots Đối soát", async ({ page }) => {
  await page.goto("/tai-khoan/acc_bank/doi-soat?from=2026-11-25&to=2026-12-13&statement=1");
  await expect(page.getByTestId("reconcile-kpis")).toBeVisible();
  await shot(page, "doi-soat");
});

test("@screenshots Chi hộ và chia tiền", async ({ page }) => {
  await page.goto("/nguoi");
  await expect(page.getByTestId("people-list")).toBeVisible();
  await shot(page, "nguoi");
  await page.goto("/nguoi?giao-dich=tx_w3b_dinner");
  await expect(page.getByTestId("participants-table")).toBeVisible();
  await shot(page, "chia-tien");
  await page.getByRole("button", { name: "Chia tiền" }).click();
  await expect(page.getByTestId("cost-share-summary")).toBeVisible();
  await shot(page, "chia-tien-form", false);
});

test("@screenshots Quy tắc và cảnh báo", async ({ page }) => {
  await page.goto("/cai-dat/quy-tac");
  await expect(page.getByTestId("rules-list")).toBeVisible();
  await shot(page, "quy-tac");
  await page.goto("/cai-dat/canh-bao");
  await expect(page.getByTestId("alerts-list")).toBeVisible();
  await shot(page, "canh-bao");
});

test("@screenshots Sao lưu và xuất CSV", async ({ page }) => {
  await page.goto("/cai-dat/sao-luu");
  const backup = await page.request.get("/api/backup");
  const json = (await backup.json()) as Record<string, unknown>;
  await page.getByTestId("restore-file-input").setInputFiles({
    name: "ban-sao.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(json)),
  });
  await expect(page.getByTestId("restore-table")).toBeVisible();
  await shot(page, "sao-luu");
  await page.getByTestId("restore-continue").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await shot(page, "khoi-phuc-xac-nhan", false);
  await page.goto("/giao-dich");
  await page.getByTestId("export-open").click();
  await expect(page.getByTestId("export-dialog")).toBeVisible();
  await shot(page, "xuat-csv", false);
});

test("@screenshots Nhập CSV: nghi trùng, xác nhận, kết quả", async ({ page }) => {
  await page.goto("/giao-dich/nhap");
  await page.getByTestId("import-file-input").setInputFiles("e2e/fixtures/w3-sao-ke.csv");
  await expect(page.getByTestId("import-file-summary")).toBeVisible();
  await page.getByTestId("import-next").click();
  await page.getByTestId("import-next").click();
  await expect(page.getByTestId("import-check")).toBeVisible();
  await page.getByRole("button", { name: "Bỏ qua dòng 6" }).click();
  const dup = page.getByTestId("import-row-5");
  await dup.getByRole("button", { name: "So sánh" }).click();
  await dup.scrollIntoViewIfNeeded();
  await shot(page, "nhap-nghi-trung", false);
  await dup.getByRole("button", { name: "Giữ cả hai" }).click();
  await page.getByLabel("Danh mục dòng 2").selectOption({ label: "Thu nhập" });
  await page.getByLabel("Danh mục dòng 3").selectOption({ label: "Ăn ngoài" });
  await page.getByLabel("Danh mục dòng 4").selectOption({ label: "Siêu thị" });
  await page.getByLabel("Danh mục dòng 5").selectOption({ label: "Siêu thị" });
  await page.getByTestId("import-next").click();
  await page.getByTestId("import-confirm-open").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await shot(page, "nhap-xac-nhan", false);
  await page.getByRole("alertdialog").getByRole("button", { name: "Xác nhận nhập" }).click();
  await expect(page.getByTestId("import-result")).toBeVisible();
  await shot(page, "nhap-ket-qua", false);
});

test("@screenshots Đối soát khớp", async ({ page }) => {
  await page.goto("/tai-khoan/acc_bank/doi-soat?from=2026-11-25&to=2026-12-13");
  const book = await page.getByTestId("reconcile-kpis").locator("section").first().innerText();
  const digits = /([−-]?)¥([\d.]+)/.exec(book)!;
  const value = `${digits[1] ? "-" : ""}${digits[2]!.replace(/\./g, "")}`;
  await page.goto(`/tai-khoan/acc_bank/doi-soat?from=2026-11-25&to=2026-12-13&statement=${value}`);
  await expect(page.getByTestId("reconcile-status")).toContainText("Đã đối soát");
  await shot(page, "doi-soat-khop");
});

test("@screenshots Liên kết khoản nhận lại", async ({ page }) => {
  await page.goto("/nguoi?giao-dich=tx_w3b_dinner");
  await page.getByRole("button", { name: "Liên kết khoản nhận lại" }).click();
  await expect(page.getByTestId("reimburse-dialog")).toBeVisible();
  await shot(page, "nhan-lai", false);
});

test("@screenshots Khôi phục: tệp lỗi, phiên bản, kết quả", async ({ page }) => {
  await page.goto("/cai-dat/sao-luu");
  const input = page.getByTestId("restore-file-input");
  await input.setInputFiles({
    name: "hong.json",
    mimeType: "application/json",
    buffer: Buffer.from("{oops"),
  });
  await expect(page.getByText("Không đọc được tệp JSON.").first()).toBeVisible();
  await shot(page, "sao-luu-tep-loi", false);
  const json = (await (await page.request.get("/api/backup")).json()) as Record<string, unknown>;
  await input.setInputFiles({
    name: "moi-qua.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...json, schemaVersion: 99 })),
  });
  await expect(page.getByText(/Phiên bản tệp 99 chưa được hỗ trợ/).first()).toBeVisible();
  await shot(page, "sao-luu-phien-ban", false);
  await input.setInputFiles({
    name: "ban-sao.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(json)),
  });
  await page.getByTestId("restore-continue").click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xác nhận khôi phục" }).click();
  await expect(page.getByTestId("restore-result")).toBeVisible();
  await shot(page, "khoi-phuc-ket-qua", false);
});
