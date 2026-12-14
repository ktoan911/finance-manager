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
    // Micro chỉ cho chính trang (nhập bằng giọng nói trong trợ lý, Web Speech API); trình duyệt
    // vẫn hỏi quyền người dùng. Không iframe/nguồn ngoài nào dùng được.
    value: "camera=(), microphone=(self), geolocation=(), payment=(), usb=()",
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
  // Khôi phục sao lưu gửi nội dung JSON qua server action (tối đa 10 MB ở server, `MAX_RESTORE_BYTES`).
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
