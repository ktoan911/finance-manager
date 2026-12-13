/**
 * Kiểm định vòng 3 (docs/reviews/w1-frontend.md): bản build production + CSP nonce trên các trang
 * ĐÃ ĐĂNG NHẬP (csp.spec.ts chỉ kiểm /login). Không có đăng nhập dev ở production, nên test tạo
 * session chủ sở hữu trực tiếp trong DB e2e và ký cookie bằng BETTER_AUTH_SECRET của cấu hình e2e.
 * Chạy trong dự án `prod-csp` (khớp /csp\.spec\.ts/), cần `pnpm build` trước.
 */
import { createHmac, randomUUID } from "node:crypto";
import { createClient } from "@libsql/client";
import { expect, test } from "@playwright/test";
import { collectConsoleErrors } from "./helpers/a11y";
import { E2E_DB_URL } from "./helpers/db";

const SECRET = "e2e-only-secret-not-for-production-0123456789";
const OWNER = "owner@example.test";

async function ownerSessionCookie(): Promise<string> {
  const db = createClient({ url: E2E_DB_URL });
  try {
    const now = Date.now();
    let user = (await db.execute({ sql: "SELECT id FROM user WHERE email = ?", args: [OWNER] }))
      .rows[0]?.id as string | undefined;
    if (!user) {
      user = randomUUID();
      await db.execute({
        sql: "INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)",
        args: [user, "Chủ (e2e)", OWNER, now, now],
      });
    }
    const token = randomUUID().replace(/-/g, "");
    await db.execute({
      sql: "INSERT INTO session (id,expires_at,token,user_id,created_at,updated_at) VALUES (?,?,?,?,?,?)",
      args: [randomUUID(), now + 3_600_000, token, user, now, now],
    });
    const sig = createHmac("sha256", SECRET).update(token).digest("base64");
    return encodeURIComponent(`${token}.${sig}`);
  } finally {
    db.close();
  }
}

test("production: trang tài chính đã đăng nhập không có lỗi CSP/hydration", async ({
  page,
  context,
  baseURL,
}) => {
  const value = await ownerSessionCookie();
  await context.addCookies([
    {
      name: "__Secure-better-auth.session_token",
      value,
      domain: new URL(baseURL!).hostname,
      path: "/",
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  const errors = collectConsoleErrors(page);
  const visited: string[] = [];
  for (const path of ["/", "/giao-dich", "/ngan-sach", "/dong-tien", "/tai-khoan", "/cai-dat"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    expect(new URL(page.url()).pathname, `${path} bị chuyển hướng`).toBe(path);
    const csp = res?.headers()["content-security-policy"] ?? "";
    expect(csp, path).toContain("'nonce-");
    expect(res?.headers()["cache-control"] ?? "", path).toMatch(/no-store/);
    await page.waitForLoadState("networkidle");
    visited.push(path);
  }
  // Mở một hộp thoại (JS client chạy được dưới CSP) rồi kiểm lỗi.
  await page.goto("/ngan-sach");
  await page.getByTestId("open-transfer-budget").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(visited).toHaveLength(6);
  expect(
    errors.filter((e) => /Content Security Policy|Refused to|Hydration|hydrat/i.test(e)),
  ).toEqual([]);
});
