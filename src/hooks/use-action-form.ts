"use client";

import { useCallback, useRef, useState } from "react";
import type { Result, Warning } from "@/contracts";

export type FieldErrors = Record<string, string[]>;

function newKey(): string {
  return crypto.randomUUID();
}

/**
 * Trạng thái gửi form gọi server action (frontend brief mục 6):
 * - mỗi lần mở form sinh một `idempotencyKey` (`reset()` khi mở lại);
 * - chặn gửi hai lần (ref đồng bộ + `pending`);
 * - lỗi chưa rõ kết quả (mạng/ném lỗi) giữ nguyên khóa để thử lại an toàn (D5);
 * - `fieldErrors` từ máy chủ hiện dưới ô, focus trường lỗi đầu tiên.
 */
export function useActionForm() {
  const [idempotencyKey, setKey] = useState<string>(() => newKey());
  const [pending, setPending] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const inFlight = useRef(false);

  const reset = useCallback(() => {
    setKey(newKey());
    setFieldErrors({});
    setFormError(null);
    setWarnings([]);
    inFlight.current = false;
    setPending(false);
  }, []);

  /**
   * Gọi `fn`; trả `Result` hoặc `null` khi đang gửi dở / lỗi chưa rõ kết quả.
   * Khi thành công, sinh khóa mới để lần gửi tiếp theo là thao tác mới.
   */
  const run = useCallback(
    async <T>(fn: (key: string) => Promise<Result<T>>): Promise<Result<T> | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setPending(true);
      setFormError(null);
      try {
        const result = await fn(idempotencyKey);
        if (result.ok) {
          setFieldErrors({});
          setWarnings(result.warnings ?? []);
          setKey(newKey());
        } else {
          setFieldErrors(result.error.fieldErrors ?? {});
          const hasFieldErrors = Object.keys(result.error.fieldErrors ?? {}).some(
            (k) => k !== "_form",
          );
          setFormError(
            result.error.fieldErrors?._form?.[0] ?? (hasFieldErrors ? null : result.error.message),
          );
        }
        return result;
      } catch {
        // Không rõ máy chủ đã ghi hay chưa: giữ khóa để lần thử lại trả về kết quả gốc.
        setFormError("Chưa xác nhận được kết quả. Thử lại để lấy trạng thái thao tác.");
        return null;
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    },
    [idempotencyKey],
  );

  return {
    idempotencyKey,
    pending,
    fieldErrors,
    setFieldErrors,
    formError,
    setFormError,
    warnings,
    run,
    reset,
  };
}

/** Lỗi đầu tiên của một trường (khóa dạng `splits.0.amount`). */
export function firstError(errors: FieldErrors, key: string): string | undefined {
  return errors[key]?.[0];
}

/** Focus trường lỗi đầu tiên theo thứ tự trong DOM. */
export function focusFirstInvalid(root: HTMLElement | null) {
  if (!root) return;
  requestAnimationFrame(() => {
    const el = root.querySelector<HTMLElement>('[aria-invalid="true"]');
    el?.focus();
  });
}
