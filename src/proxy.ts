import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * CHỈ để chuyển hướng UX cho người chưa có cookie session. KHÔNG phải ranh giới bảo mật:
 * mọi page/query/action/route vẫn tự gọi requireOwner* (D8).
 */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request)) return NextResponse.next();

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: { code: "UNAUTHORIZED", message: "Bạn cần đăng nhập." } },
      { status: 401, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  // Loại trừ /login, /api/auth/**, asset tĩnh của Next và file có đuôi (ảnh, favicon…).
  matcher: ["/((?!login(?:/|$)|api/auth(?:/|$)|_next/static|_next/image|favicon\\.ico|.*\\..*).*)"],
};
