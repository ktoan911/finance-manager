import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerEnv } from "@/server/env";
import { isAgentContext } from "./agent-context";
import { getAuth } from "./auth";
import { privateJson } from "./http";
import { checkOwner, type OwnerCheck, type OwnerDeniedCode } from "./owner-session";

export type { OwnerSession, OwnerDeniedCode } from "./owner-session";
import type { OwnerSession } from "./owner-session";

/** Đọc session hiện tại từ cookie của request và đối chiếu với OWNER_EMAIL. */
async function currentOwnerCheck(): Promise<OwnerCheck> {
  // D60: đang chạy trong /api/agent, khóa HUB_API_KEY đã được kiểm.
  if (isAgentContext()) {
    return {
      ok: true,
      session: { userId: "agent", email: getServerEnv().OWNER_EMAIL, name: null },
    };
  }
  const auth = await getAuth();
  const raw = await auth.api.getSession({ headers: await headers() });
  return checkOwner(raw, getServerEnv().OWNER_EMAIL);
}

/**
 * Cổng cho page, layout, query và action.
 * Không đăng nhập hoặc không phải chủ sở hữu → redirect `/login` (không trả dữ liệu).
 * Mọi hàm trong src/server/queries|actions phải `await requireOwner()` TRƯỚC mọi truy cập dữ liệu.
 */
export async function requireOwner(): Promise<OwnerSession> {
  const result = await currentOwnerCheck();
  if (!result.ok) {
    redirect(result.code === "FORBIDDEN" ? "/login?error=forbidden" : "/login");
  }
  return result.session;
}

export type ActionAuthResult =
  | { ok: true; session: OwnerSession }
  | { ok: false; error: { code: OwnerDeniedCode; message: string } };

/**
 * Biến thể cho server action trả `Result` thay vì redirect:
 * `const auth = await requireOwnerForAction(); if (!auth.ok) return auth;`
 * (`{ ok: false, error: { code, message } }` khớp hình dạng Result lỗi.)
 */
export async function requireOwnerForAction(): Promise<ActionAuthResult> {
  const result = await currentOwnerCheck();
  if (!result.ok) return { ok: false, error: { code: result.code, message: result.message } };
  return result;
}

export type RouteAuthResult =
  { ok: true; session: OwnerSession } | { ok: false; response: Response };

/**
 * Cổng cho route handler: không phải chủ sở hữu → 401/403 JSON `private, no-store`.
 * `const auth = await requireOwnerForRoute(); if (!auth.ok) return auth.response;`
 */
export async function requireOwnerForRoute(): Promise<RouteAuthResult> {
  const result = await currentOwnerCheck();
  if (result.ok) return result;
  return {
    ok: false,
    response: privateJson(
      { error: { code: result.code, message: result.message } },
      { status: result.code === "UNAUTHORIZED" ? 401 : 403 },
    ),
  };
}
