import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` ném lỗi ngoài React Server; trong test thay bằng module rỗng.
      "server-only": fileURLToPath(new URL("./tests/support/server-only.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    exclude: ["node_modules", ".next", "tests/e2e/**"],
    // Cố định múi giờ máy chạy test khác Tokyo để bắt lỗi "tự cộng +9 giờ".
    env: { TZ: "America/Los_Angeles" },
  },
});
