import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

/**
 * CSP KHÔNG ở đây: nonce theo request nên được dựng trong `src/proxy.ts` (`src/lib/csp.ts`).
 * Các header tĩnh còn lại giữ ở đây.
 */
const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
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
  // Đợt 3: nhập CSV (≤ 5 MB, gửi base64) và khôi phục JSON đi qua server action.
  experimental: { serverActions: { bodySizeLimit: "8mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
