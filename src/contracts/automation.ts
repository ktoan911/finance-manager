/**
 * D51: tính năng tự động đã duyệt (C1, C4, D5, E1–E4). Query `getAutomation()` (Trang chủ, Dòng
 * tiền, Gửi về nhà), action `updateAutomationSettings` (bật/tắt ở Cài đặt) và `markQuickCheckDone`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { DebitWarning, DebtReminder, FeeSummary } from "@/domain/automation";
import type { ScheduleStatus } from "@/domain/remittance/schedule";

/** D55: sổ gửi sắp/đã đáo hạn chưa rút. */
export interface MaturingBook {
  id: string;
  name: string;
  maturityDate: LocalDate;
  /** Âm = đã quá ngày đáo hạn mà chưa rút. */
  daysLeft: number;
  principal: number;
  /** Nhận được nếu rút đúng ngày đáo hạn (sau thuế). */
  payoutAtMaturity: number;
  interest: number;
}

export const AUTOMATION_FEATURES = [
  /** C1: cảnh báo tài khoản sắp thiếu tiền khi bị trừ tự động. */
  "debitWarnings",
  /** C4: gợi ý ngày mua tốt trong "Nếu mua món này?". */
  "purchaseAdvice",
  /** D5: số tiền gửi về nhà an toàn khi tỷ giá tốt. */
  "remitHint",
  /** E1: bản tin sáng 8:00 về điện thoại. */
  "morningBrief",
  /** E2: đối soát nhanh mỗi tuần. */
  "quickCheck",
  /** E3: soi phí ATM và phí vặt. */
  "fees",
  /** E4: nhắc đòi tiền chi hộ. */
  "debtReminders",
  /** D55: nhắc sổ gửi sắp đáo hạn. */
  "bookMaturity",
] as const;
export type AutomationFeature = (typeof AUTOMATION_FEATURES)[number];

export const AUTOMATION_LABELS: Record<AutomationFeature, { title: string; hint: string }> = {
  debitWarnings: {
    title: "Cảnh báo thiếu tiền trước ngày trừ",
    hint: "Tài khoản ngân hàng/ví sắp âm trong 7 ngày tới vì trả thẻ, hóa đơn trừ tự động.",
  },
  purchaseAdvice: {
    title: "Gợi ý ngày mua khoản lớn",
    hint: "Trong “Nếu mua món này?”, chỉ ra ngày mua sớm nhất mà số dư không xuống dưới dự phòng.",
  },
  remitHint: {
    title: "Nhắc gửi về nhà theo lịch tháng",
    hint: "Trong khung ngày gửi (mặc định 15–18) mà chưa gửi đủ thì nhắc ở Trang chủ và bản tin sáng.",
  },
  morningBrief: {
    title: "Bản tin sáng 8:00",
    hint: "Tin về điện thoại: còn tiêu được hôm nay, khoản trừ hôm nay, việc nên làm.",
  },
  quickCheck: {
    title: "Đối soát nhanh mỗi tuần",
    hint: "Mỗi 7 ngày hỏi số dư thật của từng tài khoản và ghi điều chỉnh nếu lệch.",
  },
  fees: {
    title: "Soi phí ATM và phí vặt",
    hint: "Cộng các khoản phí nhỏ (手数料, ATM…) trong tháng và nhắc khi có.",
  },
  debtReminders: {
    title: "Nhắc đòi tiền chi hộ",
    hint: "Ai còn nợ quá 7 ngày thì nhắc, kèm tin nhắn soạn sẵn để chép sang LINE.",
  },
  bookMaturity: {
    title: "Nhắc sổ gửi sắp đáo hạn",
    hint: "Trước 7, 3, 1 ngày và đúng ngày đáo hạn: báo số sẽ nhận, gợi ý tái tục hoặc rút.",
  },
};

export interface AutomationVM {
  today: LocalDate;
  enabled: Record<AutomationFeature, boolean>;
  debitWarnings: DebitWarning[];
  /** Khoản phải trả hôm nay và ngày mai (kể cả lần định kỳ chưa ghi), cho bản tin. */
  dueSoon: { date: LocalDate; label: string; amount: number; overdue: boolean }[];
  /** null khi tắt hoặc tháng này chưa có phí. */
  fees: FeeSummary | null;
  debts: (DebtReminder & { message: string })[];
  /** null khi tắt. */
  quickCheck: {
    due: boolean;
    lastDate: LocalDate | null;
    accounts: { id: string; name: string; type: string; balance: number }[];
  } | null;
  /** D52: tóm tắt gợi ý gửi về nhà; null khi tắt, sổ không phải yên hoặc chưa có tỷ giá. */
  remittance: {
    /** D57: theo lịch gửi tháng (15–18), không theo tỷ giá. */
    status: ScheduleStatus;
    headline: string;
    target: number;
    sentJpy: number;
    windowStart: LocalDate;
    windowEnd: LocalDate;
    /** Tỷ giá giữa thị trường hôm nay (null khi chưa có). */
    rate: number | null;
    /** Đáng nhắc ở Trang chủ: đang trong/quá khung mà chưa gửi đủ. */
    good: boolean;
    /** D58: dịch vụ chính và tỷ giá dịch vụ thấp nhất vẫn "chuyển luôn". */
    service: string;
    threshold: number | null;
    /** D58: đã qua khung dự kiến mà chưa bấm Nhận lương. */
    payLate: boolean;
    /** D58: tiền ở tài khoản gửi đi (thấp nhất trong 7 ngày tới) so với số cần cho lệnh tháng. */
    funds: { accountName: string; lowest: number; need: number; short: number } | null;
    /** D58: nhắc 扶養控除 (từ tháng 9: người chưa đủ 38 man, lần gửi chưa ghi người nhận). */
    dependentNotes: string[];
    /** D59: lệnh tháng này gửi cho ai theo lịch 扶養控除 (null = không có lịch / ai cũng được). */
    plannedRecipient: string | null;
  } | null;
  /** D55: sổ đáo hạn trong 7 ngày tới hoặc đã đáo hạn chưa rút (rỗng khi tắt). */
  maturing: MaturingBook[];
}

export const updateAutomationSettingsInputSchema = z.object({
  feature: z.enum(AUTOMATION_FEATURES),
  enabled: z.boolean(),
});
export type UpdateAutomationSettingsInput = z.input<typeof updateAutomationSettingsInputSchema>;
