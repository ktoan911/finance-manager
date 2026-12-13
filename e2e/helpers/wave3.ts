import type { Page } from "@playwright/test";
import { expectNoSeriousA11yViolations } from "./a11y";

/** Quét axe sau khi dời chuột khỏi nút vừa bấm (tránh trạng thái hover làm giảm tương phản). */
export async function a11y(page: Page, include?: string): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(200);
  await expectNoSeriousA11yViolations(page, include);
}
