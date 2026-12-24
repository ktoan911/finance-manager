/**
 * D38: phát hiện khoản chi định kỳ (サブスク) từ giao dịch — hàm thuần.
 *
 * Gom khoản chi theo tên (cửa hàng, hoặc ghi chú nếu không có), bỏ số/ký hiệu ("Amazon Prime 12月"
 * và "AMAZON PRIME" cùng một nhóm). Một nhóm là định kỳ khi khoảng cách giữa các lần trả đều
 * (tuần 6–8 ngày, tháng 26–35, năm 350–380; ≥ 2/3 khoảng nằm trong dải) và số tiền ổn định
 * (≥ 70 % số lần trong ±15 % trung vị). Tối thiểu: tuần 4 lần, tháng 3 lần, năm 2 lần.
 */
import { addDays, addMonths, diffDays, type LocalDate } from "@/domain/dates";

export type SubscriptionCadence = "weekly" | "monthly" | "yearly";

export interface SubscriptionTxn {
  date: LocalDate;
  amount: number;
  merchant: string | null;
  note: string | null;
  category: string | null;
  account: string | null;
}

export interface DetectedSubscription {
  /** Khóa nhóm (đã chuẩn hóa) — dùng để đánh dấu "không phải サブスク". */
  key: string;
  name: string;
  cadence: SubscriptionCadence;
  /** Số tiền lần gần nhất. */
  amount: number;
  /** D54: số tiền lần trước khi lần gần nhất khác lần trước (tăng/giảm giá); null = không đổi. */
  previousAmount: number | null;
  /** Chi phí quy ra một năm. */
  yearlyCost: number;
  monthlyCost: number;
  count: number;
  firstDate: LocalDate;
  lastDate: LocalDate;
  nextDate: LocalDate;
  /** Còn trả đều (lần tới chưa quá hạn quá nửa chu kỳ). */
  active: boolean;
  category: string | null;
  account: string | null;
}

const BANDS: Record<SubscriptionCadence, { min: number; max: number; minCount: number }> = {
  weekly: { min: 6, max: 8, minCount: 4 },
  monthly: { min: 26, max: 35, minCount: 3 },
  yearly: { min: 350, max: 380, minCount: 2 },
};
const PERIOD_DAYS: Record<SubscriptionCadence, number> = { weekly: 7, monthly: 30, yearly: 365 };

/** Chuẩn hóa tên: chữ thường, bỏ dấu cách thừa, số và ký hiệu (giữ chữ mọi ngôn ngữ). */
export function subscriptionKey(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{N}\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

function mostCommon(xs: readonly (string | null)[]): string | null {
  const counts = new Map<string, number>();
  for (const x of xs) if (x) counts.set(x, (counts.get(x) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [k, v] of counts) if (v > n) [best, n] = [k, v];
  return best;
}

function nextOf(last: LocalDate, cadence: SubscriptionCadence, medianDays: number): LocalDate {
  if (cadence === "monthly") return addMonths(last, 1);
  if (cadence === "yearly") return addMonths(last, 12);
  return addDays(last, Math.round(medianDays));
}

export function detectSubscriptions(
  txns: readonly SubscriptionTxn[],
  today: LocalDate,
): DetectedSubscription[] {
  const groups = new Map<string, SubscriptionTxn[]>();
  for (const t of txns) {
    if (t.amount <= 0) continue;
    const label = (t.merchant?.trim() || t.note?.trim() || "").slice(0, 80);
    const key = subscriptionKey(label);
    if (key.length < 2) continue;
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }

  const out: DetectedSubscription[] = [];
  for (const [key, list] of groups) {
    // Một lần mỗi ngày (gộp các khoản cùng ngày).
    const byDate = new Map<LocalDate, SubscriptionTxn>();
    for (const t of [...list].sort((a, b) => (a.date < b.date ? -1 : 1))) {
      const prev = byDate.get(t.date);
      byDate.set(t.date, prev ? { ...t, amount: prev.amount + t.amount } : t);
    }
    const items = [...byDate.values()];
    if (items.length < 2) continue;
    const gaps = items.slice(1).map((t, i) => diffDays(items[i]!.date, t.date));
    const m = median(gaps);
    const cadence = (Object.keys(BANDS) as SubscriptionCadence[]).find(
      (c) => m >= BANDS[c].min && m <= BANDS[c].max,
    );
    if (!cadence) continue;
    const band = BANDS[cadence];
    if (items.length < band.minCount) continue;
    const inBand = gaps.filter((g) => g >= band.min && g <= band.max).length;
    if (inBand * 3 < gaps.length * 2) continue;
    const amounts = items.map((t) => t.amount);
    const typical = median(amounts);
    const stable = amounts.filter((a) => Math.abs(a - typical) <= typical * 0.15).length;
    if (stable * 10 < amounts.length * 7) continue;

    const last = items[items.length - 1]!;
    const nextDate = nextOf(last.date, cadence, m);
    const active = diffDays(nextDate, today) <= PERIOD_DAYS[cadence] / 2;
    const amount = last.amount;
    const prevAmount = items.length >= 2 ? items[items.length - 2]!.amount : null;
    const yearlyCost =
      cadence === "weekly" ? amount * 52 : cadence === "monthly" ? amount * 12 : amount;
    out.push({
      key,
      name: (last.merchant?.trim() || last.note?.trim() || key).slice(0, 60),
      cadence,
      amount,
      previousAmount: prevAmount !== null && prevAmount !== amount ? prevAmount : null,
      yearlyCost,
      monthlyCost: Math.round(yearlyCost / 12),
      count: items.length,
      firstDate: items[0]!.date,
      lastDate: last.date,
      nextDate,
      active,
      category: mostCommon(items.map((t) => t.category)),
      account: mostCommon(items.map((t) => t.account)),
    });
  }
  return out.sort((a, b) => Number(b.active) - Number(a.active) || b.yearlyCost - a.yearlyCost);
}

/** Khoản đang trả sẽ gia hạn trong `days` ngày tới (kể cả hôm nay). */
export function renewingSoon(
  subs: readonly DetectedSubscription[],
  today: LocalDate,
  days: number,
): DetectedSubscription[] {
  return subs
    .filter((s) => s.active && s.nextDate >= today && diffDays(today, s.nextDate) <= days)
    .sort((a, b) => (a.nextDate < b.nextDate ? -1 : 1));
}
