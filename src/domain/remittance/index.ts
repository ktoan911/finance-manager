/**
 * D38: gửi tiền về nhà và tỷ giá JPY→VND — hàm thuần (đọc phản hồi API tỷ giá, gộp lịch sử, thống
 * kê 30 ngày, tổng theo tháng).
 */
import {
  addDays,
  addMonths,
  isLocalDate,
  makeLocalDate,
  parseLocalDate,
  tokyoDateOf,
  type LocalDate,
} from "@/domain/dates";

export interface FxPoint {
  date: LocalDate;
  /** 1 ¥ = rate ₫. */
  rate: number;
  source: string;
}

export const FX_HISTORY_MAX = 400;

const validRate = (r: unknown): r is number =>
  typeof r === "number" && Number.isFinite(r) && r > 10 && r < 10_000;

/** `@fawazahmed0/currency-api`: `{ date, jpy: { vnd } }`. */
export function parseFawazRate(json: unknown): Omit<FxPoint, "source"> | null {
  const j = json as { date?: unknown; jpy?: { vnd?: unknown } } | null;
  if (!j || !isLocalDate(j.date) || !validRate(j.jpy?.vnd)) return null;
  return { date: j.date, rate: j.jpy!.vnd as number };
}

/** open.er-api.com: `{ result: "success", time_last_update_unix, rates: { VND } }`. */
export function parseErApiRate(json: unknown): Omit<FxPoint, "source"> | null {
  const j = json as {
    result?: unknown;
    time_last_update_unix?: unknown;
    rates?: { VND?: unknown };
  } | null;
  if (!j || j.result !== "success" || typeof j.time_last_update_unix !== "number") return null;
  if (!validRate(j.rates?.VND)) return null;
  return { date: tokyoDateOf(j.time_last_update_unix * 1000), rate: j.rates!.VND as number };
}

/** Thêm/thay điểm cùng ngày, sắp theo ngày, giữ tối đa `FX_HISTORY_MAX` điểm mới nhất. */
export function mergeFxPoint(history: readonly FxPoint[], point: FxPoint): FxPoint[] {
  const out = history.filter(
    (p) => p.date !== point.date && isLocalDate(p.date) && validRate(p.rate),
  );
  out.push(point);
  out.sort((a, b) => (a.date < b.date ? -1 : 1));
  return out.slice(-FX_HISTORY_MAX);
}

export interface FxStats {
  latest: FxPoint;
  previous: FxPoint | null;
  changePct: number | null;
  avg30: number;
  high30: number;
  low30: number;
  /** Hôm nay so với trung bình 30 ngày (%), dương = được nhiều ₫ hơn. */
  vsAvg30Pct: number;
  points30: number;
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function fxStats(history: readonly FxPoint[]): FxStats | null {
  if (history.length === 0) return null;
  const latest = history[history.length - 1]!;
  const previous = history.length > 1 ? history[history.length - 2]! : null;
  const from = addDays(latest.date, -29);
  const win = history.filter((p) => p.date >= from);
  const rates = win.map((p) => p.rate);
  const avg = rates.reduce((a, b) => a + b, 0) / rates.length;
  return {
    latest,
    previous,
    changePct: previous ? round(((latest.rate - previous.rate) / previous.rate) * 100) : null,
    avg30: round(avg),
    high30: Math.max(...rates),
    low30: Math.min(...rates),
    vsAvg30Pct: round(((latest.rate - avg) / avg) * 100),
    points30: win.length,
  };
}

/** Quy yên ra đồng theo tỷ giá, làm tròn tới 1.000 ₫. */
export function yenToVnd(yen: number, rate: number): number {
  return Math.round((yen * rate) / 1_000) * 1_000;
}

/** 12 tháng gần nhất (cũ → mới) kèm tổng, tháng không gửi = 0. `byMonth` khóa "YYYY-MM". */
export function lastMonths(
  byMonth: ReadonlyMap<string, number>,
  today: LocalDate,
  count = 12,
): { month: string; label: string; amount: number }[] {
  const { year, month } = parseLocalDate(today);
  const first = addMonths(makeLocalDate(year, month, 1), -(count - 1));
  return Array.from({ length: count }, (_, i) => {
    const d = parseLocalDate(addMonths(first, i));
    const key = `${d.year}-${String(d.month).padStart(2, "0")}`;
    return {
      month: key,
      label: `${d.month}/${String(d.year).slice(2)}`,
      amount: byMonth.get(key) ?? 0,
    };
  });
}

/** Tên danh mục trông như gửi tiền về nhà (gợi ý mặc định khi chưa chọn). */
export function looksLikeRemittance(name: string): boolean {
  return /gửi\s*(tiền)?\s*về\s*nhà|chuyển\s*tiền\s*về|gửi\s*về\s*(nhà|vn|việt\s*nam)|仕送り|送金/i.test(
    name.normalize("NFC"),
  );
}
