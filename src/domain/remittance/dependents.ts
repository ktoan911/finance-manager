/**
 * D58/D59: theo dõi tiền gửi cho từng người thân ở Việt Nam để khai 扶養控除 (khấu trừ người phụ
 * thuộc ở nước ngoài) — hàm thuần.
 *
 * Từ 2023, người thân ở nước ngoài 30–69 tuổi (tính tới 31/12) chỉ được tính phụ thuộc khi nhận từ
 * người khai ≥ ¥380.000 trong năm (tính riêng từng người) để chi sinh hoạt/học phí, có giấy tờ
 * chuyển tiền (送金関係書類). 16–29 hoặc từ 70 tuổi chỉ cần có chuyển tiền (đề cương cải cách thuế
 * 2027 dự kiến đòi đủ 38 man cho mọi người từ 16 tuổi từ thu nhập 2028 — công tắc `rule2028`).
 * Dưới 16 tuổi không có khấu trừ. Mức khấu trừ: 38 man; 19–22 tuổi 63 man; từ 70 tuổi 48 man.
 * Lợi ước tính theo sổ tay của chủ (bậc thuế 5% + thuế thị dân 10%): 5,2 / 7,7 / 6,3 man.
 * App chỉ cộng số đã gửi; điều kiện thật do công ty/cơ quan thuế xét.
 */
import type { LocalDate } from "@/domain/dates";

export interface RecipientDocs {
  /** Giấy quan hệ họ hàng (giấy khai sinh…). */
  birthCert: boolean;
  /** Giấy xác nhận cư trú (khi giấy khai sinh không ghi địa chỉ). */
  residence: boolean;
  /** Đã dịch sang tiếng Nhật. */
  translated: boolean;
}

export const EMPTY_DOCS: RecipientDocs = { birthCert: false, residence: false, translated: false };

export interface RemitRecipient {
  id: string;
  name: string;
  /** Năm sinh; null = không rõ (coi như cần đủ 38 man). */
  birthYear: number | null;
  docs: RecipientDocs;
}

export interface DependentRules {
  /** Gửi dư thêm ngần này trên 38 man để biên lai quy đổi tỷ giá không bị hụt. */
  bufferJpy: number;
  /** Bật quy định dự kiến từ 2028: mọi người từ 16 tuổi cần đủ 38 man. */
  rule2028: boolean;
}

export const DEFAULT_DEPENDENT_RULES: DependentRules = { bufferJpy: 5_000, rule2028: false };

export const DEPENDENT_MIN_JPY = 380_000;

export type DependentGroup = "under16" | "general" | "young" | "core" | "elder";

export const GROUP_INFO: Record<
  DependentGroup,
  { label: string; deductionMan: number; benefitMan: number }
> = {
  under16: { label: "dưới 16 tuổi", deductionMan: 0, benefitMan: 0 },
  general: { label: "16–18 hoặc 23–29 tuổi", deductionMan: 38, benefitMan: 5.2 },
  young: { label: "19–22 tuổi", deductionMan: 63, benefitMan: 7.7 },
  core: { label: "30–69 tuổi", deductionMan: 38, benefitMan: 5.2 },
  elder: { label: "từ 70 tuổi", deductionMan: 48, benefitMan: 6.3 },
};

export function dependentGroup(birthYear: number | null, year: number): DependentGroup {
  if (birthYear === null) return "core";
  const age = year - birthYear;
  if (age < 16) return "under16";
  if (age >= 70) return "elder";
  if (age >= 30) return "core";
  if (age >= 19 && age <= 22) return "young";
  return "general";
}

export function needsMinimum(
  r: Pick<RemitRecipient, "birthYear">,
  year: number,
  rules: Pick<DependentRules, "rule2028"> = DEFAULT_DEPENDENT_RULES,
): boolean {
  const g = dependentGroup(r.birthYear, year);
  if (g === "core") return true;
  return rules.rule2028 && year >= 2028 && g !== "under16";
}

export interface DependentSend {
  id: string;
  date: LocalDate;
  amount: number;
  recipientId: string | null;
  /** D59: đã có biên lai đủ thông tin (tên người gửi, người nhận, ngày, số tiền, dịch vụ). */
  receiptOk?: boolean;
}

export interface DependentPerson {
  id: string;
  name: string;
  birthYear: number | null;
  /** Tuổi tính tới 31/12 của năm. */
  age: number | null;
  group: DependentGroup;
  deductionMan: number;
  benefitMan: number;
  needsMinimum: boolean;
  /** Mục tiêu nên gửi (38 man + khoản dư; 0 khi không cần mức). */
  targetJpy: number;
  totalJpy: number;
  count: number;
  receiptCount: number;
  first: LocalDate | null;
  last: LocalDate | null;
  /** Còn thiếu so với mục tiêu (0 khi đủ hoặc không cần mức). */
  shortJpy: number;
  /** Đã đạt điều kiện chuyển tiền của năm (đủ 38 man, hoặc có ít nhất một lần khi không cần mức). */
  qualified: boolean;
  docs: RecipientDocs;
}

export interface DependentYear {
  year: number;
  people: DependentPerson[];
  unassigned: { count: number; totalJpy: number };
  /** Các lần gửi trong năm (cho bảng kê), cũ nhất trước. */
  sends: DependentSend[];
  /** Lợi thuế ước tính của những người đã đạt điều kiện / của mọi người khai được. */
  benefitMan: number;
  potentialMan: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function dependentYear(
  sends: readonly DependentSend[],
  recipients: readonly RemitRecipient[],
  year: number,
  rules: DependentRules = DEFAULT_DEPENDENT_RULES,
): DependentYear {
  const inYear = sends
    .filter((s) => s.date.startsWith(`${year}-`))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const known = new Set(recipients.map((r) => r.id));
  const people = recipients.map((r): DependentPerson => {
    const mine = inYear.filter((s) => s.recipientId === r.id);
    const totalJpy = mine.reduce((t, s) => t + s.amount, 0);
    const group = dependentGroup(r.birthYear, year);
    const need = needsMinimum(r, year, rules);
    const targetJpy = need ? DEPENDENT_MIN_JPY + Math.max(0, rules.bufferJpy) : 0;
    return {
      id: r.id,
      name: r.name,
      birthYear: r.birthYear,
      age: r.birthYear === null ? null : year - r.birthYear,
      group,
      deductionMan: GROUP_INFO[group].deductionMan,
      benefitMan: GROUP_INFO[group].benefitMan,
      needsMinimum: need,
      targetJpy,
      totalJpy,
      count: mine.length,
      receiptCount: mine.filter((s) => s.receiptOk).length,
      first: mine[0]?.date ?? null,
      last: mine[mine.length - 1]?.date ?? null,
      shortJpy: need ? Math.max(0, targetJpy - totalJpy) : 0,
      qualified: group !== "under16" && (need ? totalJpy >= DEPENDENT_MIN_JPY : mine.length > 0),
      docs: r.docs ?? EMPTY_DOCS,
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
    benefitMan: round1(people.filter((p) => p.qualified).reduce((t, p) => t + p.benefitMan, 0)),
    potentialMan: round1(people.reduce((t, p) => t + p.benefitMan, 0)),
  };
}

/**
 * Nhắc ở bản tin ngày 1 từ tháng 9 tới tháng 12: người cần 38 man mà chưa đủ (tháng 12 nhắc gửi
 * ngay, không để sát 31/12), người không cần mức mà chưa có lần gửi nào, lần gửi chưa ghi người
 * nhận, và (từ tháng 11, mùa 年末調整) lần gửi chưa có biên lai.
 */
export function dependentReminders(
  dy: DependentYear,
  today: LocalDate,
  fmt: (jpy: number) => string,
): string[] {
  const month = Number(today.slice(5, 7));
  if (Number(today.slice(0, 4)) !== dy.year || month < 9) return [];
  const out: string[] = [];
  for (const p of dy.people) {
    if (p.group === "under16") continue;
    if (p.needsMinimum && p.shortJpy > 0)
      out.push(
        month === 12
          ? `扶養控除: ${p.name} còn thiếu ${fmt(p.shortJpy)} (đã gửi ${fmt(p.totalJpy)}). Gửi ngay, đừng để sát 31/12 vì ngày chuyển quyết định năm.`
          : `扶養控除: năm nay mới gửi cho ${p.name} ${fmt(p.totalJpy)}; cần thêm ${fmt(p.shortJpy)} trước 31/12.`,
      );
    else if (!p.needsMinimum && p.count === 0)
      out.push(
        `扶養控除: năm nay chưa có lần gửi nào cho ${p.name} (cần ít nhất một lần có biên lai).`,
      );
  }
  if (dy.unassigned.count > 0)
    out.push(
      `扶養控除: ${dy.unassigned.count} lần gửi năm nay chưa ghi người nhận (trang Gửi về nhà → Lần gửi gần đây).`,
    );
  const noReceipt = dy.sends.filter((s) => s.recipientId && !s.receiptOk).length;
  if (month >= 11 && noReceipt > 0)
    out.push(
      `扶養控除: ${noReceipt} lần gửi chưa đánh dấu có biên lai — cần nộp khi làm 年末調整.`,
    );
  return out;
}

export interface MonthAssignment {
  /** YYYY-MM */
  month: string;
  /** Người nhận (null = ai cũng được / tài khoản của bạn). */
  recipientId: string | null;
  /** sent = tháng đã có lần gửi; planned = gợi ý. */
  status: "sent" | "planned";
  /** Tổng đã gửi trong tháng (khi sent). */
  amount: number;
}

export interface RecipientPlan {
  year: number;
  months: MonthAssignment[];
  /** Người vẫn chưa đủ dù đã xếp hết các tháng còn lại (cần thêm một lệnh riêng). */
  extraNeeded: { recipientId: string; name: string; shortJpy: number }[];
}

/**
 * D59: xếp lệnh tháng (mỗi tháng một lệnh `monthlyJpy`) cho từng người để ai cũng đạt điều kiện mà
 * không cần thêm lệnh. Người cần mức được xếp liền các tháng sớm nhất còn trống (theo thứ tự trong
 * danh sách người nhận), người không cần mức được một tháng; tháng 12 chỉ dùng khi hết tháng khác
 * (gửi sát 31/12 dễ lỡ năm). Tháng còn lại để `fallbackId` (người mặc định).
 */
export function recipientPlan(
  dy: DependentYear,
  today: LocalDate,
  monthlyJpy: number,
  fallbackId: string | null,
): RecipientPlan {
  const year = dy.year;
  const nowYear = Number(today.slice(0, 4));
  const nowMonth = Number(today.slice(5, 7));
  const firstOpen = year > nowYear ? 1 : year < nowYear ? 13 : nowMonth;
  const months: MonthAssignment[] = [];
  for (let m = 1; m <= 12; m++) {
    const key = `${year}-${String(m).padStart(2, "0")}`;
    const inMonth = dy.sends.filter((s) => s.date.startsWith(key));
    if (inMonth.length > 0 || m < firstOpen) {
      const byRecipient = new Map<string | null, number>();
      for (const s of inMonth)
        byRecipient.set(s.recipientId, (byRecipient.get(s.recipientId) ?? 0) + s.amount);
      const top = [...byRecipient.entries()].sort((a, b) => b[1] - a[1])[0];
      months.push({
        month: key,
        recipientId: top?.[0] ?? null,
        status: "sent",
        amount: inMonth.reduce((t, s) => t + s.amount, 0),
      });
    } else months.push({ month: key, recipientId: null, status: "planned", amount: 0 });
  }
  const open = months.filter((m) => m.status === "planned");
  const queue = [
    ...open.filter((m) => !m.month.endsWith("-12")),
    ...open.filter((m) => m.month.endsWith("-12")),
  ];
  const taken = new Set<string>();
  const extraNeeded: RecipientPlan["extraNeeded"] = [];
  const per = Math.max(1, monthlyJpy);
  for (const p of dy.people) {
    if (p.group === "under16") continue;
    let need = p.needsMinimum ? Math.ceil(p.shortJpy / per) : p.count === 0 ? 1 : 0;
    let left = p.shortJpy;
    for (const m of queue) {
      if (need <= 0) break;
      if (taken.has(m.month)) continue;
      taken.add(m.month);
      m.recipientId = p.id;
      need--;
      left = Math.max(0, left - per);
    }
    if (need > 0)
      extraNeeded.push({
        recipientId: p.id,
        name: p.name,
        shortJpy: p.needsMinimum ? left : 0,
      });
  }
  for (const m of open) if (!taken.has(m.month)) m.recipientId = fallbackId;
  return { year, months, extraNeeded };
}

/** Bảng kê CSV (ngày, người nhận, số ¥, dịch vụ, ₫ nhận, biên lai) cho 年末調整 / 確定申告. */
export function dependentCsv(
  dy: DependentYear,
  details: ReadonlyMap<string, { service: string | null; receivedVnd: number | null }>,
): string {
  const nameOf = new Map(dy.people.map((p) => [p.id, p.name]));
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = ["Ngày,Người nhận,Số gửi (¥),Dịch vụ,Nhà nhận (₫),Biên lai"];
  for (const s of dy.sends) {
    const d = details.get(s.id);
    lines.push(
      [
        s.date,
        esc(s.recipientId ? (nameOf.get(s.recipientId) ?? "") : "(chưa ghi)"),
        String(s.amount),
        esc(d?.service ?? ""),
        d?.receivedVnd ? String(d.receivedVnd) : "",
        s.receiptOk ? "có" : "",
      ].join(","),
    );
  }
  // Dòng tổng = số ghi vào ô 生計を一にする事実 của 扶養控除等申告書.
  for (const p of dy.people)
    lines.push(`Tổng (生計を一にする事実),${esc(p.name)},${p.totalJpy},${p.count} lần,,`);
  return lines.join("\n") + "\n";
}

/** D59: người được xếp cho lệnh tháng `month` (YYYY-MM) nếu tháng đó chưa gửi; undefined = không có lịch. */
export function plannedRecipientFor(
  plans: readonly RecipientPlan[],
  month: string,
): string | null | undefined {
  const m = plans.flatMap((p) => p.months).find((x) => x.month === month);
  return m && m.status === "planned" ? m.recipientId : undefined;
}
