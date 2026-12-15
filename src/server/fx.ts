import "server-only";

/**
 * D38: lấy tỷ giá JPY→VND (không cần khóa API): `@fawazahmed0/currency-api` qua jsDelivr, dự phòng
 * Cloudflare Pages của cùng dự án rồi open.er-api.com. Lưu lịch sử theo ngày trong `server-kv`.
 * Lấy lại khi lần trước đã quá `FX_REFRESH_MS`; lỗi mạng thì giữ số cũ.
 */
import { mergeFxPoint, parseErApiRate, parseFawazRate, type FxPoint } from "@/domain/remittance";
import type { Executor } from "@/server/repo/executor";
import { readFxStore, writeFxStore } from "@/server/repo/tools";

export const FX_REFRESH_MS = 6 * 60 * 60 * 1000;

const SOURCES: {
  url: string;
  name: string;
  parse: (j: unknown) => Omit<FxPoint, "source"> | null;
}[] = [
  {
    url: "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/jpy.json",
    name: "fawazahmed0/jsdelivr",
    parse: parseFawazRate,
  },
  {
    url: "https://latest.currency-api.pages.dev/v1/currencies/jpy.json",
    name: "fawazahmed0/pages",
    parse: parseFawazRate,
  },
  { url: "https://open.er-api.com/v6/latest/JPY", name: "open.er-api", parse: parseErApiRate },
];

export async function fetchJpyVnd(fetchImpl: typeof fetch = fetch): Promise<FxPoint | null> {
  for (const s of SOURCES) {
    try {
      const res = await fetchImpl(s.url, {
        signal: AbortSignal.timeout(8_000),
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) continue;
      const p = s.parse(await res.json());
      if (p) return { ...p, source: s.name };
    } catch (error) {
      console.warn("[fx] source failed", s.name, error instanceof Error ? error.message : error);
    }
  }
  return null;
}

/** Cập nhật tỷ giá nếu cũ (hoặc `force`). Trả điểm mới nhất (có thể là số cũ). */
export async function refreshFx(
  ex: Executor,
  options: { force?: boolean; nowMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<{ updated: boolean; latest: FxPoint | null }> {
  const now = options.nowMs ?? Date.now();
  const store = await readFxStore(ex);
  const latest = store.points[store.points.length - 1] ?? null;
  if (!options.force && now - store.fetchedAt < FX_REFRESH_MS) return { updated: false, latest };
  const point = await fetchJpyVnd(options.fetchImpl);
  if (!point) return { updated: false, latest };
  const points = mergeFxPoint(store.points, point);
  await writeFxStore(ex, { points, fetchedAt: now });
  return { updated: true, latest: points[points.length - 1] ?? point };
}
