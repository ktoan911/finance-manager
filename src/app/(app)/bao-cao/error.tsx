"use client";

import { ErrorState } from "@/components/states/error-state";

/** Lỗi báo cáo: giữ tiêu đề, cho thử lại (copy-vi-wave3 "Chưa tải được báo cáo."). */
export default function ReportError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-page font-bold tracking-tight lg:text-page-lg">Báo cáo</h1>
      <ErrorState part="báo cáo" onRetry={reset} />
    </div>
  );
}
