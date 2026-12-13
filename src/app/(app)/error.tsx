"use client";

import { ErrorState } from "@/components/states/error-state";

export default function AppError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorState part="trang này" onRetry={reset} />;
}
