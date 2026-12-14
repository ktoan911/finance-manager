import { expect, test } from "@playwright/test";
import { collectConsoleErrors, expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";
import { openMatchFromTransactions } from "./helpers/wave2";

/** Đợt 2 · Dòng tiền mở rộng, định kỳ, khớp kế hoạch, mô phỏng mua (seed thật `seed-wave2`). */
test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Dự báo: biểu đồ có bảng thay thế, chọn ngày bằng bàn phím, giữ ngày trên URL", async ({
  page,
}) => {
  const errors = collectConsoleErrors(page);
  await page.goto("/dong-tien");
  await expect(page.getByTestId("tab-du-bao")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("cf-available")).toContainText("Còn tiêu được đến kỳ lương");
  const chart = page.getByTestId("forecast-chart");
  await expect(chart).toBeVisible();
  const paydayLabel = chart.getByText(/^Ngày lương · /);
  await expect(paydayLabel).toBeVisible();
  await expect(paydayLabel.locator("xpath=../*[local-name()='rect']")).toHaveAttribute(
    "fill",
    "var(--card)",
  );
  const stepper = page.getByRole("group", { name: /Biểu đồ dự báo/ });
  const day = page.getByTestId("selected-day");
  const before = await day.textContent();
  await stepper.focus();
  await page.keyboard.press("Home");
  await expect(day).not.toHaveText(before ?? "");
  await expect(page).toHaveURL(/ngay=\d{4}-\d{2}-\d{2}/);
  await page.getByRole("button", { name: "Xem bảng số liệu" }).click();
  await expect(page.getByTestId("forecast-table")).toContainText("Cuối ngày");
  // Mốc trả thẻ theo kỳ sao kê nằm trong tầm dự báo mặc định (seed: trích ngày 5).
  await expect(page.getByTestId("forecast-table")).toContainText("Trả thẻ");
  await expectNoSeriousA11yViolations(page);
  expect(errors.filter((e) => !/Download the React DevTools/.test(e))).toEqual([]);
});

test("Dự báo: nhãn trục, mốc và chú thích không chồng nhau, không tràn mép (D26)", async ({
  page,
}) => {
  await page.goto("/dong-tien");
  const chart = page.getByTestId("forecast-chart");
  await expect(chart.getByText(/^Ngày lương · /)).toBeVisible();
  const { boxes, frame } = await chart.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      frame: { left: r.left, right: r.right },
      boxes: [...el.querySelectorAll("svg text")]
        .filter((t) => (t.textContent ?? "").trim() !== "")
        .map((t) => {
          const b = t.getBoundingClientRect();
          return { text: t.textContent, l: b.left, r: b.right, t: b.top, b: b.bottom };
        }),
    };
  });
  expect(boxes.length).toBeGreaterThan(4);
  for (const a of boxes) {
    expect(a.l, `"${a.text}" tràn mép trái`).toBeGreaterThanOrEqual(frame.left - 0.5);
    expect(a.r, `"${a.text}" tràn mép phải`).toBeLessThanOrEqual(frame.right + 0.5);
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const overlap = a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
      expect(overlap, `"${a.text}" chồng "${b.text}"`).toBe(false);
    }
  }
});

test("Kế hoạch: lọc theo nguồn, mở khớp với giao dịch", async ({ page }) => {
  await page.goto("/dong-tien?tab=ke-hoach");
  await expect(page.getByTestId("plan-tab")).toBeVisible();
  await page.getByRole("button", { name: "Nhập tay", exact: true }).click();
  await expect(page).toHaveURL(/nguon=manual/);
  await page.getByRole("button", { name: "Tất cả nguồn" }).click();
  await page
    .getByRole("button", { name: /^Thao tác với / })
    .first()
    .click();
  await page.getByRole("menuitem", { name: "Khớp với giao dịch" }).click();
  const panel = page.getByTestId("match-panel");
  await expect(panel.getByRole("heading", { name: "Khớp với giao dịch" })).toBeVisible();
  await expect(panel.getByTestId("match-source")).toBeVisible();
  await panel.getByRole("button", { name: "Tìm giao dịch", exact: true }).click();
  await expect(panel.getByLabel("Khoảng ngày quanh ngày kế hoạch")).toBeVisible();
  await expectNoSeriousA11yViolations(page, "[data-testid=match-panel]");
  // UI2-2: chưa chọn ứng viên thì chưa xác nhận được.
  await expect(panel.getByTestId("match-confirm")).toBeDisabled();
});

test("Định kỳ: danh sách, thêm lịch có xem trước ba lần đầu, bỏ qua một lần", async ({ page }) => {
  await page.goto("/dong-tien?tab=dinh-ky");
  await expect(page.getByTestId("recurring-tab")).toContainText("Internet gia đình");
  await page.getByTestId("add-recurring").click();
  const form = page.getByTestId("recurring-form");
  await form.getByLabel("Tên lịch").fill("Tiền điện");
  await form.getByLabel("Số tiền (JPY)").fill("6800");
  await form.getByLabel("Tài khoản", { exact: true }).selectOption({ index: 1 });
  await form.getByLabel("Ngày trong tháng").fill("31");
  await expect(form.getByTestId("recurring-preview")).toContainText("Các ngày đến hạn");
  await expectNoSeriousA11yViolations(page, "[data-testid=recurring-form]");
  await form.getByRole("button", { name: "Lưu lịch" }).click();
  await expect(page.getByText("Đã lưu lịch.")).toBeVisible();
  await expect(page.getByTestId("recurring-tab")).toContainText("Tiền điện");

  // Seed đã bỏ qua lần đầu sau hôm nay: chọn lần đầu còn nút "Bỏ qua lần này".
  const occButtons = page.getByRole("button", { name: /Phòng tập ngày .*, mở chi tiết/ });
  const occ = page.getByTestId("occurrence-panel");
  for (let i = 0; i < (await occButtons.count()); i++) {
    await occButtons.nth(i).click();
    if (await occ.getByTestId("occ-skip").isVisible()) break;
    await page.keyboard.press("Escape");
  }
  await occ.getByTestId("occ-skip").click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Khoản này sẽ rời dự báo.");
  await expect(dialog.getByRole("button", { name: "Quay lại" })).toBeFocused();
  await dialog.getByRole("button", { name: "Bỏ qua lần này" }).click();
  await expect(page.getByText(/Đã bỏ qua lần ngày/)).toBeVisible();
});

test("Nếu mua món này?: xem trước không ghi, đóng giữ nguyên dữ liệu", async ({ page }, info) => {
  if (info.project.name === "mobile") {
    await page.goto("/dong-tien");
    await page.getByTestId("open-simulation-mobile").click();
    await expect(page).toHaveURL(/\/dong-tien\/mo-phong/);
  } else {
    await page.goto("/dong-tien");
    await page.getByTestId("open-simulation").click();
  }
  const form = page.getByTestId("simulation-form");
  await form.getByLabel("Tên món").fill("Tai nghe");
  await form.getByLabel("Số tiền (JPY)").fill("12000");
  await form.getByLabel("Danh mục").selectOption({ label: "Mua sắm" });
  await form.getByLabel("Tài khoản thanh toán").selectOption({ index: 1 });
  const result = page.getByTestId("simulation-result");
  await expect(result.getByTestId("sim-available")).toBeVisible();
  await expect(result).toContainText("Số dư thấp nhất sau khi mua");
  await expectNoSeriousA11yViolations(page, "[data-testid=simulation-form]");
  await form.getByTestId("sim-continue").click();
  await expect(page.getByTestId("simulation-confirm")).toContainText("Chưa mua?");
  await page.getByTestId("sim-choose-plan").click();
  await expect(page.getByTestId("sim-plan-summary")).toContainText("Ngày mua");
  await page.getByTestId("sim-save-plan").click();
  await expect(page.getByText("Đã lưu khoản mua dự kiến.")).toBeVisible();
});

test("Kế hoạch: lần định kỳ ảo (D19) hiện trong danh sách, khớp sẽ ghi lần đó rồi mở ngăn khớp", async ({
  page,
}) => {
  // Thao tác bỏ qua ở test trước đồng bộ cả luật; nạp lại seed để có lần ảo (D19).
  reseed();
  await page.goto("/dong-tien?tab=ke-hoach");
  await expect(page.getByTestId("plan-tab")).toBeVisible();
  const virtual = page.getByTestId("virtual-list");
  await expect(virtual).toContainText("Từ lịch định kỳ");
  await virtual.getByRole("button", { name: "Khớp với giao dịch" }).first().click();
  await expect(page.getByTestId("match-panel").getByTestId("match-source")).toBeVisible();
});

test("Giao dịch → Khớp với kế hoạch", async ({ page }) => {
  await page.goto("/giao-dich");
  await openMatchFromTransactions(page);
  const panel = page.getByTestId("transaction-match-panel");
  await expect(panel.getByRole("heading", { name: "Khớp với kế hoạch" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Xác nhận khớp" })).toBeVisible();
  await expectNoSeriousA11yViolations(page, "[data-testid=transaction-match-panel]");
});

test("D20: khớp với giao dịch khác số tiền bắt buộc chọn phần còn lại", async ({ page }) => {
  reseed();
  await page.goto("/dong-tien?tab=ke-hoach");
  // Kế hoạch chi trên ngân hàng: có giao dịch chi khác số tiền trong ±31 ngày.
  await page.getByRole("button", { name: "Thao tác với Tiền điện" }).first().click();
  await page.getByRole("menuitem", { name: "Khớp với giao dịch" }).click();
  const panel = page.getByTestId("match-panel");
  await panel.getByRole("button", { name: "Tìm giao dịch", exact: true }).click();
  await panel.getByLabel("Khoảng ngày quanh ngày kế hoạch").selectOption("31");
  const radios = panel.getByRole("radio");
  await expect(radios.first()).toBeVisible();
  // Chọn ứng viên đầu tiên có số tiền khác kế hoạch.
  const n = await radios.count();
  for (let i = 0; i < n; i++) {
    await radios.nth(i).check();
    if (await panel.getByTestId("remainder-choice").or(panel.getByTestId("match-over")).isVisible())
      break;
  }
  const choice = panel.getByTestId("remainder-choice");
  if (await choice.isVisible()) {
    await panel.getByTestId("match-confirm").click();
    await expect(choice.getByRole("alert")).toContainText(
      "Chọn giữ phần còn lại hoặc đóng kế hoạch",
    );
    await choice.getByRole("radio", { name: /vẫn dự kiến/ }).check();
    await expect(panel.getByTestId("match-impact")).toContainText("phần còn lại");
  } else {
    await expect(panel.getByTestId("match-over")).toContainText("khớp đủ");
  }
  await expectNoSeriousA11yViolations(page, "[data-testid=match-panel]");
});
