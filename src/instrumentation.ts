/**
 * Kiểm env khi server khởi động (D8, SEC-2): cấu hình sai (ví dụ AUTH_DEV_LOGIN=1 hoặc APP_FIXED_NOW ở
 * production, thiếu secret) làm `next start` thoát ngay (exit 1), thay vì chạy rồi 500 từng request.
 * Bỏ qua pha build: `next build` không cần secret thật (CI, Vercel build).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  // Hàm gọi getServerEnv() nằm ở module riêng để không bị phân tích cho Edge runtime.
  const { assertServerEnvOrExit } = await import("./instrumentation-node");
  assertServerEnvOrExit();
}
