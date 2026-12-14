import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Chào mừng: bốn bước, hỏi lương và lịch thẻ, gợi ý hạn mức theo lương (UX #7 #17)", async ({
  page,
}) => {
  await page.goto("/chao-mung");
  await expect(
    page.getByRole("heading", { level: 1, name: "Chào mừng đến Sổ Tiền" }),
  ).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("start-setup").click();

  await expect(page.getByText("Bước 1/4")).toBeVisible();
  await page.getByLabel("Ngày nhận lương").fill("31");
  await expect(page.getByText(/Kỳ xem trước:/)).toBeVisible();
  await page.getByTestId("setup-next").click();

  await expect(page.getByText("Bước 2/4")).toBeVisible();
  await page.getByLabel("Số dư đầu (JPY)").fill("85000");
  // Thẻ tín dụng: hỏi lịch thẻ ngay ở bước tài khoản.
  await page.getByRole("button", { name: "Thêm tài khoản" }).click();
  const card = page.getByTestId("setup-account").nth(1);
  await card.getByLabel("Loại tài khoản").selectOption("credit_card");
  await card.getByLabel("Tên tài khoản").fill("Thẻ Rakuten");
  await expect(card.getByTestId("setup-card-schedule")).toBeVisible();
  await card.getByLabel("Ngày chốt").fill("15");
  await page.getByTestId("setup-next").click();
  // Thiếu ngày trích và tài khoản trả → báo lỗi tại chỗ.
  await expect(card.getByText("Chọn ngày trích 1–31.")).toBeVisible();
  await card.getByLabel("Ngày trích").fill("10");
  await card.getByLabel("Trả từ tài khoản").selectOption({ label: "Ngân hàng chính" });
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("setup-next").click();

  await expect(page.getByText("Bước 3/4")).toBeVisible();
  await page.getByLabel("Lương thực nhận mỗi kỳ (JPY)").fill("280000");
  await expect(page.getByLabel("Tài khoản nhận lương")).toHaveValue("1");
  await page.getByTestId("setup-next").click();

  await expect(page.getByText("Bước 4/4")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Danh mục mẫu" })).toBeVisible();
  await expect(page.getByText("Hạn mức gợi ý theo lương")).toBeVisible();
  // 50 % của ¥280.000 chia cho nhóm cố định + thiết yếu theo tỉ lệ mẫu → khác số mẫu ¥85.000.
  await expect(page.getByLabel("Hạn mức Tiền nhà")).not.toHaveValue("85.000");
  await expectNoSeriousA11yViolations(page);
  await page.getByTestId("setup-finish").click();
  // Fixture đã thiết lập ban đầu nên backend trả CONFLICT; UI báo và giữ dữ liệu đang nhập.
  await expect(
    page.getByRole("alert").filter({ hasText: "Bạn đã hoàn tất thiết lập" }),
  ).toBeVisible();
});
