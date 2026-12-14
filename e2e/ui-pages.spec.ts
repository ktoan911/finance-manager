import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/** D30 · dọn trang theo UX audit (#22–#26 #28), nhắc hạn, quy đổi ≈ ₫, lối tắt PWA. */
test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

async function expectNoHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test("Ngân sách: dòng tổng + công thức dưới ?, Chốt kỳ giữa kỳ nằm trong menu", async ({
  page,
}) => {
  await page.goto("/ngan-sach");
  const summary = page.getByTestId("budget-summary");
  await expect(summary).toContainText("Hạn mức");
  await expect(summary).toContainText("Mỗi ngày");
  await expect(page.getByText(/^Hạn mức sau điều chỉnh = /)).toHaveCount(0);
  await page.getByTestId("budget-formula").click();
  await expect(page.getByText(/Hạn mức sau điều chỉnh = Hạn mức cơ bản/)).toBeVisible();
  await page.keyboard.press("Escape");

  // 13/12 nằm giữa kỳ 25/11–24/12: không có nút "Chốt kỳ" nổi, có trong menu kèm ngày.
  await expect(page.getByRole("button", { name: "Chốt kỳ", exact: true })).toHaveCount(0);
  await page.getByTestId("budget-more").click();
  const item = page.getByTestId("budget-more-close");
  await expect(item).toContainText("Chốt được từ 25/12");
  await item.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");

  // Kỳ đã hết vẫn có nút nổi.
  await page.goto("/ngan-sach?range=payPeriod&anchor=2026-10-25");
  await expect(page.getByRole("button", { name: "Chốt kỳ" }).first()).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await expectNoHorizontalOverflow(page);
});

test("Chuyển ngân sách: nguồn mặc định còn tiền, ghi số còn lại, khóa nguồn ≤ 0", async ({
  page,
}, info) => {
  test.skip(info.project.name === "mobile", "Một lần trên desktop");
  await page.goto("/ngan-sach");
  await page.getByTestId("open-transfer-budget").click();
  const dialog = page.getByRole("dialog");
  const from = dialog.getByLabel("Từ danh mục");
  const value = await from.inputValue();
  expect(value).not.toBe("");
  const selected = await from.locator("option:checked").textContent();
  expect(selected).toMatch(/ · còn ¥/);
  const disabled = await from.locator("option[disabled]").allTextContents();
  for (const text of disabled) expect(text).toMatch(/còn (¥0|−¥)/);
  await expectNoSeriousA11yViolations(page, "[role=dialog]");
});

test("Giao dịch: xóa rồi Hoàn tác lấy lại đúng giao dịch", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Một lần trên desktop");
  await page.goto("/giao-dich");
  const count = page.getByText(/^\d+ giao dịch/).first();
  const before = (await page.locator("p[aria-live=polite]").first().textContent()) ?? "";
  await expect(count).toBeVisible();
  // Chọn giao dịch chưa khớp kế hoạch đầu tiên có menu thao tác.
  await page
    .getByRole("button", { name: /^Thao tác với / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Xóa giao dịch" }).click();
  await page
    .getByRole("alertdialog", { name: "Xóa giao dịch này?" })
    .getByRole("button", { name: "Xóa giao dịch" })
    .click();
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: "Đã xóa giao dịch." });
  await expect(toast).toBeVisible();
  const undo = toast.getByRole("button", { name: "Hoàn tác" });
  if ((await undo.count()) === 0) test.skip(true, "Giao dịch đầu tiên đã khớp kế hoạch");
  await undo.click();
  await expect(page.getByText("Đã khôi phục giao dịch.")).toBeVisible();
  await expect(page.locator("p[aria-live=polite]").first()).toHaveText(before);
});

test("Banner thiếu dữ liệu: Đã hiểu thì không hiện lại ở trang khác", async ({ page }) => {
  await page.goto("/giao-dich?range=month&anchor=2026-10-01");
  const notice = page.getByTestId("partial-data-notice");
  await expect(notice).toBeVisible();
  await page.getByTestId("partial-data-dismiss").click();
  await expect(notice).toHaveCount(0);
  await page.goto("/ngan-sach?range=month&anchor=2026-10-01");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("partial-data-notice")).toHaveCount(0);
});

test("Quy đổi phụ ≈ ₫: tắt mặc định, bật ở Cài đặt thì hiện ở Giao dịch và Ngân sách", async ({
  page,
}) => {
  await page.goto("/giao-dich");
  await expect(page.getByTestId("approx-vnd-spending")).toHaveCount(0);
  await page.goto("/cai-dat");
  const section = page.getByTestId("approx-vnd-settings");
  await section.getByLabel("Tỷ giá: 1 ¥ bằng bao nhiêu ₫").fill("170");
  await section.getByTestId("approx-vnd-on").click();
  await expect(section.getByTestId("approx-vnd-status")).toHaveText("Đang hiện số quy đổi ≈ ₫.");
  await expectNoSeriousA11yViolations(page, "[data-testid=approx-vnd-settings]");
  await page.goto("/giao-dich");
  await expect(page.getByTestId("approx-vnd-spending")).toContainText(/^≈ [\d.]+\s₫$/);
  await page.goto("/ngan-sach");
  await expect(page.getByTestId("budget-summary").getByTestId("approx-vnd")).toContainText("≈");
  await page.goto("/");
  await expect(page.getByTestId("approx-vnd-available")).toContainText("≈");
  await expectNoHorizontalOverflow(page);
  await page.goto("/cai-dat");
  await page.getByTestId("approx-vnd-off").click();
  await page.goto("/giao-dich");
  await expect(page.getByTestId("approx-vnd-spending")).toHaveCount(0);
});

test("Trang chủ: dải Cần chú ý nhắc kỳ đã hết chưa chốt, tối đa 4 mục", async ({ page }) => {
  await page.goto("/");
  const strip = page.getByTestId("home-reminders");
  await expect(strip).toBeVisible();
  await expect(strip.getByRole("link")).not.toHaveCount(0);
  expect(await strip.locator("li").count()).toBeLessThanOrEqual(4);
  await expect(strip.getByTestId("reminder-close")).toContainText("Chốt kỳ 25/10–24/11");
  await expectNoSeriousA11yViolations(page, "[data-testid=home-reminders]");
  await expectNoHorizontalOverflow(page);
});

test("PWA: manifest có lối tắt; ?mo= mở đúng hộp thoại", async ({ page, request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  const manifest = (await res.json()) as { shortcuts: { name: string; url: string }[] };
  expect(manifest.shortcuts.map((s) => s.name)).toEqual(["Thêm chi", "Chụp hóa đơn"]);
  expect((await request.get("/icon.svg")).ok()).toBe(true);

  await page.goto("/?mo=them-chi");
  await expect(page.getByTestId("transaction-sheet")).toBeVisible();
  expect(new URL(page.url()).searchParams.has("mo")).toBe(false);

  await page.goto("/?mo=chup-hoa-don");
  const dialog = page.getByTestId("receipt-shortcut-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("receipt-shortcut-pick")).toBeVisible();
  await expectNoSeriousA11yViolations(page, "[data-testid=receipt-shortcut-dialog]");
});

test("D31: Mẫu ngân sách hạ cấp thành liên kết phụ; 50/30/20 dẫn sang phân bổ AI; Kakeibo theo kỳ", async ({
  page,
}) => {
  await page.goto("/ngan-sach");
  await expect(page.getByRole("link", { name: "Mẫu ngân sách", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Kakeibo", exact: true })).toHaveCount(0);
  await page.getByTestId("open-budget-methods").click();
  await expect(page.getByRole("heading", { level: 1, name: "Mẫu ngân sách" })).toBeVisible();
  await expect(page.getByTestId("ftt-ai-link").getByRole("link")).toHaveAttribute(
    "href",
    "/#danh-gia",
  );
  const chips = page.getByTestId("method-chips");
  await expect(chips.getByRole("button", { name: "Phong bì" })).toBeVisible();
  await expect(chips.getByRole("button", { name: "50/30/20" })).toHaveCount(0);

  await page.goto("/ngan-sach/kakeibo?ky=2026-10-25");
  await expect(page.getByTestId("time-filter-range")).toContainText("25/10");
  await expectNoSeriousA11yViolations(page);
});
