import { expect, test, type Page } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";

/**
 * Ảnh tài liệu máy tính tiết kiệm (dữ liệu hư cấu, "hôm nay" cố định 13/12/2026).
 * Chạy: `SCREENSHOTS=1 pnpm test:e2e e2e/savings-screenshots.spec.ts`
 * → docs/screenshots/savings-{màn}-{desktop|mobile}.png
 */
test.skip(!process.env.SCREENSHOTS, "Đặt SCREENSHOTS=1 để chụp ảnh tài liệu");

async function shot(page: Page, name: string) {
  const project = test.info().project.name;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  if (project === "mobile") await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `docs/screenshots/savings-${name}-${project}.png`,
    fullPage: project === "desktop",
    animations: "disabled",
  });
}

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("@screenshots máy tính tiết kiệm: sáu màn", async ({ page }, info) => {
  test.setTimeout(120_000);
  const tag = `${info.project.name}-shot`;
  // Bảng lãi hư cấu.
  await page.goto("/tiet-kiem/lai-suat");
  await page.getByRole("button", { name: "Thêm bảng lãi" }).first().click();
  const editor = page.getByTestId("rate-table-editor");
  await editor.getByLabel("Tổ chức").fill("Ngân hàng A");
  await editor.getByLabel("Tên sản phẩm").fill(`Sản phẩm A ${tag}`);
  await editor.getByLabel("Lãi không kỳ hạn (%)").fill("0,1");
  const rows: [string, string][] = [
    ["1", "0,2"],
    ["3", "0,3"],
    ["12", "0,4"],
  ];
  for (const [i, [term, rate]] of rows.entries()) {
    if (i > 0) await editor.getByRole("button", { name: "Thêm kỳ hạn" }).click();
    await editor.getByLabel(`Kỳ hạn dòng ${i + 1} (tháng)`).fill(term);
    await editor.getByLabel(`Lãi suất dòng ${i + 1} (%)`).fill(rate);
  }
  await editor.getByRole("button", { name: "Lưu bảng lãi" }).click();
  await expect(editor).toBeHidden();
  await page
    .getByLabel("Tổ chức · sản phẩm")
    .selectOption({ label: `Ngân hàng A · Sản phẩm A ${tag}` });
  await shot(page, "lai-suat");

  // Máy tính: ¥100.000 + 12 × ¥25.000, nhu cầu rút ¥200.000 ngày 13/06/2027.
  await page.goto("/tiet-kiem");
  await page.getByRole("button", { name: "Nhu cầu rút tiền (không bắt buộc)" }).click();
  await page.getByLabel("Số tiền cần rút (JPY)").fill("200000");
  await page.getByLabel("Ngày cần tiền").fill("13/06/2027");
  await page.getByLabel("Ngày cần tiền").blur();
  await shot(page, "may-tinh");

  await page.getByRole("button", { name: "Tính và so sánh" }).click();
  await expect(page.getByTestId("compare-heading")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "so-sanh");

  await page.getByRole("button", { name: "Lưu kịch bản" }).click();
  const dialog = page.getByTestId("save-scenario-dialog");
  await dialog.getByLabel("Tên kịch bản").fill(`Du lịch trong một năm (${info.project.name})`);
  await dialog.getByRole("button", { name: "Lưu kịch bản" }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/tiet-kiem/da-luu");
  await expect(page.getByTestId("scenario-list")).toBeVisible();
  await shot(page, "da-luu");

  await page
    .getByTestId("scenario-item")
    .filter({ hasText: `Du lịch trong một năm (${info.project.name})` })
    .first()
    .getByRole("link", { name: "Đáo hạn" })
    .click();
  await page.getByLabel("Chọn chiến lược").selectOption({ label: "Mở từng sổ" });
  await expect(page.getByTestId("maturity-list")).toBeVisible();
  await shot(page, "dao-han");

  await page.goto("/tiet-kiem/tinh-nguoc");
  await page.getByLabel("Mục tiêu (JPY)").fill("1000000");
  await page.getByLabel("Hạn mục tiêu (tháng)").fill("24");
  await page.getByRole("button", { name: "Tính mức góp" }).click();
  await expect(page.getByTestId("reverse-result")).toBeVisible();
  await shot(page, "tinh-nguoc");
});
