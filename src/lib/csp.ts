/**
 * Dựng Content-Security-Policy theo từng request (thuần, test được; dùng ở `src/proxy.ts`).
 *
 * - script-src: 'self' + nonce + 'strict-dynamic'. Không có 'unsafe-inline' (script inline của Next nhận nonce
 *   từ header CSP trên request). 'unsafe-eval' chỉ ở dev (React/Turbopack dev cần).
 * - style-src 'unsafe-inline' được GIỮ: Recharts, Radix (popper/scroll-area) và Sonner đặt thuộc tính `style`
 *   inline mà nonce không áp dụng được cho thuộc tính. Rủi ro thấp hơn script (không chạy mã); còn ghi nhận.
 * - img-src data: blob:, font-src 'self' (next/font tự host), connect-src 'self' (+ ws: ở dev cho HMR).
 */
export function generateNonce(): string {
  return btoa(crypto.randomUUID());
}

export function buildCsp(nonce: string, isProd: boolean): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isProd ? "" : " 'unsafe-eval'"}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src 'self'${isProd ? "" : " ws: wss:"}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join("; ");
}
