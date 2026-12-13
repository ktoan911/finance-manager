import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // libSQL client dùng native binding: không bundle, để Node.js runtime tự nạp (D1).
  serverExternalPackages: ["@libsql/client", "libsql"],
};

export default nextConfig;
