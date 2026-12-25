/**
 * D58: theo dõi tiền gửi cho từng người thân ở Việt Nam để khai 扶養控除 (khấu trừ người phụ thuộc
 * ở nước ngoài) — hàm thuần.
 *
 * Từ 2023, người thân ở nước ngoài 30–69 tuổi (tính tới 31/12) chỉ được tính phụ thuộc khi nhận từ
 * người khai ≥ ¥380.000 trong năm (tính riêng từng người) để chi sinh hoạt/học phí, có giấy tờ
 * chuyển tiền (送金関係書類). Dưới 30 hoặc từ 70 tuổi không cần mức 38 man nhưng vẫn cần giấy tờ.
 * App chỉ cộng số đã gửi; điều kiện thật do công ty/cơ quan thuế xét.
 */
import type { LocalDate } from "@/domain/dates";

export interface RemitRecipient {
  id: string;
  name: string;
  /** Năm sinh; null = không rõ (coi như cần đủ 38 man). */
  birthYear: number | null;
}

export const DEPENDENT_MIN_JPY = 380_000;

export function needsMinimum(r: Pick<RemitRecipient, "birthYear">, year: number): boolean {
  if (r.birthYear === null) return true;
  const age = year - r.birthYear;
  return age >= 30 && age < 70;
}

export interface DependentSend {
  id: string;
  date: LocalDate;
  amount: number;
  recipientId: string | null;
}

export interface DependentPerson {
  id: string;
  name: string;
  birthYear: number | null;
  /** Tuổi tính tới 31/12 của năm. */
  age: number | null;
  needsMinimum: boolean;
  totalJpy: number;
  count: number;
  first: LocalDate | null;
  last: LocalDate | null;
  /** Còn thiếu so với 38 man (0 khi đủ hoặc không cần). */
  shortJpy: number;
}

export interface DependentYear {
  year: number;
  people: DependentPerson[];
  unassigned: { count: number; totalJpy: number };
  /** Các lần gửi trong năm (cho bảng kê), cũ nhất trước. */
  sends: DependentSend[];
}

export function dependentYear(
  sends: readonly DependentSend[],
  recipients: readonly RemitRecipient[],
  year: number,
): DependentYear {
  const inYear = sends
    .filter((s) => s.date.startsWith(`${year}-`))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const known = new Set(recipients.map((r) => r.id));
  const people = recipients.map((r): DependentPerson => {
    const mine = inYear.filter((s) => s.recipientId === r.id);
    const totalJpy = mine.reduce((t, s) => t + s.amount, 0);
    const need = needsMinimum(r, year);
    return {
      id: r.id,
      name: r.name,
      birthYear: r.birthYear,
      age: r.birthYear === null ? null : year - r.birthYear,
      needsMinimum: need,
      totalJpy,
      count: mine.length,
      first: mine[0]?.date ?? null,
      last: mine[mine.length - 1]?.date ?? null,
      shortJpy: need ? Math.max(0, DEPENDENT_MIN_JPY - totalJpy) : 0,
    };
  });
  const orphan = inYear.filter((s) => s.recipientId === null || !known.has(s.recipientId));
  return {
    year,
    people,
    unassigned: { count: orphan.length, totalJpy: orphan.reduce((t, s) => t + s.amount, 0) },
    sends: inYear.map((s) =>
      s.recipientId && known.has(s.recipientId) ? s : { ...s, recipientId: null },
    ),
  };
}

/**
 * Nhắc ở bản tin ngày 1 từ tháng 9 tới tháng 12: người cần 38 man mà chưa đủ, và các lần gửi chưa
 * gán người nhận.
 */
export function dependentReminders(
  dy: DependentYear,
  today: LocalDate,
  fmt: (jpy: number) => string,
): string[] {
  const month = Number(today.slice(5, 7));
  if (Number(today.slice(0, 4)) !== dy.year || month < 9) return [];
  const out = dy.people
    .filter((p) => p.needsMinimum && p.shortJpy > 0)
    .map(
      (p) =>
        `扶養控除: năm nay mới gửi cho ${p.name} ${fmt(p.totalJpy)} / ${fmt(DEPENDENT_MIN_JPY)}; cần thêm ${fmt(p.shortJpy)} trước 31/12.`,
    );
  if (dy.unassigned.count > 0)
    out.push(
      `扶養控除: ${dy.unassigned.count} lần gửi năm nay chưa ghi người nhận (trang Gửi về nhà → Lần gửi gần đây).`,
    );
  return out;
}

/** Bảng kê CSV (ngày, người nhận, số ¥, dịch vụ) cho 年末調整 / 確定申告. */
export function dependentCsv(
  dy: DependentYear,
  details: ReadonlyMap<string, { service: string | null; receivedVnd: number | null }>,
): string {
  const nameOf = new Map(dy.people.map((p) => [p.id, p.name]));
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = ["Ngày,Người nhận,Số gửi (¥),Dịch vụ,Nhà nhận (₫)"];
  for (const s of dy.sends) {
    const d = details.get(s.id);
    lines.push(
      [
        s.date,
        esc(s.recipientId ? (nameOf.get(s.recipientId) ?? "") : "(chưa ghi)"),
        String(s.amount),
        esc(d?.service ?? ""),
        d?.receivedVnd ? String(d.receivedVnd) : "",
      ].join(","),
    );
  }
  for (const p of dy.people) lines.push(`Tổng,${esc(p.name)},${p.totalJpy},${p.count} lần,`);
  return lines.join("\n") + "\n";
}
