import "server-only";
import { eq } from "drizzle-orm";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import * as authSchema from "@/db/auth-schema";
import { getDb } from "@/db/client";
import { getServerEnv, type ServerEnv } from "@/server/env";
import { devLoginPlugin } from "./dev-login-plugin";
import { createOwnerGates } from "./gates";
import { isDevLoginEnabled } from "./owner";

const SESSION_DAYS = 7;

async function createAuth(env: ServerEnv) {
  const db = await getDb();
  const isProd = env.NODE_ENV === "production";
  const ownerEmail = env.OWNER_EMAIL;
  const gates = createOwnerGates(ownerEmail, async (userId) => {
    const [found] = await db
      .select({ email: authSchema.user.email, emailVerified: authSchema.user.emailVerified })
      .from(authSchema.user)
      .where(eq(authSchema.user.id, userId))
      .limit(1);
    return found;
  });

  return betterAuth({
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema }),
    // Không có đăng nhập email/mật khẩu: chỉ Google (và đăng nhập dev khi được bật).
    socialProviders:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            google: {
              clientId: env.GOOGLE_CLIENT_ID,
              clientSecret: env.GOOGLE_CLIENT_SECRET,
              // Luôn cho chọn tài khoản; Google không tự dùng nhầm tài khoản khác.
              prompt: "select_account",
            },
          }
        : {},
    // SEC-13: app không gọi API Google sau khi đăng nhập, nhưng token vẫn được lưu; mã hoá khi lưu để
    // `.dump`/backup không mang token dạng rõ (khoá suy ra từ BETTER_AUTH_SECRET).
    account: { encryptOAuthTokens: true },
    session: {
      expiresIn: 60 * 60 * 24 * SESSION_DAYS,
      updateAge: 60 * 60 * 24,
      // Không cache session trong cookie: thu hồi/xoá session có hiệu lực ngay.
    },
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: isProd },
    },
    user: {
      // Lớp 1: cổng danh tính ngay trước khi tạo user / liên kết tài khoản (mọi phương thức).
      validateUserInfo: (data) => gates.validateUserInfo(data),
    },
    databaseHooks: {
      account: {
        // Better Auth không mã hoá id_token khi lưu và app không cần nó: không lưu (SEC-13).
        create: { before: async (account) => ({ data: { ...account, idToken: null } }) },
        update: { before: async (account) => ({ data: { ...account, idToken: null } }) },
      },
      user: {
        // Lớp 2: không tạo user cho người lạ.
        create: { before: (user) => gates.beforeUserCreate(user) },
      },
      session: {
        // Lớp 3: kiểm lại danh tính chủ sở hữu mỗi lần tạo session.
        create: { before: (session) => gates.beforeSessionCreate(session) },
      },
    },
    plugins: [
      ...(isDevLoginEnabled(env)
        ? [devLoginPlugin({ ownerEmail, env, baseUrl: env.BETTER_AUTH_URL })]
        : []),
      nextCookies(), // đặt cuối
    ],
  });
}

export type Auth = Awaited<ReturnType<typeof createAuth>>;

let authPromise: Promise<Auth> | undefined;

/** Instance Better Auth dùng chung (lười: `next build` không cần secret thật). */
export function getAuth(): Promise<Auth> {
  authPromise ??= createAuth(getServerEnv());
  return authPromise;
}
