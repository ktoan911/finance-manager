import { getServerEnv } from "@/server/env";

/** Chỉ chạy ở Node.js runtime (được `src/instrumentation.ts` import động). */
export function assertServerEnvOrExit(): void {
  try {
    getServerEnv();
  } catch (error) {
    // Next chỉ log lỗi của hook rồi vẫn chạy và trả 500; thoát hẳn để `next start` thật sự từ chối khởi động.
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
