import "server-only";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { BetterAuthPlugin } from "better-auth";
import { assertDevLoginSafe, isDevLoginEnabled } from "./owner";

export const DEV_LOGIN_PATH = "/dev-login";

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Host (hostname[:port]) cho phép: loopback hoặc host của BETTER_AUTH_URL. */
export function isAllowedDevHost(host: string | null | undefined, baseUrl?: string): boolean {
  if (!host) return false;
  let hostname: string;
  try {
    hostname = new URL(`http://${host}`).hostname;
  } catch {
    return false;
  }
  if (LOOPBACK_HOSTNAMES.has(hostname)) return true;
  if (!baseUrl) return false;
  try {
    return new URL(baseUrl).host === host;
  } catch {
    return false;
  }
}

/**
 * Chặn CSRF / DNS rebinding / truy cập từ LAN cho đăng nhập dev (SEC-1):
 * - Host của request (URL và header) phải là loopback hoặc khớp BETTER_AUTH_URL;
 * - nếu có Origin thì phải cùng host với request; nếu có Sec-Fetch-Site thì chỉ nhận same-origin/none.
 * Request lập trình (curl, Playwright APIRequestContext) không gửi Origin/Sec-Fetch-Site nên vẫn qua.
 */
export function isDevLoginRequestAllowed(request: Request | undefined, baseUrl?: string): boolean {
  if (!request) return false;
  const url = new URL(request.url);
  if (!isAllowedDevHost(url.host, baseUrl)) return false;
  const hostHeader = request.headers.get("host");
  if (hostHeader && !isAllowedDevHost(hostHeader, baseUrl)) return false;
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (new URL(origin).host !== (hostHeader ?? url.host)) return false;
    } catch {
      return false;
    }
  }
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return false;
  return true;
}

/**
 * Plugin đăng nhập dev (D8): POST /api/auth/dev-login tạo session cho OWNER_EMAIL.
 * Chỉ được đăng ký khi isDevLoginEnabled; endpoint kiểm lại lúc chạy (phòng thủ nhiều lớp).
 * Dùng cho e2e Playwright và chụp màn hình, không cần Google.
 */
export function devLoginPlugin(opts: {
  ownerEmail: string;
  /** BETTER_AUTH_URL, cho phép host này ngoài loopback. */
  baseUrl?: string | undefined;
  env: { NODE_ENV?: string | undefined; AUTH_DEV_LOGIN?: string | undefined };
}): BetterAuthPlugin {
  assertDevLoginSafe(opts.env);
  return {
    id: "dev-login",
    endpoints: {
      devLogin: createAuthEndpoint(DEV_LOGIN_PATH, { method: "POST" }, async (ctx) => {
        if (!isDevLoginEnabled(opts.env)) {
          throw new APIError("NOT_FOUND", { message: "Not found" });
        }
        if (!isDevLoginRequestAllowed(ctx.request, opts.baseUrl)) {
          throw new APIError("FORBIDDEN", {
            message: "Dev login chỉ cho request cùng origin từ localhost",
          });
        }
        const adapter = ctx.context.internalAdapter;
        const existing = await adapter.findUserByEmail(opts.ownerEmail);
        let user = existing?.user;
        if (!user) {
          user = await adapter.createUser(
            {
              email: opts.ownerEmail,
              name: "Chủ sở hữu (dev)",
              emailVerified: true,
            },
            { method: "dev-login" },
          );
        } else if (!user.emailVerified) {
          user = (await adapter.updateUser(user.id, { emailVerified: true })) ?? user;
        }
        const session = await adapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ ok: true, email: user.email });
      }),
    },
  } satisfies BetterAuthPlugin;
}
