import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

/**
 * CSP (lớp phòng thủ cho trang tài chính công khai).
 * Ngoại lệ và lý do:
 * - script-src 'unsafe-inline': Next App Router chèn script inline (bootstrap, dữ liệu RSC). Dùng nonce
 *   cần proxy đặt header cho mọi response; chưa làm (rủi ro còn lại ghi ở docs/deploy.md).
 * - script-src 'unsafe-eval' CHỈ ở dev: React/Turbopack dev cần eval. Production không có.
 * - style-src 'unsafe-inline': Recharts, Radix và Sonner đặt style inline (thuộc tính style).
 * - img-src data: blob: : biểu tượng/ảnh SVG nhúng và canvas xuất ảnh; không cho https: bên ngoài.
 * - connect-src 'self' (+ ws: ở dev cho HMR): app chỉ gọi API cùng origin; Google OAuth là chuyển hướng
 *   cấp trang, không phải fetch.
 * - font-src 'self': next/font tự host font tại build.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProd ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${isProd ? "" : " ws: wss:"}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ...(isProd
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // libSQL client dùng native binding: không bundle, để Node.js runtime tự nạp (D1).
  serverExternalPackages: ["@libsql/client", "libsql"],
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
