import type { Page } from "@playwright/test";
/** Mở "Khớp với kế hoạch" ở giao dịch đầu tiên chưa khớp (bỏ qua dòng đã khớp/điều chỉnh). */
export async function openMatchFromTransactions(page: Page) {
  const menus = page.getByRole("button", { name: /^Thao tác với / });
  const n = Math.min(await menus.count(), 12);
  for (let i = 0; i < n; i++) {
    await menus.nth(i).click();
    const item = page.getByRole("menuitem", { name: "Khớp với kế hoạch" });
    if (await item.isVisible()) {
      await item.click();
      return;
    }
    await page.keyboard.press("Escape");
  }
  throw new Error("Không có giao dịch nào để khớp");
}
