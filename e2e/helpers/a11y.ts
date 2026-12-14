import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/** Quét axe (WCAG 2.x A/AA); không cho phép vi phạm mức serious/critical. */
export async function expectNoSeriousA11yViolations(page: Page, include?: string) {
  let builder = new AxeBuilder({ page }).withTags([
    "wcag2a",
    "wcag2aa",
    "wcag21a",
    "wcag21aa",
    "wcag22aa",
  ]);
  if (include) builder = builder.include(include);
  // Đợi các hiệu ứng CSS/Web Animations đang chạy (mờ dần, trượt vào) kết thúc: axe đo màu
  // lúc phần tử còn trong suốt một phần sẽ báo sai tương phản (lỗi chập chờn trên máy chậm).
  await page
    .waitForFunction(
      () =>
        document
          .getAnimations()
          .every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
      undefined,
      { timeout: 3_000 },
    )
    .catch(() => undefined);
  const results = await builder.analyze();
  const serious = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  const summary = serious.map(
    (v) =>
      `${v.id} (${v.impact}): ${v.help}\n  ${v.nodes
        .slice(0, 3)
        .map((n) => n.target.join(" "))
        .join("\n  ")}`,
  );
  expect(serious, summary.join("\n")).toEqual([]);
}

/** Ghi lỗi console/trang (CSP, hydration…) để kiểm cuối test. */
export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}
