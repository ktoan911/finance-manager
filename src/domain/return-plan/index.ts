/**
 * D56: kế hoạch về nước — hàm thuần.
 *
 * Tiền lương hưu hoàn khi rời Nhật (脱退一時金, nguồn: nenkin.go.jp):
 * - Hệ số theo số tháng đã đóng: 6–11 tháng → 6, 12–17 → 12, … tối đa 60 (từ 4/2021).
 * - 国民年金: phí bảo hiểm tháng của năm tài chính có tháng đóng cuối × 1/2 × hệ số
 *   (năm 2026: 17.920 ¥/tháng ⇒ 53.760 ¥ cho mỗi 6 tháng).
 * - 厚生年金: 平均標準報酬額 × 18,3 % × 1/2 × hệ số. Phần người lao động đóng mỗi tháng đúng bằng
 *   標準報酬月額 × 9,15 %, nên số hoàn ≈ tiền 厚生年金 bị trừ trên bảng lương mỗi tháng × hệ số
 *   (chưa tính thưởng). Khi trả, bị giữ thuế 20,42 % (xin hoàn qua 納税管理人).
 * Mọi con số chỉ để ước tính; số chính thức do Cơ quan hưu trí Nhật Bản tính.
 */
import { addDays, parseLocalDate, type LocalDate } from "@/domain/dates";

export type PensionKind = "kosei" | "kokumin" | "none";

/** Phí 国民年金 tháng theo năm tài chính (bắt đầu tháng 4). */
export const KOKUMIN_PREMIUM_BY_FY: Readonly<Record<number, number>> = {
  2024: 16_980,
  2025: 17_510,
  2026: 17_920,
};
export const KOSEI_RATE = 0.183;
export const LUMP_SUM_TAX_RATE = 0.2042;
export const MAX_LUMP_MONTHS = 60;

export function lumpMultiplier(months: number): number {
  if (!Number.isFinite(months) || months < 6) return 0;
  return Math.min(MAX_LUMP_MONTHS, Math.floor(months / 6) * 6);
}

export function fiscalYearOf(date: LocalDate): number {
  const d = parseLocalDate(date);
  return d.month >= 4 ? d.year : d.year - 1;
}

export function kokuminPremium(fy: number): { premium: number; exact: boolean } {
  const years = Object.keys(KOKUMIN_PREMIUM_BY_FY).map(Number);
  const exact = KOKUMIN_PREMIUM_BY_FY[fy];
  if (exact !== undefined) return { premium: exact, exact: true };
  const nearest = years.reduce((a, b) => (Math.abs(b - fy) < Math.abs(a - fy) ? b : a));
  return { premium: KOKUMIN_PREMIUM_BY_FY[nearest]!, exact: false };
}

export interface LumpSumEstimate {
  kind: PensionKind;
  months: number;
  multiplier: number;
  gross: number;
  /** Thuế giữ lại 20,42 % (chỉ 厚生年金). */
  tax: number;
  net: number;
  /** Phí tháng dùng để tính (国民年金: theo năm tài chính; 厚生年金: người dùng nhập). */
  basis: number;
  exactBasis: boolean;
}

export function lumpSumEstimate(input: {
  kind: PensionKind;
  months: number | null;
  /** 厚生年金: tiền 厚生年金 bị trừ mỗi tháng trên bảng lương. */
  monthlyKoseiDeduction: number | null;
  lastPaidDate: LocalDate;
}): LumpSumEstimate | null {
  if (input.kind === "none" || !input.months) return null;
  const multiplier = lumpMultiplier(input.months);
  if (input.kind === "kokumin") {
    const { premium, exact } = kokuminPremium(fiscalYearOf(input.lastPaidDate));
    const gross = Math.round((premium / 2) * multiplier);
    return {
      kind: "kokumin",
      months: input.months,
      multiplier,
      gross,
      tax: 0,
      net: gross,
      basis: premium,
      exactBasis: exact,
    };
  }
  const deduction = input.monthlyKoseiDeduction ?? 0;
  if (deduction <= 0) return null;
  // 平均標準報酬額 × 18,3 % / 2 × hệ số = (phần người lao động đóng mỗi tháng) × hệ số.
  const gross = Math.round(deduction * multiplier);
  const tax = Math.floor(gross * LUMP_SUM_TAX_RATE);
  return {
    kind: "kosei",
    months: input.months,
    multiplier,
    gross,
    tax,
    net: gross - tax,
    basis: deduction,
    exactBasis: true,
  };
}

/** Số tháng còn lại (làm tròn xuống, không âm) tới ngày về. */
export function monthsUntil(today: LocalDate, returnDate: LocalDate): number {
  if (returnDate <= today) return 0;
  const a = parseLocalDate(today);
  const b = parseLocalDate(returnDate);
  const m = (b.year - a.year) * 12 + (b.month - a.month) - (b.day < a.day ? 1 : 0);
  return Math.max(0, m);
}

export interface ChecklistItemDef {
  id: string;
  title: string;
  detail: string;
  /** Làm trước ngày về bao nhiêu ngày (âm = sau khi về). */
  daysBefore: number;
}

export const RETURN_CHECKLIST: readonly ChecklistItemDef[] = [
  {
    id: "notice-housing",
    title: "Báo hủy nhà, điện, gas, nước, internet",
    detail:
      "Hợp đồng nhà thường cần báo trước 1 tháng; hẹn ngày cắt điện/gas/nước sau ngày dọn đi.",
    daysBefore: 45,
  },
  {
    id: "phone",
    title: "Hủy điện thoại, các gói định kỳ (サブスク)",
    detail: "Giữ số điện thoại tới khi xong ngân hàng (nhận mã xác nhận); hủy các gói trả tháng.",
    daysBefore: 14,
  },
  {
    id: "books",
    title: "Rút hoặc xử lý sổ gửi",
    detail:
      "Sổ đáo hạn sau ngày về thì rút trước hạn (mất lãi) hoặc nhờ người giữ; xem danh sách bên dưới.",
    daysBefore: 30,
  },
  {
    id: "collect",
    title: "Thu hồi tiền cho vay, tiền chi hộ",
    detail: "Nhắc người còn nợ trước khi đi.",
    daysBefore: 21,
  },
  {
    id: "card",
    title: "Trả hết thẻ tín dụng, hủy thẻ",
    detail:
      "Trả kỳ sao kê cuối (có thể trừ sau khi bạn đã về) — để đủ tiền trong tài khoản trừ thẻ.",
    daysBefore: 14,
  },
  {
    id: "tax-agent",
    title: "Thuế: chọn 納税管理人, xử lý 住民税",
    detail:
      "Đang ở Nhật ngày 1/1 thì vẫn phải đóng 住民税 năm đó: đóng trước khi về hoặc nhờ 納税管理人. Nộp 納税管理人の届出書 ở 税務署 để sau này xin hoàn 20,42 % thuế của 脱退一時金.",
    daysBefore: 14,
  },
  {
    id: "tenshutsu",
    title: "Nộp 転出届 ở 市役所",
    detail: "Trong 14 ngày trước ngày đi; mang 在留カード, マイナンバーカード.",
    daysBefore: 7,
  },
  {
    id: "last-remit",
    title: "Gửi tiền lần cuối, đóng hoặc giữ tài khoản ngân hàng",
    detail:
      "Giữ lại đủ cho các khoản trừ cuối (thẻ, 住民税). Có thể nhận 脱退一時金 vào tài khoản ở Việt Nam.",
    daysBefore: 3,
  },
  {
    id: "zairyu",
    title: "Nộp 在留カード ở sân bay",
    detail: "Nhân viên xuất nhập cảnh đục lỗ thẻ; giữ lại bản đục lỗ để nộp hồ sơ 脱退一時金.",
    daysBefore: 0,
  },
  {
    id: "dattai",
    title: "Nộp đơn 脱退一時金 (trong 2 năm sau khi về)",
    detail:
      "Kèm bản sao hộ chiếu, giấy tờ tài khoản nhận tiền, sổ/số hưu trí. Sau đó 納税管理人 xin hoàn thuế 20,42 %.",
    daysBefore: -7,
  },
];

export function checklistDueDate(returnDate: LocalDate, item: ChecklistItemDef): LocalDate {
  return addDays(returnDate, -item.daysBefore);
}
