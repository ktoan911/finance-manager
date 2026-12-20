import "server-only";

/**
 * D38: lấy tỷ giá JPY→VND (không cần khóa API): `@fawazahmed0/currency-api` qua jsDelivr, dự phòng
 * Cloudflare Pages của cùng dự án rồi open.er-api.com. Lưu lịch sử theo ngày trong `server-kv`.
 * Lấy lại khi lần trước đã quá `FX_REFRESH_MS`; lỗi mạng thì giữ số cũ.
 */
import { mergeFxPoint, parseErApiRate, parseFawazRate, type FxPoint } from "@/domain/remittance";
import { addDays, type LocalDate } from "@/domain/dates";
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

/** Tỷ giá của một ngày đã qua (bản lưu theo ngày của currency-api: jsDelivr, dự phòng Pages). */
async function fetchJpyVndOn(date: LocalDate, fetchImpl: typeof fetch): Promise<FxPoint | null> {
  const urls = [
    `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${date}/v1/currencies/jpy.json`,
    `https://${date}.currency-api.pages.dev/v1/currencies/jpy.json`,
  ];
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(8_000),
        headers: { accept: "application/json" },
      });
      if (!res.ok) continue;
      const p = parseFawazRate(await res.json());
      if (p) return { ...p, date, source: "fawazahmed0/history" };
    } catch {
      // thử nguồn kế
    }
  }
  return null;
}

/**
 * D52: bổ sung lịch sử tỷ giá các ngày còn thiếu trong `days` ngày gần nhất (mặc định 185 ≈ 6 tháng)
 * để đánh giá thời điểm gửi tiền. Chạy song song theo nhóm, tối đa `maxFetch` ngày mỗi lần; ngày
 * nào lỗi thì lần sau thử lại.
 */
export async function backfillFx(
  ex: Executor,
  today: LocalDate,
  options: {
    days?: number;
    maxFetch?: number;
    concurrency?: number;
    fetchImpl?: typeof fetch;
  } = {},
): Promise<{ added: number; missing: number }> {
  const days = options.days ?? 185;
  const store = await readFxStore(ex);
  const have = new Set(store.points.map((p) => p.date));
  const missing: LocalDate[] = [];
  for (let i = 1; i <= days; i++) {
    const d = addDays(today, -i);
    if (!have.has(d)) missing.push(d);
  }
  const todo = missing.slice(0, options.maxFetch ?? 200);
  const fetchImpl = options.fetchImpl ?? fetch;
  const found: FxPoint[] = [];
  const size = options.concurrency ?? 12;
  for (let i = 0; i < todo.length; i += size) {
    const part = await Promise.all(todo.slice(i, i + size).map((d) => fetchJpyVndOn(d, fetchImpl)));
    for (const p of part) if (p) found.push(p);
  }
  if (found.length === 0) return { added: 0, missing: missing.length };
  // Đọc lại để không đè điểm vừa được cập nhật song song.
  const fresh = await readFxStore(ex);
  let points = fresh.points;
  for (const p of found)
    if (!points.some((x) => x.date === p.date)) points = mergeFxPoint(points, p);
  await writeFxStore(ex, { points, fetchedAt: fresh.fetchedAt });
  return { added: found.length, missing: missing.length - found.length };
}
