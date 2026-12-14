"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef } from "react";

/**
 * UX #14: thẻ "Mở form điền sẵn" của trợ lý dẫn tới trang với query `?ai=1&form=<tên>&khóa=giá trị`
 * (`src/server/ai/open-form.ts`). Hook này đọc query đó MỘT lần cho form khớp tên, gọi `onPrefill`
 * với các trường (chuỗi), rồi xóa các tham số AI khỏi URL để tải lại trang không mở lại hộp thoại.
 * Dữ liệu chỉ để điền sẵn: người dùng vẫn xem và bấm Lưu như bình thường.
 */
export const AI_PREFILL_FLAG = "ai";
export const AI_PREFILL_FORM = "form";

export type AiPrefill = Record<string, string>;

/** Đọc các trường điền sẵn từ query (bỏ cờ `ai`, `form`); không khớp form → null. */
export function readAiPrefill(
  params:
    | URLSearchParams
    | { get(k: string): string | null; forEach(cb: (v: string, k: string) => void): void },
  forms: readonly string[],
): AiPrefill | null {
  if (params.get(AI_PREFILL_FLAG) !== "1") return null;
  const form = params.get(AI_PREFILL_FORM);
  if (!form || !forms.includes(form)) return null;
  const out: AiPrefill = { form };
  params.forEach((v, k) => {
    if (k !== AI_PREFILL_FLAG && k !== AI_PREFILL_FORM) out[k] = v;
  });
  return out;
}

/** Số nguyên từ chuỗi điền sẵn ("30000", "-2000"); sai → undefined. */
export function prefillInt(v: string | undefined): number | undefined {
  if (v === undefined || !/^-?\d+$/.test(v.trim())) return undefined;
  return Number(v.trim());
}

export function useAiPrefill(forms: readonly string[], onPrefill: (prefill: AiPrefill) => void) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const handled = useRef<string | null>(null);
  const key = params.toString();
  const prefill = useMemo(() => readAiPrefill(params, forms), [params, forms]);
  const latest = useRef(onPrefill);
  useEffect(() => {
    latest.current = onPrefill;
  });

  const clear = useCallback(() => {
    const next = new URLSearchParams(params.toString());
    next.delete(AI_PREFILL_FLAG);
    next.delete(AI_PREFILL_FORM);
    for (const k of Object.keys(prefill ?? {})) next.delete(k);
    const q = next.toString();
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false });
  }, [params, pathname, prefill, router]);

  useEffect(() => {
    if (!prefill || handled.current === key) return;
    handled.current = key;
    latest.current(prefill);
    clear();
  }, [prefill, key, clear]);
}
