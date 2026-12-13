"use client";

import { ErrorState } from "@/components/states/error-state";

/**
 * Lỗi ở layout nhóm (ví dụ `(app)/layout.tsx` gọi DB lần đầu, FE-7): boundary của nhóm không bắt
 * được lỗi của chính layout đó, nên cần boundary ở gốc. `retry()` tải lại dữ liệu máy chủ.
 */
export default function RootError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main
      id="noi-dung"
      className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 p-4"
    >
      <h1 className="type-page font-bold">Sổ Tiền</h1>
      <ErrorState part="dữ liệu" onRetry={retry} />
    </main>
  );
}
