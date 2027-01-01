import { expect, type Page } from "@playwright/test";
/** Mở "Khớp với kế hoạch" ở giao dịch đầu tiên chưa khớp (bỏ qua dòng đã khớp/điều chỉnh). */
export async function openMatchFromTransactions(page: Page) {
  const menus = page.getByRole("button", { name: /^Thao tác với / });
  // Trang stream + hydrate: chờ có dòng và menu mở được thật rồi mới dò từng dòng.
  await expect(menus.first()).toBeVisible();
  const n = Math.min(await menus.count(), 12);
  for (let i = 0; i < n; i++) {
    await expect(async () => {
      if (!(await page.getByRole("menu").isVisible())) await menus.nth(i).click();
      await expect(page.getByRole("menu")).toBeVisible({ timeout: 500 });
    }).toPass();
    const item = page.getByRole("menuitem", { name: "Khớp với kế hoạch" });
    if (await item.isVisible()) {
      await item.click();
      return;
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toBeHidden();
  }
  throw new Error("Không có giao dịch nào để khớp");
}
