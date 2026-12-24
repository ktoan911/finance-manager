/**
 * D51: tính năng tự động đã duyệt (C1, C4, D5, E1–E4). Query `getAutomation()` (Trang chủ, Dòng
 * tiền, Gửi về nhà), action `updateAutomationSettings` (bật/tắt ở Cài đặt) và `markQuickCheckDone`.
 */
import { z } from "zod";
import type { LocalDate } from "@/domain/dates";
import type { DebitWarning, DebtReminder, FeeSummary } from "@/domain/automation";
import type { RemitVerdict } from "@/domain/remittance/advisor";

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
    title: "Gợi ý gửi về nhà khi tỷ giá tốt",
    hint: "Khi 1 ¥ cao hơn trung bình 30 ngày, kèm số tiền gửi an toàn sau các khoản phải trả.",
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
    verdict: RemitVerdict;
    headline: string;
    rate: number;
    percentile: number;
    suggestedJpy: number;
    suggestedVnd: number;
    maxSendJpy: number;
    /** Đáng nhắc ở Trang chủ: nên gửi ngay hoặc gửi một phần. */
    good: boolean;
  } | null;
  /** D55: sổ đáo hạn trong 7 ngày tới hoặc đã đáo hạn chưa rút (rỗng khi tắt). */
  maturing: MaturingBook[];
}

export const updateAutomationSettingsInputSchema = z.object({
  feature: z.enum(AUTOMATION_FEATURES),
  enabled: z.boolean(),
});
export type UpdateAutomationSettingsInput = z.input<typeof updateAutomationSettingsInputSchema>;
