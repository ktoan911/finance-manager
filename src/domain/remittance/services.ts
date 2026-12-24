/**
 * D55: so sánh dịch vụ gửi tiền từ các lần gửi thật — hàm thuần.
 *
 * Mỗi lần gửi có số ¥, số ₫ nhà thực nhận và tỷ giá thị trường ngày đó. Hao hụt = phần ₫ mất so với
 * đổi theo tỷ giá thị trường (gồm phí cố định, phí % và chênh tỷ giá của dịch vụ):
 * `lossPct = (¥ × tỷ giá thị trường − ₫ nhận) / (¥ × tỷ giá thị trường) × 100`.
 */
import type { LocalDate } from "@/domain/dates";

export interface RemitRecordInput {
  service: string;
  date: LocalDate;
  jpy: number;
  receivedVnd: number;
  marketRate: number;
}

export interface ServiceStat {
  service: string;
  count: number;
  totalJpy: number;
  /** Hao hụt trung bình có trọng số theo số ¥ (%). */
  avgLossPct: number;
  /** Tỷ giá thực nhận trung bình (₫ nhận / ¥). */
  effectiveRate: number;
  lastDate: LocalDate;
  /** Hao hụt ¥ ước tính cho mỗi ¥100.000. */
  lossPer100k: number;
}

export function lossPctOf(r: Pick<RemitRecordInput, "jpy" | "receivedVnd" | "marketRate">): number {
  const market = r.jpy * r.marketRate;
  if (market <= 0) return 0;
  return ((market - r.receivedVnd) / market) * 100;
}

/** Chuẩn hóa tên dịch vụ để gộp ("wise", " Wise ") nhưng giữ cách viết lần gần nhất. */
export const serviceKey = (s: string) => s.normalize("NFKC").trim().toLowerCase();

export function serviceStats(records: readonly RemitRecordInput[]): ServiceStat[] {
  const groups = new Map<string, RemitRecordInput[]>();
  for (const r of records) {
    if (!r.service.trim() || r.jpy <= 0 || r.receivedVnd <= 0 || r.marketRate <= 0) continue;
    const k = serviceKey(r.service);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out: ServiceStat[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : 1));
    const last = sorted[sorted.length - 1]!;
    const totalJpy = sorted.reduce((t, r) => t + r.jpy, 0);
    const marketVnd = sorted.reduce((t, r) => t + r.jpy * r.marketRate, 0);
    const received = sorted.reduce((t, r) => t + r.receivedVnd, 0);
    const avgLossPct = marketVnd > 0 ? ((marketVnd - received) / marketVnd) * 100 : 0;
    out.push({
      service: last.service.trim(),
      count: sorted.length,
      totalJpy,
      avgLossPct: Math.round(avgLossPct * 100) / 100,
      effectiveRate: Math.round((received / totalJpy) * 100) / 100,
      lastDate: last.date,
      lossPer100k: Math.round(avgLossPct * 1000),
    });
  }
  return out.sort((a, b) => a.avgLossPct - b.avgLossPct || b.count - a.count);
}

/** Dịch vụ hao hụt ít nhất (ưu tiên dịch vụ đã dùng ≥ 2 lần). */
export function bestService(stats: readonly ServiceStat[]): ServiceStat | null {
  return stats.find((s) => s.count >= 2) ?? stats[0] ?? null;
}
