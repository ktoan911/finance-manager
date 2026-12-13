/**
 * Kiểm tra an toàn trước khi seed (brief backend mục 4, FND-8). Thuần để test được.
 *
 * - `NODE_ENV=production` → luôn từ chối.
 * - URL có chữ "prod" (ví dụ `libsql://so-tien-prod-…`) → luôn từ chối.
 * - URL local (`file:`, `:memory:`, host localhost/127.0.0.1/::1) → cho phép.
 * - URL khác (Turso remote) → chỉ khi có ĐỦ cờ `--allow-remote-dev` VÀ biến `SEED_CONFIRM=dev`.
 */
export interface SeedGuardInput {
  nodeEnv: string | undefined;
  url: string;
  argv: readonly string[];
  seedConfirm: string | undefined;
}

export type SeedGuardResult =
  { ok: true; remote: boolean; reset: boolean } | { ok: false; reason: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLocalDatabaseUrl(url: string): boolean {
  if (url.startsWith("file:") || url === ":memory:") return true;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Che token/mật khẩu trong URL khi in log. */
export function redactUrl(url: string): string {
  return url.replace(/\/\/[^@/]*@/, "//***@").replace(/(authToken=)[^&]+/i, "$1***");
}

export function checkSeedTarget(input: SeedGuardInput): SeedGuardResult {
  const reset = input.argv.includes("--reset");
  if (input.nodeEnv === "production")
    return { ok: false, reason: "Không seed khi NODE_ENV=production" };
  if (/prod/i.test(input.url)) {
    return { ok: false, reason: "URL có vẻ là DB production (chứa 'prod'): từ chối seed" };
  }
  if (isLocalDatabaseUrl(input.url)) return { ok: true, remote: false, reset };
  const flag = input.argv.includes("--allow-remote-dev");
  const confirmed = input.seedConfirm === "dev";
  if (!flag || !confirmed) {
    return {
      ok: false,
      reason:
        "DB không phải local: cần cả cờ --allow-remote-dev VÀ biến SEED_CONFIRM=dev (chỉ dùng cho Turso dev riêng)",
    };
  }
  return { ok: true, remote: true, reset };
}
