/**
 * D27: trang Vay & nợ (desktop 1440 + mobile 390). Trạng thái rỗng, tạo khoản cho vay (người mới),
 * ghi trả một phần, khoản nợ có từ trước trả góp → nhắc trang chủ + dự báo dòng tiền + trang Người,
 * chi tiết, tất toán. axe sạch ở trang, form và chi tiết.
 * Ảnh tài liệu: `SCREENSHOTS=1 pnpm test:e2e e2e/loans.spec.ts` → docs/screenshots/loans-*.png
 */
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { collectConsoleErrors, expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.describe.configure({ mode: "serial" });

test.beforeEach(async ({ page }) => {
  reseed();
  await loginAsOwner(page);
});
test.afterAll(() => reseed());

async function shot(page: Page, info: TestInfo, name: string) {
  if (!process.env.SCREENSHOTS) return;
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 15_000 });
  await page.mouse.move(0, 0);
  await page.waitForTimeout(300);
  await page.screenshot({
    path: `docs/screenshots/loans-${name}-${info.project.name}.png`,
    fullPage: true,
    animations: "disabled",
  });
}

test("trạng thái rỗng và mục nav", async ({ page, isMobile }, info) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/vay-no");
  await expect(page.getByRole("heading", { level: 1, name: "Vay & nợ" })).toBeVisible();
  await expect(page.getByText("Chưa có khoản vay hay nợ nào")).toBeVisible();
  await expect(page.getByTestId("loans-owed-to-me")).toContainText("¥0");
  if (isMobile) {
    await page.getByRole("button", { name: /Mở thêm mục/ }).click();
    await expect(page.getByRole("link", { name: "Vay & nợ" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden(); // chờ ngăn "Thêm" đóng hẳn trước axe
  } else {
    await expect(
      page.getByRole("navigation").getByRole("link", { name: "Vay & nợ" }),
    ).toHaveAttribute("aria-current", "page");
  }
  await expectNoSeriousA11yViolations(page);
  await shot(page, info, "empty");
  expect(errors).toEqual([]);
});

test("cho vay, ghi trả, khoản nợ trả góp, nhắc trang chủ, tất toán", async ({ page }, info) => {
  await page.goto("/vay-no");

  // Tạo khoản cho vay cho người mới.
  await page.getByRole("button", { name: "Cho vay" }).first().click();
  const form = page.getByTestId("loan-form");
  await expect(form.getByRole("heading", { name: "Thêm khoản cho vay" })).toBeVisible();
  await form.getByLabel("Người", { exact: true }).selectOption({ label: "+ Người mới…" });
  await form.getByLabel("Tên người mới").fill("Bình");
  await form.getByLabel("Số tiền (JPY)").fill("30000");
  await form.getByRole("button", { name: "Một ngày" }).click();
  await form.getByLabel("Hạn trả", { exact: true }).fill("31/12/2026");
  await expectNoSeriousA11yViolations(page, "[data-testid=loan-form]");
  await shot(page, info, "form");
  await form.getByRole("button", { name: "Lưu khoản" }).click();
  const source = page.getByRole("alertdialog", { name: "Tiền cho vay lấy từ đâu?" });
  await expect(source).toContainText("¥30.000");
  await expectNoSeriousA11yViolations(page, "[role=alertdialog]");
  await shot(page, info, "source");
  await source.getByRole("button", { name: /Rút từ Tiết kiệm tự do/ }).click();
  await expect(page.getByText("Đã ghi khoản cho vay.")).toBeVisible();
  await expect(page.getByTestId("loans-owed-to-me")).toContainText("¥30.000");
  const card = page.getByTestId("loan-card").filter({ hasText: "Cho vay · Bình" });
  await expect(card).toContainText("Đến hạn 31/12");

  // Ghi được trả một phần.
  await card.getByRole("button", { name: "Ghi được trả" }).click();
  const pay = page.getByTestId("loan-payment-form");
  await pay.getByLabel("Số tiền gốc (JPY)").fill("40000");
  await pay.getByRole("button", { name: "Ghi trả" }).click();
  await expect(pay.getByText("Không vượt số còn lại ¥30.000.")).toBeVisible();
  await pay.getByLabel("Số tiền gốc (JPY)").fill("10000");
  await pay.getByRole("button", { name: "Ghi trả" }).click();
  await expect(page.getByText("Đã ghi trả. Còn ¥20.000.")).toBeVisible();
  await expect(page.getByTestId("loans-owed-to-me")).toContainText("¥20.000");

  // Khoản nợ có từ trước, trả góp từ 18/12 (trong 7 ngày tới).
  await page.getByRole("button", { name: "Ghi khoản nợ" }).first().click();
  await form.getByRole("button", { name: "Tổ chức" }).click();
  await form.getByLabel("Tên tổ chức").fill("Ngân hàng Sakura");
  await form.getByLabel("Tên khoản (không bắt buộc)").fill("Vay mua xe đạp");
  await form.getByLabel("Số tiền (JPY)").fill("60000");
  await form.getByText("Khoản có từ trước").click();
  await form.getByRole("button", { name: "Trả góp" }).click();
  await form.getByLabel("Mỗi kỳ trả (JPY)").fill("20000");
  await form.getByLabel("Trả kỳ đầu ngày").fill("18/12/2026");
  await form.getByRole("button", { name: "Lưu khoản" }).click();
  await expect(page.getByText("Đã ghi khoản nợ.")).toBeVisible();
  await expect(page.getByTestId("loans-i-owe")).toContainText("¥60.000");
  await expect(page.getByText(/Phải trả · Đến hạn 18\/12 · kỳ 1 · ¥20\.000/)).toBeVisible();
  // Chờ ngăn form đóng hẳn: axe đo nút "Lưu khoản" lúc đang mờ dần sẽ báo sai tương phản.
  await expect(page.getByRole("dialog")).toBeHidden();
  await expectNoSeriousA11yViolations(page, "main"); // bỏ toast đang chuyển động
  await shot(page, info, "list");

  // Chi tiết khoản nợ: lịch còn lại 3 kỳ.
  await page.getByRole("link", { name: "Vay mua xe đạp" }).click();
  const detail = page.getByTestId("loan-detail");
  await expect(detail.getByRole("heading", { name: "Lịch còn lại" })).toBeVisible();
  await expect(detail.getByText("kỳ 3")).toBeVisible();
  await page.mouse.move(0, 0); // tránh trạng thái hover của nút dưới con trỏ
  await expectNoSeriousA11yViolations(page, "[data-testid=loan-detail]");
  await shot(page, info, "detail");
  await detail.getByRole("button", { name: "Tất toán" }).click();
  const settle = page.getByTestId("loan-payment-form");
  await expect(settle.getByText("¥60.000", { exact: true })).toBeVisible();
  await settle.getByLabel("Tiền lãi (không bắt buộc) (JPY)").fill("800");
  await settle.getByRole("button", { name: "Tất toán" }).click();
  await expect(page.getByText("Đã tất toán khoản này.")).toBeVisible();
  await expect(page.getByTestId("loans-i-owe")).toContainText("¥0");

  // Nhắc trang chủ (khoản cho vay hạn 31/12 chưa tới 7 ngày → không nhắc; tạo khoản nợ hạn gần).
  await page.goto("/vay-no");
  await page.getByRole("button", { name: "Ghi khoản nợ" }).first().click();
  await form.getByLabel("Người", { exact: true }).selectOption({ label: "Bình" });
  await form.getByLabel("Số tiền (JPY)").fill("5000");
  await form.getByRole("button", { name: "Một ngày" }).click();
  await form.getByLabel("Hạn trả", { exact: true }).fill("16/12/2026");
  await form.getByRole("button", { name: "Lưu khoản" }).click();
  await expect(page.getByText("Đã ghi khoản nợ.")).toBeVisible();
  await page.goto("/");
  // D30: một dải nhắc "Cần chú ý" duy nhất, gồm cả vay/nợ đến hạn.
  const reminder = page.getByTestId("home-reminders").getByTestId("reminder-loan");
  await expect(reminder).toContainText("Trả nợ Bình");
  await expect(reminder).toContainText("¥5.000");
  await expect(reminder).toHaveAttribute("href", "/vay-no");

  // Khoản trả nợ đến hạn được đếm ở Dòng tiền; trang Người có số vay/nợ theo người.
  await page.goto("/dong-tien");
  await expect(page.getByTestId("cf-other-upcoming")).toContainText("khoản khác sắp tới");
  await page.goto("/nguoi");
  const people = page.getByTestId("people-loans");
  await expect(people).toContainText("Bình");
  await expect(people).toContainText("Nợ tôi ¥20.000 · Tôi nợ ¥5.000");
  await expect(people).toContainText("+¥15.000");
});

test("xóa nợ khó đòi, xóa khoản nhập nhầm rồi hoàn tác", async ({ page }) => {
  await page.goto("/vay-no");
  const form = page.getByTestId("loan-form");
  const addLent = async (name: string, amount: string) => {
    await page.getByRole("button", { name: "Cho vay" }).first().click();
    await form.getByLabel("Người", { exact: true }).selectOption({ label: "+ Người mới…" });
    await form.getByLabel("Tên người mới").fill(name);
    await form.getByLabel("Số tiền (JPY)").fill(amount);
    await form.getByRole("button", { name: "Lưu khoản" }).click();
    await page.getByRole("button", { name: /Rút từ Tiết kiệm tự do/ }).click();
    await expect(page.getByText("Đã ghi khoản cho vay.").first()).toBeVisible();
  };

  await addLent("Dũng", "12000");
  const card = page.getByTestId("loan-card").filter({ hasText: "Cho vay · Dũng" });
  await card.getByRole("button", { name: "Xóa nợ khó đòi" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("¥12.000");
  await expectNoSeriousA11yViolations(page, "[role=alertdialog]");
  await dialog.getByRole("button", { name: "Xóa nợ" }).click();
  await expect(page.getByText("Đã xóa nợ khó đòi.")).toBeVisible();
  await expect(page.getByTestId("loans-owed-to-me")).toContainText("¥0");

  await addLent("Em", "7000");
  const wrong = page.getByTestId("loan-card").filter({ hasText: "Cho vay · Em" });
  await wrong.getByRole("button", { name: "Xóa khoản" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Xóa khoản" }).click();
  await expect(page.getByText('Đã xóa khoản "Cho vay · Em".')).toBeVisible();
  await expect(wrong).toHaveCount(0);
  await page.getByRole("button", { name: "Hoàn tác" }).click();
  await expect(page.getByText("Đã khôi phục khoản.")).toBeVisible();
  await expect(page.getByTestId("loans-owed-to-me")).toContainText("¥7.000");
});

test("cho vay tiền ngoài app: chỉ ghi, không đổi Tiết kiệm tự do", async ({ page }, info) => {
  const form = page.getByTestId("loan-form");
  const source = page.getByRole("alertdialog", { name: "Tiền cho vay lấy từ đâu?" });
  const openSource = async (name: string) => {
    await page.getByRole("button", { name: "Cho vay" }).first().click();
    await form.getByLabel("Người", { exact: true }).selectOption({ label: "+ Người mới…" });
    await form.getByLabel("Tên người mới").fill(name);
    await form.getByLabel("Số tiền (JPY)").fill("30000");
    await form.getByRole("button", { name: "Lưu khoản" }).click();
  };
  await page.goto("/vay-no");
  await openSource("Giang");
  const before = await source.getByText(/Tiết kiệm tự do đang có/).innerText();
  // Quay lại không ghi gì, form còn nguyên.
  await source.getByRole("button", { name: "Quay lại" }).click();
  await expect(form.getByLabel("Tên người mới")).toHaveValue("Giang");
  await form.getByRole("button", { name: "Lưu khoản" }).click();
  await source.getByRole("button", { name: /Tiền ngoài app/ }).click();
  await expect(page.getByText("Đã ghi khoản cho vay.")).toBeVisible();
  const card = page.getByTestId("loan-card").filter({ hasText: "Cho vay · Giang" });
  await expect(card).toContainText("Tiền ngoài app");
  await expect(page.getByTestId("loans-owed-to-me")).toContainText("¥30.000");

  await card.getByRole("button", { name: "Ghi được trả" }).click();
  const pay = page.getByTestId("loan-payment-form");
  await expect(pay.getByLabel("Nhận vào tài khoản")).toHaveValue("__outside__");
  await expect(pay.getByLabel(/Tiền lãi/)).toHaveCount(0);
  await pay.getByLabel("Số tiền gốc (JPY)").fill("10000");
  await expectNoSeriousA11yViolations(page, "[data-testid=loan-payment-form]");
  await shot(page, info, "outside-pay");
  await pay.getByRole("button", { name: "Ghi trả" }).click();
  await expect(page.getByText("Đã ghi trả. Còn ¥20.000.")).toBeVisible();

  await page.reload();
  await openSource("Hoa");
  await expect(source.getByText(before)).toBeVisible();
});
