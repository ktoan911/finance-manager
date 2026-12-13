/**
 * Kakeibo: câu hỏi phản tư và ghi chú cuối kỳ (dữ liệu tĩnh + kiểm tra). Ghi chú không tạo phân bổ.
 */
import { sumYen, yen, type Yen } from "../money";
import { type MethodPreview, type PlanningBudgetState } from "./budget-methods";
import { type PlanningIssue } from "./issues";

export const KAKEIBO_QUESTION_IDS = ["available", "save", "spent_on", "change_next"] as const;
export type KakeiboQuestionId = (typeof KAKEIBO_QUESTION_IDS)[number];

export interface KakeiboQuestion {
  id: KakeiboQuestionId;
  /** Câu hỏi hiển thị (copy-vi-wave2). */
  prompt: string;
}

/** Bốn câu hỏi theo thứ tự hiển thị. */
export const KAKEIBO_QUESTIONS: readonly KakeiboQuestion[] = Object.freeze([
  { id: "available", prompt: "Tôi có bao nhiêu tiền trong kỳ?" },
  { id: "save", prompt: "Tôi muốn để dành bao nhiêu?" },
  { id: "spent_on", prompt: "Tôi đã dùng tiền vào đâu?" },
  { id: "change_next", prompt: "Tôi muốn thay đổi điều gì ở kỳ sau?" },
]);

/** Độ dài tối đa (ký tự, sau khi cắt khoảng trắng hai đầu) của một câu trả lời. */
export const KAKEIBO_ANSWER_MAX = 2000;
/** Độ dài tối đa của ghi chú cuối kỳ. */
export const KAKEIBO_NOTE_MAX = 5000;

export type KakeiboNoteStatus = "draft" | "final";

/** Cấu trúc ghi chú cuối kỳ: một bản cho một kỳ ngân sách (UNIQUE theo kỳ ở DB). */
export interface KakeiboNote {
  /** Id kỳ ngân sách đã lưu. */
  periodId: string;
  /** Câu trả lời theo id câu hỏi; câu chưa trả lời có thể vắng hoặc chuỗi rỗng. */
  answers: Partial<Record<KakeiboQuestionId, string>>;
  /** "Ghi chú cuối kỳ". */
  closingNote: string;
  /** "Lưu nháp" → `draft`; "Lưu ghi chú" → `final`. */
  status: KakeiboNoteStatus;
}

export type KakeiboIssueCode =
  | "missing_period"
  | "unknown_question"
  | "answer_too_long"
  | "note_too_long"
  | "invalid_status"
  | "empty_final";

/**
 * Kiểm tra và chuẩn hóa ghi chú Kakeibo: cắt khoảng trắng hai đầu, bỏ câu trả lời rỗng, từ chối id
 * câu hỏi lạ. Bản `final` cần ít nhất một câu trả lời hoặc ghi chú không rỗng; bản nháp có thể rỗng.
 */
export function validateKakeiboNote(
  input: KakeiboNote,
): { ok: true; value: KakeiboNote } | { ok: false; issues: PlanningIssue<KakeiboIssueCode>[] } {
  const issues: PlanningIssue<KakeiboIssueCode>[] = [];
  if (typeof input.periodId !== "string" || input.periodId.trim() === "") {
    issues.push({ code: "missing_period", message: "Thiếu kỳ ngân sách.", path: "periodId" });
  }
  if (input.status !== "draft" && input.status !== "final") {
    issues.push({
      code: "invalid_status",
      message: "Trạng thái ghi chú không hợp lệ.",
      path: "status",
    });
  }
  const answers: Partial<Record<KakeiboQuestionId, string>> = {};
  for (const [id, raw] of Object.entries(input.answers ?? {})) {
    if (!(KAKEIBO_QUESTION_IDS as readonly string[]).includes(id)) {
      issues.push({
        code: "unknown_question",
        message: "Câu hỏi không tồn tại.",
        path: `answers.${id}`,
      });
      continue;
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text.length > KAKEIBO_ANSWER_MAX) {
      issues.push({
        code: "answer_too_long",
        message: `Câu trả lời tối đa ${KAKEIBO_ANSWER_MAX} ký tự.`,
        path: `answers.${id}`,
      });
      continue;
    }
    if (text !== "") answers[id as KakeiboQuestionId] = text;
  }
  const closingNote = typeof input.closingNote === "string" ? input.closingNote.trim() : "";
  if (closingNote.length > KAKEIBO_NOTE_MAX) {
    issues.push({
      code: "note_too_long",
      message: `Ghi chú cuối kỳ tối đa ${KAKEIBO_NOTE_MAX} ký tự.`,
      path: "closingNote",
    });
  }
  if (
    issues.length === 0 &&
    input.status === "final" &&
    closingNote === "" &&
    Object.keys(answers).length === 0
  ) {
    issues.push({
      code: "empty_final",
      message: "Trả lời ít nhất một câu hỏi hoặc viết ghi chú trước khi lưu.",
      path: "closingNote",
    });
  }
  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    value: { periodId: input.periodId.trim(), answers, closingNote, status: input.status },
  };
}

export interface KakeiboSummary {
  income: Yen;
  spent: Yen;
  /** Đã giữ cho quỹ trong kỳ. */
  saved: Yen;
  /** income − spent − saved (có thể âm). */
  leftover: Yen;
}

/** Số liệu đầu trang Kakeibo: số thu, số chi, số đã giữ trong kỳ và phần còn lại. */
export function kakeiboSummary(input: { income: Yen; spent: Yen; saved: Yen }): KakeiboSummary {
  return {
    income: input.income,
    spent: input.spent,
    saved: input.saved,
    leftover: yen(input.income - input.spent - input.saved),
  };
}

export interface KakeiboDetails {
  summary: KakeiboSummary;
  questions: readonly KakeiboQuestion[];
}

/**
 * Bản xem trước Kakeibo để đặt cạnh các phương pháp khác: **không** có đề xuất phân bổ (ghi chú
 * không tạo phân bổ), chỉ số liệu và câu hỏi. `saved` lấy từ Σ giữ quỹ trong kỳ của `state`.
 */
export function previewKakeibo(
  state: PlanningBudgetState,
  input: { spent: Yen },
): MethodPreview<KakeiboDetails> {
  const saved = sumYen(state.goals.map((g) => g.heldThisPeriod));
  return {
    method: "kakeibo",
    proposals: [],
    issues:
      state.income.source === "none"
        ? [{ code: "missing_income", message: "Chưa có lương thực nhận trong kỳ này." }]
        : [],
    details: {
      summary: kakeiboSummary({ income: state.income.amount, spent: input.spent, saved }),
      questions: KAKEIBO_QUESTIONS,
    },
  };
}
