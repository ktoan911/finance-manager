import { expect, test, type Page } from "@playwright/test";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/**
 * Ảnh chụp Đợt 2 (seed thật, "hôm nay" cố định 13/12/2026).
 * Chạy: `SCREENSHOTS=1 pnpm test:e2e e2e/wave2-screenshots.spec.ts` → docs/screenshots/w2-{màn}-{desktop|mobile}.png
 */
test.skip(!process.env.SCREENSHOTS, "Đặt SCREENSHOTS=1 để chụp ảnh tài liệu");
test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}) {
  const project = test.info().project.name;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `docs/screenshots/w2-${name}-${project}.png`,
    fullPage: opts.fullPage ?? project === "desktop",
    animations: "disabled",
  });
}

const PAGES: [string, string, string][] = [
  ["du-bao", "/dong-tien", "forecast-tab"],
  ["ke-hoach", "/dong-tien?tab=ke-hoach", "plan-tab"],
  ["dinh-ky", "/dong-tien?tab=dinh-ky", "recurring-tab"],
  ["the", "/tai-khoan/acc_card/the", "card-view"],
  ["quy-muc-tieu", "/quy-muc-tieu", "goals-view"],
  ["mau-ngan-sach", "/ngan-sach/phuong-phap", "budget-methods-view"],
  ["kakeibo", "/ngan-sach/kakeibo", "kakeibo-view"],
];

for (const [name, path, testId] of PAGES) {
  test(`@screenshots ${name}`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByTestId(testId)).toBeVisible();
    await page.waitForLoadState("networkidle");
    await shot(page, name);
  });
}

test("@screenshots quỹ chi tiết", async ({ page }) => {
  await page.goto("/quy-muc-tieu");
  await page.getByTestId("goal-list").getByRole("link").first().click();
  await expect(page.getByTestId("goal-progress")).toBeVisible();
  await shot(page, "quy-chi-tiet");
});

test("@screenshots mô phỏng mua", async ({ page }, info) => {
  if (info.project.name === "mobile") await page.goto("/dong-tien/mo-phong");
  else {
    await page.goto("/dong-tien");
    await page.getByTestId("open-simulation").click();
  }
  const form = page.getByTestId("simulation-form");
  await form.getByLabel("Tên món").fill("Tai nghe");
  await form.getByLabel("Số tiền (JPY)").fill("12000");
  await form.getByLabel("Danh mục").selectOption({ label: "Mua sắm" });
  await form.getByLabel("Tài khoản thanh toán").selectOption({ index: 1 });
  await expect(page.getByTestId("sim-available")).toBeVisible();
  await shot(page, "mo-phong", { fullPage: false });
});

test("@screenshots thêm lịch định kỳ", async ({ page }) => {
  await page.goto("/dong-tien?tab=dinh-ky");
  await page.getByTestId("add-recurring").click();
  const form = page.getByTestId("recurring-form");
  await form.getByLabel("Tên lịch").fill("Tiền điện");
  await form.getByLabel("Số tiền (JPY)").fill("6800");
  await form.getByLabel("Ngày trong tháng").fill("31");
  await expect(form.getByTestId("recurring-preview")).toContainText("Các ngày đến hạn");
  await shot(page, "them-lich", { fullPage: false });
});

test("@screenshots khớp kế hoạch", async ({ page }) => {
  await page.goto("/dong-tien?tab=ke-hoach");
  await page
    .getByRole("button", { name: /^Thao tác với / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Khớp với giao dịch" }).click();
  await expect(page.getByTestId("match-source")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "khop", { fullPage: false });
});

test("@screenshots xem trước mẫu ngân sách", async ({ page }, info) => {
  await page.goto("/ngan-sach/phuong-phap");
  const chips = page.getByTestId("method-chips");
  for (const name of ["Trích quỹ trước", "Phong bì"]) {
    const chip = chips.getByRole("button", { name });
    if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
  }
  if (info.project.name === "mobile")
    await page.getByRole("button", { name: "Cấu hình", exact: true }).first().click();
  await page.getByTestId("template-preview").click();
  await expect(page.getByTestId("unassigned-before-after")).toBeVisible();
  await shot(page, "mau-ngan-sach-xem-truoc");
});

test("@screenshots khớp từ giao dịch", async ({ page }) => {
  await page.goto("/giao-dich");
  await page.getByRole("button", { name: /^Thao tác với / }).first().click();
  await page.getByRole("menuitem", { name: "Khớp với kế hoạch" }).click();
  await expect(page.getByTestId("transaction-match-panel")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shot(page, "khop-tu-giao-dich", { fullPage: false });
});
