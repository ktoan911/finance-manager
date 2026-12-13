import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

/** Đợt 2 · Thẻ tín dụng, Quỹ mục tiêu, Mẫu ngân sách, Kakeibo (seed thật). */
test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Thẻ: kỳ sao kê, chuyển kỳ, cài lịch có xem trước hai kỳ", async ({ page }) => {
  await page.goto("/tai-khoan/acc_card/the");
  const view = page.getByTestId("card-view");
  await expect(view.getByTestId("card-outstanding")).toContainText("Còn phải trả");
  const range = await view.getByTestId("statement-range").textContent();
  await view.getByRole("link", { name: "Kỳ sao kê trước" }).click();
  await expect(view.getByTestId("statement-range")).not.toHaveText(range ?? "");
  await expect(page).toHaveURL(/ky=\d{4}-\d{2}-\d{2}/);
  await expect(page).toHaveTitle(/Thẻ tín dụng/);
  await expectNoSeriousA11yViolations(page);
  await view.getByTestId("open-card-schedule").click();
  const form = page.getByTestId("card-schedule-form");
  await expect(form.getByTestId("card-schedule-preview")).toContainText("Trích");
  await form.getByLabel("Tháng trích").selectOption("same_month");
  await form.getByLabel("Ngày chốt sao kê").fill("28");
  await expect(form.getByTestId("card-schedule-preview")).toContainText(
    "Ngày trích phải sau ngày chốt",
  );
});

test("Quỹ mục tiêu: danh sách, chi tiết, nạp quỹ có xem trước rồi xác nhận", async ({ page }) => {
  await page.goto("/quy-muc-tieu");
  await expect(page.getByRole("heading", { level: 1, name: "Quỹ mục tiêu" })).toBeVisible();
  await expect(page.getByTestId("goals-total")).toContainText("Tổng đang giữ");
  await page.getByTestId("goal-list").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/quy-muc-tieu\/.+/);
  await expect(page.getByTestId("goal-progress")).toContainText("Đang giữ");
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("goal-hold").click();
  const panel = page.getByTestId("goal-movement");
  await panel.getByLabel("Số tiền (JPY)").fill("5000");
  await panel.getByLabel("Lý do").fill("Để dành du lịch");
  await panel.getByTestId("goal-movement-preview-btn").click();
  await expect(panel.getByTestId("goal-movement-preview")).toContainText("Quỹ trước / sau");
  await panel.getByTestId("goal-movement-next").click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Nạp ¥5.000");
  await confirm.getByRole("button", { name: "Nạp quỹ" }).click();
  await expect(page.getByText("Đã nạp ¥5.000.")).toBeVisible();

  await page.goto("/quy-muc-tieu?loc=da-luu-tru");
  await expect(page.getByRole("link", { name: "Đã lưu trữ" })).toHaveAttribute(
    "aria-current",
    "page",
  );
});

test("Mẫu ngân sách: kết hợp phương pháp, xem trước rồi áp dụng có xác nhận", async ({
  page,
}, info) => {
  await page.goto("/ngan-sach/phuong-phap");
  await expect(page.getByRole("heading", { level: 1, name: "Mẫu ngân sách" })).toBeVisible();
  const chips = page.getByTestId("method-chips");
  if (
    (await chips.getByRole("button", { name: "Phong bì" }).getAttribute("aria-pressed")) !== "true"
  ) {
    await chips.getByRole("button", { name: "Phong bì" }).click();
  }
  if (info.project.name === "mobile")
    await page.getByRole("button", { name: "Cấu hình", exact: true }).first().click();
  await page.getByTestId("template-preview").click();
  const result = page.getByTestId("template-preview-result");
  await expect(result.getByTestId("unassigned-before-after")).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  const apply = result.getByTestId("template-apply");
  if (await apply.isEnabled()) {
    await apply.click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm).toContainText("Sẽ cập nhật");
    await confirm.getByRole("button", { name: "Áp dụng" }).click();
    await expect(
      page.getByText(/Đã áp dụng mẫu|Không có thay đổi để áp dụng/).first(),
    ).toBeVisible();
  }
});

test("Kakeibo: bốn câu hỏi, lưu nháp", async ({ page }) => {
  await page.goto("/ngan-sach/kakeibo");
  const view = page.getByTestId("kakeibo-view");
  await expect(view.getByTestId("kakeibo-spent")).toContainText("Chi trong kỳ");
  await view.getByLabel("Tôi đã dùng tiền vào đâu?").fill("Ăn ngoài nhiều hơn dự định.");
  await expectNoSeriousA11yViolations(page);
  await view.getByTestId("kakeibo-draft").click();
  await expect(page.getByText("Đã lưu nháp.")).toBeVisible();
});
