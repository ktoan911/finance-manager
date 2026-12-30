import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./helpers/a11y";
import { loginAsOwner } from "./helpers/auth";
import { reseed } from "./helpers/db";

test.beforeAll(() => reseed());

test.beforeEach(async ({ page }) => {
  await loginAsOwner(page);
});

test("Dòng tiền: tiền vào, đã chi, còn lại, định kỳ sắp tới (D66)", async ({ page }) => {
  await page.goto("/dong-tien");
  await expect(page.getByRole("heading", { level: 1, name: "Dòng tiền" })).toBeVisible();
  const yen = async (id: string) => {
    const text = (await page.getByTestId(id).textContent()) ?? "";
    const m = /(−?)¥([\d.]+)/.exec(text)!;
    return Number(m[2]!.replaceAll(".", "")) * (m[1] ? -1 : 1);
  };
  const [moneyIn, spent, remaining] = [
    await yen("cf-in"),
    await yen("cf-spent"),
    await yen("cf-remaining"),
  ];
  expect(moneyIn).toBeGreaterThan(0);
  expect(spent).toBeGreaterThan(0);
  expect(remaining).toBeLessThanOrEqual(moneyIn - spent);
  await expect(page.getByTestId("cf-upcoming")).toContainText("Sắp chi");
  await expect(page.getByTestId("cf-upcoming")).toContainText("Sắp thu");
  // Màn cũ đã bỏ hẳn.
  await expect(page.getByTestId("forecast-chart")).toHaveCount(0);
  await expect(page.getByText("Còn tiêu được đến kỳ lương")).toHaveCount(0);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expectNoSeriousA11yViolations(page);

  // Bấm một nguồn để xem từng khoản.
  const source = page.getByTestId("cf-sources").locator("details").first();
  await source.locator("summary").click();
  await expect(source.getByRole("listitem").first()).toBeVisible();
});

test("Dòng tiền: mở quản lý định kỳ và thêm khoản sắp thu/chi", async ({ page }) => {
  await page.goto("/dong-tien");
  await page.getByTestId("manage-recurring").click();
  await expect(page.getByTestId("recurring-tab")).toBeVisible();
  await page.getByTestId("tab-ke-hoach").click();
  await page.getByTestId("add-planned").click();
  const sheet = page.getByTestId("planned-sheet");
  await sheet.getByLabel("Tên khoản").fill("Tiền điện thoại");
  await sheet.getByLabel("Số tiền (JPY)").fill("3000");
  await sheet.getByLabel("Tài khoản").selectOption({ index: 1 });
  await sheet.getByRole("button", { name: "Lưu kế hoạch" }).click();
  await expect(page.getByText("Đã lưu kế hoạch.")).toBeVisible();
  await page.getByTestId("tab-thang-nay").click();
  await expect(page.getByTestId("cf-other-upcoming")).toContainText("khoản khác sắp tới");
});
