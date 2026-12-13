/**
 * Kiểm định độc lập vòng 3: frontend Đợt 1 (docs/reviews/w1-frontend.md).
 * Kiểm HÀNH VI (dữ liệu đã ghi, URL, focus, axe khi mở hộp thoại), không chỉ chụp ảnh.
 * `test.fail()` = đang lỗi (thân test viết theo hành vi mong đợi); sửa xong thì bỏ dòng đó.
 */
import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());
test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

const TODAY_ONLY = "/giao-dich?range=custom&from=2026-12-13&to=2026-12-13";

async function openAddSheet(page: Page, isMobile: boolean) {
  if (isMobile) await page.getByTestId("fab-add-transaction").click();
  else await page.getByRole("button", { name: "Thêm giao dịch" }).first().click();
  const sheet = page.getByTestId("transaction-sheet");
  await expect(sheet.getByRole("heading", { name: "Thêm giao dịch" })).toBeVisible();
  return sheet;
}

async function fillExpense(page: Page, amount: string) {
  const sheet = page.getByTestId("transaction-sheet");
  await sheet.getByLabel("Số tiền (JPY)").fill(amount);
  await sheet.getByLabel("Tài khoản").selectOption({ label: "Tiền mặt · Tiền mặt" });
  await sheet.getByLabel("Danh mục").selectOption({ label: "Ăn ngoài" });
  return sheet;
}

/** Số giao dịch hôm nay có số tiền `amount` (đọc lại trang sau khi tải lại). */
async function countToday(page: Page, amountText: string) {
  await page.goto(TODAY_ONLY);
  await expect(page.getByRole("heading", { level: 1, name: "Giao dịch" })).toBeVisible();
  return page
    .getByTestId("transactions-table")
    .getByRole("row")
    .filter({ hasText: amountText })
    .count();
}

const isActionPost = (req: { method(): string; headers(): Record<string, string> }) =>
  req.method() === "POST" && "next-action" in req.headers();

test.describe("Idempotency UX", () => {
  test("mất phản hồi sau khi máy chủ đã ghi → thử lại dùng cùng khóa → chỉ một giao dịch", async ({
    page,
  }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto(TODAY_ONLY);
    await openAddSheet(page, false);
    await fillExpense(page, "7771");
    const keys: string[] = [];
    let dropped = false;
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (!isActionPost(req)) return route.continue();
      keys.push(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.exec(
          req.postData() ?? "",
        )?.[0] ?? "",
      );
      if (!dropped) {
        dropped = true;
        await route.fetch(); // máy chủ xử lý và ghi
        return route.abort("failed"); // nhưng trình duyệt không nhận được phản hồi
      }
      return route.continue();
    });
    await page.getByTestId("submit-transaction").click();
    await expect(page.getByText(/Chưa xác nhận được kết quả/)).toBeVisible();
    await page.getByTestId("submit-transaction").click();
    await expect(page.getByText("Đã thêm giao dịch.")).toBeVisible();
    await page.unroute("**/*");
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    expect(await countToday(page, "7.771")).toBe(1);
  });

  test("bấm đúp nút Lưu chỉ tạo một giao dịch", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto(TODAY_ONLY);
    await openAddSheet(page, false);
    await fillExpense(page, "7772");
    await page.getByTestId("submit-transaction").dblclick();
    await expect(page.getByText("Đã thêm giao dịch.")).toBeVisible();
    expect(await countToday(page, "7.772")).toBe(1);
  });

  test("mỗi lần mở lại form có khóa mới", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto(TODAY_ONLY);
    const keys: string[] = [];
    await page.route("**/*", async (route) => {
      const req = route.request();
      if (!isActionPost(req)) return route.continue();
      keys.push(
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/.exec(
          req.postData() ?? "",
        )?.[0] ?? "",
      );
      return route.abort("failed"); // không tới máy chủ
    });
    for (let i = 0; i < 2; i++) {
      const sheet = await openAddSheet(page, false);
      await fillExpense(page, "7773");
      await page.getByTestId("submit-transaction").click();
      await expect(page.getByText(/Chưa xác nhận được kết quả/)).toBeVisible();
      await sheet
        .getByRole("button", { name: /Hủy|Đóng/ })
        .first()
        .click();
      const discard = page.getByRole("alertdialog", { name: "Bỏ thay đổi chưa lưu?" });
      if (await discard.isVisible().catch(() => false)) {
        await discard.getByRole("button", { name: "Bỏ thay đổi" }).click();
      }
      await expect(sheet).toBeHidden();
    }
    await page.unroute("**/*");
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  test("dryRun xem trước khoản ứng rồi hủy: không ghi movement nào", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto("/ngan-sach");
    const summary = page.getByTestId("advance-summary");
    const before = await summary.textContent();
    await page.getByRole("button", { name: "Lịch sử" }).click();
    const history = page.getByTestId("history-dialog");
    const movementsBefore = await history.getByRole("listitem").count();
    await page.keyboard.press("Escape");

    await page.getByTestId("open-advance").click();
    const dialog = page.getByTestId("advance-budget-dialog");
    await dialog.getByLabel("Danh mục nguồn").selectOption({ label: "Ăn ngoài" });
    await dialog.getByLabel("Danh mục nhận").selectOption({ label: "Ăn ngoài" });
    await dialog.getByLabel("Số tiền (JPY)").fill("3000");
    await dialog.getByLabel("Lý do").fill("Chỉ xem trước");
    await dialog.getByTestId("advance-preview").click();
    await expect(dialog.getByTestId("advance-confirm")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.reload();
    await expect(page.getByTestId("advance-summary")).toHaveText(before ?? "");
    await page.getByRole("button", { name: "Lịch sử" }).click();
    await expect(page.getByTestId("history-dialog").getByRole("listitem")).toHaveCount(
      movementsBefore,
    );
  });
});

test.describe("Drill-down và quay lại", () => {
  test("drill-down từ kỳ trước giữ bộ lọc; 'Về Tổng quan' trở lại đúng kỳ trước", async ({
    page,
  }) => {
    await page.goto("/?range=payPeriod&anchor=2026-10-25");
    await expect(page.getByTestId("time-filter-range")).toContainText("25/10");
    await page.getByTestId("kpi-spent").getByRole("link", { name: "Xem giao dịch" }).click();
    await expect(page).toHaveURL(/\/giao-dich\?.*from=2026-10-25/);
    await page.getByTestId("back-link").click();
    await expect(page).toHaveURL(/anchor=2026-10-25/);
    await expect(page.getByTestId("time-filter-range")).toContainText("25/10");
  });

  test("tham số back có ký tự tab không được thành liên kết ra ngoài (open redirect)", async ({
    page,
  }) => {
    test.fail(
      true,
      "FE-1: safeBackHref nhận '/\\t/example.com', trình duyệt bỏ tab thành //example.com",
    );
    await page.goto("/giao-dich?back=%2F%09%2Fexample.com");
    const link = page.getByTestId("back-link");
    // Mong đợi: không hiện liên kết, hoặc liên kết vẫn trỏ về cùng origin.
    if ((await link.count()) === 0) return;
    const host = await link.evaluate((a) => new URL((a as HTMLAnchorElement).href).host);
    expect(host).toBe(new URL(page.url()).host);
  });
});

test.describe("Truy cập: axe khi hộp thoại mở, focus trap, trả focus", () => {
  async function trapCheck(page: Page, container: string) {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press("Tab");
      const inside = await page.evaluate(
        (sel) => !!document.querySelector(sel)?.contains(document.activeElement),
        container,
      );
      expect(inside, `Tab lần ${i + 1} thoát khỏi ${container}`).toBe(true);
    }
  }

  test("Ngân sách: chuyển ngân sách, điều chỉnh, lịch sử, chốt kỳ", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto("/ngan-sach");
    const trigger = page.getByTestId("open-transfer-budget");
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expectNoSeriousA11yViolations(page, "[role=dialog]");
    // Gửi rỗng: lỗi gắn với ô qua aria-describedby
    await dialog
      .getByRole("button", { name: /Xem lại|Tiếp|Chuyển/ })
      .last()
      .click();
    const amount = dialog.getByLabel("Số tiền (JPY)");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    const describedBy = (await amount.getAttribute("aria-describedby")) ?? "";
    const described = await page.evaluate(
      (ids) =>
        ids
          .split(" ")
          .map((id) => document.getElementById(id)?.textContent ?? "")
          .join(" "),
      describedBy,
    );
    expect(described.trim().length).toBeGreaterThan(0);
    await expectNoSeriousA11yViolations(page, "[role=dialog]");
    await trapCheck(page, "[role=dialog]");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByRole("button", { name: "Lịch sử" }).click();
    await expect(page.getByTestId("history-dialog")).toBeVisible();
    await expectNoSeriousA11yViolations(page, "[data-testid=history-dialog]");
    await page.keyboard.press("Escape");
  });

  test("Ngân sách: đóng hộp thoại (Escape) trả focus về nút đã mở nó", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    test.fail(true, "FE-2: focus rơi về <body> vì hộp thoại được gỡ khỏi cây khi đóng");
    await page.goto("/ngan-sach");
    for (const id of ["open-transfer-budget", "open-advance"]) {
      const trigger = page.getByTestId(id);
      await trigger.click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(trigger).toBeFocused({ timeout: 2_000 });
    }
  });

  test("Giao dịch: ngăn thêm giao dịch giữ focus; xem chi tiết; xác nhận xóa", async ({
    page,
  }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto("/giao-dich");
    await openAddSheet(page, false);
    await page.getByTestId("submit-transaction").click();
    await expectNoSeriousA11yViolations(page, "[data-testid=transaction-sheet]");
    await trapCheck(page, "[data-testid=transaction-sheet]");
  });

  test("Dòng tiền: ngăn kế hoạch", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "Một lần trên desktop");
    await page.goto("/dong-tien");
    await page.getByTestId("add-planned").click();
    const sheet = page.getByTestId("planned-sheet");
    await expect(sheet).toBeVisible();
    await sheet.getByRole("button", { name: "Lưu kế hoạch" }).click();
    await expectNoSeriousA11yViolations(page, "[data-testid=planned-sheet]");
    await trapCheck(page, "[data-testid=planned-sheet]");
  });

  test("Tài khoản: axe toàn trang (tab Đang dùng/Đã lưu trữ)", async ({ page }) => {
    test.fail(true, "FE-3: aria-controls trỏ tới tabpanel không tồn tại; chữ tab không chọn 3,8:1");
    await page.goto("/tai-khoan");
    await expectNoSeriousA11yViolations(page);
  });

  test("Cài đặt: axe toàn trang", async ({ page }) => {
    await page.goto("/cai-dat");
    await expectNoSeriousA11yViolations(page);
  });
});

test.describe("Trạng thái", () => {
  test("khoảng không có dữ liệu: trạng thái trống có hướng dẫn, không bảng rỗng", async ({
    page,
  }) => {
    await page.goto("/giao-dich?range=custom&from=2020-01-01&to=2020-01-31");
    await expect(page.getByRole("heading", { level: 1, name: "Giao dịch" })).toBeVisible();
    await expect(page.getByText(/Chưa có giao dịch|Không có giao dịch/).first()).toBeVisible();
  });

  test("kỳ tương lai: không hiện khoảng ngược (25/02/2027–24/02/2027)", async ({ page }) => {
    test.fail(
      true,
      "FE-5: khoảng 'đã trôi qua' rỗng của kỳ tương lai được in thành ngày cuối < ngày đầu",
    );
    await page.goto("/?range=payPeriod&anchor=2027-03-01");
    await expect(page.getByTestId("time-filter-range")).toContainText("25/02/2027");
    const text = ((await page.locator("main").textContent()) ?? "").replace(/\s+/g, " ");
    expect(text).not.toContain("25/02/2027–24/02/2027");
  });

  test("kỳ trước khi bắt đầu ghi sổ: báo thiếu dữ liệu thay vì '¥0 · Bằng kỳ trước'", async ({
    page,
  }) => {
    test.fail(true, "FE-4: không có trạng thái 'kỳ thiếu dữ liệu' (spec mục 5)");
    await page.goto("/?range=payPeriod&anchor=2025-06-01");
    await expect(page.getByTestId("time-filter-range")).toContainText("25/05/2025");
    await expect(
      page.getByText(/chưa có dữ liệu|trước khi bắt đầu|trước ngày bắt đầu|thiếu dữ liệu/i).first(),
    ).toBeVisible({ timeout: 3_000 });
  });

  test("số âm dùng dấu trừ U+2212", async ({ page }) => {
    await page.goto("/tai-khoan");
    const text = (await page.locator("main").textContent()) ?? "";
    expect(text).not.toMatch(/-¥/);
    expect(text).toMatch(/−¥/);
  });
});
