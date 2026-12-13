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
