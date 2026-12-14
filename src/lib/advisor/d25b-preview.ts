/**
 * Fixture XEM TRƯỚC cho UI D25b (kế hoạch tháng, cài đặt tự động, nhật ký AI) khi phần server
 * chưa merge. Chỉ dùng qua bridge khi `ADVISOR_PREVIEW` ở môi trường không phải production; đúng
 * type contract, không phải dữ liệu thật.
 */
import type {
  AdvisorActionVM,
  AdvisorSettingsVM,
  PeriodPlanVM,
  SpecialItemVM,
} from "@/contracts/advisor";
import type { LocalDate } from "@/domain/dates";
import type { Yen } from "@/domain/money";

const yen = (n: number) => n as Yen;
const PERIOD = {
  start: "2026-11-25" as LocalDate,
  endExclusive: "2026-12-25" as LocalDate,
  lastDay: "2026-12-24" as LocalDate,
  label: "25/11–24/12",
};

export function previewPeriodPlan(items: SpecialItemVM[] = [], answered = false): PeriodPlanVM {
  return {
    period: PERIOD,
    status: answered ? (items.length ? "answered" : "none") : "unanswered",
    question: "Tháng này có khoản nào cần dùng tiền không? Tối đa bao nhiêu?",
    items,
    total: yen(items.reduce((s, i) => s + i.maxAmount, 0)),
    answeredAt: answered ? Date.UTC(2026, 11, 13, 3) : null,
    autoApplyOn: "2026-11-28" as LocalDate,
    autoAppliedAt: null,
    shouldAsk: !answered,
  };
}

export const PREVIEW_SETTINGS: AdvisorSettingsVM = {
  autoEnabled: true,
  keepCarryCategoryIds: [],
  updatedAt: null,
};

export function previewActions(): AdvisorActionVM[] {
  return [
    {
      id: "preview-rebalance",
      kind: "auto_rebalance",
      createdAt: Date.UTC(2026, 11, 13, 2, 40),
      period: PERIOD,
      title: "AI đã chuyển ¥2.000 từ Mua sắm sang Ăn ngoài để bù vượt",
      reason: "Ăn ngoài vượt hạn mức ¥2.000; Mua sắm cùng nhóm còn dư nhiều nhất.",
      amount: yen(2_000),
      undoable: true,
      undoneAt: null,
      href: "/ngan-sach",
    },
    {
      id: "preview-allocate",
      kind: "auto_allocate",
      createdAt: Date.UTC(2026, 10, 28, 0, 5),
      period: PERIOD,
      title: "AI đã áp dụng phương án 50/30/20 cho kỳ 25/11–24/12",
      reason: "Quá 3 ngày đầu kỳ chưa trả lời câu hỏi kế hoạch tháng.",
      amount: yen(195_000),
      undoable: true,
      undoneAt: null,
      href: "/ngan-sach",
    },
    {
      id: "preview-skip",
      kind: "rebalance_skipped",
      createdAt: Date.UTC(2026, 11, 10, 9, 0),
      period: PERIOD,
      title: "Tàu điện vượt ¥200, AI không bù",
      reason: "Vượt nhỏ (dưới ¥500).",
      amount: yen(200),
      undoable: false,
      undoneAt: null,
      href: null,
    },
  ];
}
