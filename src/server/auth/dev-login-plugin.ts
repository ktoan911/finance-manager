import "server-only";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { BetterAuthPlugin } from "better-auth";
import { assertDevLoginSafe, isDevLoginEnabled } from "./owner";

export const DEV_LOGIN_PATH = "/dev-login";

/**
 * Plugin đăng nhập dev (D8): POST /api/auth/dev-login tạo session cho OWNER_EMAIL.
 * Chỉ được đăng ký khi isDevLoginEnabled; endpoint kiểm lại lúc chạy (phòng thủ nhiều lớp).
 * Dùng cho e2e Playwright và chụp màn hình, không cần Google.
 */
export function devLoginPlugin(opts: {
  ownerEmail: string;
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
