"use client";

import "./globals.css";

/**
 * Lỗi ở chính layout gốc: thay cả `<html>`, nên tự khai báo `lang="vi"` và kiểu dáng tối thiểu.
 * Không dùng thành phần cần provider (theme, tooltip) vì layout gốc không còn chạy.
 */
export default function GlobalError({
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <html lang="vi">
      <body>
        <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col justify-center gap-4 p-4">
          <h1 className="type-page font-bold">Sổ Tiền</h1>
          <div
            role="alert"
            className="flex flex-col items-start gap-3 rounded-xl border border-negative/40 bg-negative-surface p-5 text-negative"
          >
            <p className="font-semibold">Chưa tải được Sổ Tiền.</p>
            <button
              type="button"
              onClick={() => retry()}
              className="min-h-11 rounded-lg border border-input bg-card px-4 text-sm font-medium text-foreground"
            >
              Thử lại
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
