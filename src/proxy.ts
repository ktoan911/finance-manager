import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { buildCsp, generateNonce } from "@/lib/csp";
import { legacyRedirectTarget } from "@/lib/ui/legacy-redirects";

const isProd = process.env.NODE_ENV === "production";

function isPublicPath(pathname: string): boolean {
  // D36: /api/cron do Vercel Cron gọi (không cookie); route tự kiểm CRON_SECRET.
  // D60: /api/agent do app quản lý gọi (không cookie); route tự kiểm HUB_API_KEY.
  // D38: /sw.js (service worker nhận báo về điện thoại) là file tĩnh công khai.
  return pathname === "/sw.js" || /^\/(login|dang-ky|api\/auth|api\/cron|api\/agent)(\/|$)/.test(pathname);
}

/**
 * 1) Đặt CSP có nonce theo từng request (Next đọc nonce từ header CSP của request để gắn vào script nội bộ).
 * 2) Chuyển hướng UX cho người chưa có cookie session. Phần này KHÔNG phải ranh giới bảo mật:
 *    mọi page/query/action/route vẫn tự gọi requireOwner* (D8).
 */
export function proxy(request: NextRequest) {
  const nonce = generateNonce();
  const csp = buildCsp(nonce, isProd);
  const { pathname } = request.nextUrl;

  const withCsp = (res: NextResponse) => {
    res.headers.set("Content-Security-Policy", csp);
    return res;
  };

  if (!isPublicPath(pathname) && !getSessionCookie(request)) {
    if (pathname.startsWith("/api/")) {
      return withCsp(
        NextResponse.json(
          { error: { code: "UNAUTHORIZED", message: "Bạn cần đăng nhập." } },
          { status: 401, headers: { "Cache-Control": "private, no-store" } },
        ),
      );
    }
    return withCsp(NextResponse.redirect(new URL("/login", request.url)));
  }

  // D31: Tổng quan đã gộp vào Trang chủ → 307 thật (không chờ stream layout).
  const legacy = legacyRedirectTarget(pathname, request.nextUrl.searchParams);
  if (legacy) return withCsp(NextResponse.redirect(new URL(legacy, request.url), 307));

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  return withCsp(NextResponse.next({ request: { headers: requestHeaders } }));
}

/**
 * Chạy trên mọi trang/route (kể cả /login để có nonce và đường dẫn có dấu chấm như /api/export.csv).
 * Chỉ loại asset tĩnh thật: /_next/static, /_next/image và file ảnh/font/văn bản có đuôi cụ thể (SEC-8).
 */
export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|txt|webmanifest)$).*)",
  ],
};
