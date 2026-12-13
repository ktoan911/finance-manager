"use client";

import { ErrorState } from "@/components/states/error-state";

/**
 * Lỗi trong trang tài chính. `retry()` (Next 16.3+) tải lại dữ liệu máy chủ rồi render lại,
 * khác `reset()` chỉ render lại phía client (FE-7).
 */
export default function AppError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return <ErrorState part="trang này" onRetry={retry} />;
}
