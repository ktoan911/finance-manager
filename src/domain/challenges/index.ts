/**
 * D38: thử thách không chi tiêu — hàm thuần. Một ngày "giữ được" khi không có khoản chi nào trong
 * phạm vi thử thách: `no_spend` = mọi danh mục trừ nhóm cố định (tiền nhà, hóa đơn tự trừ), hoặc
 * `categories` = chỉ các danh mục đã chọn. Hôm nay tính là giữ được nếu tới giờ chưa chi.
 */
import { addDays, diffDays, type LocalDate } from "@/domain/dates";

export type ChallengeKind = "no_spend" | "categories";

export interface Challenge {
  id: string;
  name: string;
  kind: ChallengeKind;
  categoryIds: string[];
  start: LocalDate;
  days: number;
  /** Chi trung bình mỗi ngày trong phạm vi, 30 ngày trước khi bắt đầu (ước tính tiền tiết kiệm). */
  baselinePerDay: number;
  /** Ngày dừng sớm (bỏ cuộc); null = chưa dừng. */
  endedOn: LocalDate | null;
  createdAt: number;
}

export interface ChallengeSpend {
  date: LocalDate;
  categoryId: string | null;
  /** Nhóm chi tiêu của danh mục (`fixed` không tính với `no_spend`). */
  group: string | null;
  amount: number;
}

export type ChallengeState = "upcoming" | "active" | "completed" | "failed" | "ended";

export interface ChallengeDay {
  date: LocalDate;
  status: "kept" | "broken" | "today" | "future";
  spent: number;
}

export interface ChallengeProgress {
  state: ChallengeState;
  /** Ngày cuối (bao gồm). */
  lastDay: LocalDate;
  dayNumber: number;
  keptDays: number;
  brokenDays: number;
  currentStreak: number;
  bestStreak: number;
  savedEstimate: number;
  spentInScope: number;
  days: ChallengeDay[];
}

export const CHALLENGE_MAX_DAYS = 90;

export function inScope(c: Pick<Challenge, "kind" | "categoryIds">, s: ChallengeSpend): boolean {
  if (c.kind === "no_spend") return s.group !== "fixed";
  return s.categoryId !== null && c.categoryIds.includes(s.categoryId);
}

/** Chi trung bình/ngày trong phạm vi của 30 ngày trước `start` (làm tròn). */
export function baselinePerDay(
  c: Pick<Challenge, "kind" | "categoryIds">,
  spends: readonly ChallengeSpend[],
  start: LocalDate,
): number {
  const from = addDays(start, -30);
  const total = spends
    .filter((s) => s.date >= from && s.date < start && inScope(c, s))
    .reduce((t, s) => t + s.amount, 0);
  return Math.max(0, Math.round(total / 30));
}

export function challengeProgress(
  c: Challenge,
  spends: readonly ChallengeSpend[],
  today: LocalDate,
): ChallengeProgress {
  const lastDay = addDays(c.start, c.days - 1);
  const stopDay = c.endedOn && c.endedOn < lastDay ? c.endedOn : lastDay;
  const byDay = new Map<LocalDate, number>();
  for (const s of spends) {
    if (s.date < c.start || s.date > stopDay || !inScope(c, s)) continue;
    byDay.set(s.date, (byDay.get(s.date) ?? 0) + s.amount);
  }
  const days: ChallengeDay[] = [];
  let kept = 0;
  let broken = 0;
  let streak = 0;
  let best = 0;
  for (let i = 0; i < c.days; i++) {
    const date = addDays(c.start, i);
    const spent = Math.max(0, byDay.get(date) ?? 0);
    let status: ChallengeDay["status"];
    if (date > today || date > stopDay) status = "future";
    else if (spent > 0) status = "broken";
    else status = date === today ? "today" : "kept";
    if (status === "broken") {
      broken++;
      streak = 0;
    } else if (status === "kept" || status === "today") {
      kept++;
      streak++;
      best = Math.max(best, streak);
    }
    days.push({ date, status, spent });
  }
  const spentInScope = [...byDay.values()].reduce((t, v) => t + Math.max(0, v), 0);
  let state: ChallengeState;
  if (today < c.start) state = "upcoming";
  else if (c.endedOn && c.endedOn < lastDay) state = "ended";
  else if (today > lastDay) state = broken === 0 ? "completed" : "failed";
  else state = "active";
  return {
    state,
    lastDay,
    dayNumber: Math.min(c.days, Math.max(0, diffDays(c.start, today) + 1)),
    keptDays: kept,
    brokenDays: broken,
    currentStreak: streak,
    bestStreak: best,
    savedEstimate: Math.max(0, c.baselinePerDay * kept - spentInScope),
    spentInScope,
    days,
  };
}
