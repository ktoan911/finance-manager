"use server";

import { err, ok, type Result } from "@/contracts";
import {
  askAssistantInputSchema,
  executeProposalInputSchema,
  type AskAssistantInput,
  type AssistantReply,
  type ExecuteProposalInput,
  type ExecuteProposalResult,
  type ProposalKind,
} from "@/contracts/assistant";
import { parseInput, toErr } from "@/server/action-utils";
import { archiveCategory, createCategory, updateCategory } from "@/server/actions/categories";
import { setBaseAllocations, transferBudget } from "@/server/actions/budget";
import { createGoal, holdToGoal, updateGoal } from "@/server/actions/goals";
import {
  createRecurringRule,
  endRecurringRule,
  pauseRecurringRule,
} from "@/server/actions/recurring";
import {
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
} from "@/server/actions/transactions";
import { runAssistant } from "@/server/ai/assistant";
import { createGroqChat, GroqError } from "@/server/ai/groq";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getServerEnv } from "@/server/env";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

const NOT_CONFIGURED = "Trợ lý AI chưa được bật (thiếu GROQ_API_KEY trên server).";

function groqMessage(error: GroqError): string {
  if (error.status === 401 || error.status === 403)
    return "API key Groq không hợp lệ hoặc đã bị thu hồi.";
  if (error.status === 429) return "Groq đang giới hạn số lượt gọi. Đợi một lát rồi thử lại.";
  if (error.status === 413)
    return "Ảnh hoặc cuộc trò chuyện quá lớn. Thử ảnh nhỏ hơn hoặc bắt đầu cuộc mới.";
  if (error.status === null) return `${error.message}. Thử lại nhé.`;
  return "Trợ lý AI đang gặp lỗi. Thử lại sau ít phút.";
}

/** D24: hỏi trợ lý. Chỉ đọc dữ liệu; thao tác ghi trả về dạng đề xuất (`proposals`). */
export async function askAssistant(input: AskAssistantInput): Promise<Result<AssistantReply>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(askAssistantInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const env = getServerEnv();
    if (!env.GROQ_API_KEY) return err("NOT_IMPLEMENTED", NOT_CONFIGURED);
    const [status, options] = await Promise.all([getAppStatus(), getFormOptions()]);
    const reply = await runAssistant({
      chat: createGroqChat({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL }),
      ctx: {
        today: status.today,
        currency: status.currency,
        moneyEpoch: status.moneyEpoch,
        accounts: options.accounts,
        categories: options.categories,
        goals: options.goals,
      },
      messages: parsed.data.messages,
      image: parsed.data.image,
    });
    return ok(reply);
  } catch (error) {
    if (error instanceof GroqError) {
      console.error("[assistant] groq", error.status, error.message);
      return err("INTERNAL", groqMessage(error));
    }
    return toErr(error);
  }
}

const HREF: Record<ProposalKind, string> = {
  createTransaction: "/giao-dich",
  createTransfer: "/giao-dich",
  updateTransaction: "/giao-dich",
  deleteTransaction: "/giao-dich",
  createCategory: "/cai-dat",
  updateCategory: "/cai-dat",
  archiveCategory: "/cai-dat",
  setBaseAllocations: "/ngan-sach",
  transferBudget: "/ngan-sach",
  createGoal: "/quy-muc-tieu",
  updateGoal: "/quy-muc-tieu",
  holdToGoal: "/quy-muc-tieu",
  createRecurringRule: "/dong-tien",
  pauseRecurringRule: "/dong-tien",
  endRecurringRule: "/dong-tien",
};

const DONE: Record<ProposalKind, string> = {
  createTransaction: "Đã thêm giao dịch.",
  createTransfer: "Đã ghi chuyển tiền.",
  updateTransaction: "Đã sửa giao dịch.",
  deleteTransaction: "Đã xóa giao dịch.",
  createCategory: "Đã tạo danh mục.",
  updateCategory: "Đã sửa danh mục.",
  archiveCategory: "Đã lưu trữ danh mục.",
  setBaseAllocations: "Đã đặt hạn mức ngân sách.",
  transferBudget: "Đã chuyển hạn mức.",
  createGoal: "Đã tạo quỹ mục tiêu.",
  updateGoal: "Đã sửa quỹ mục tiêu.",
  holdToGoal: "Đã nạp tiền vào quỹ.",
  createRecurringRule: "Đã tạo lịch định kỳ.",
  pauseRecurringRule: "Đã tạm dừng lịch định kỳ.",
  endRecurringRule: "Đã kết thúc lịch định kỳ.",
};

/* eslint-disable @typescript-eslint/no-explicit-any -- input được action đích kiểm lại bằng Zod */
function dispatch(
  kind: ProposalKind,
  input: Record<string, unknown>,
  idempotencyKey: string,
): Promise<Result<unknown>> {
  const withKey = { ...input, idempotencyKey } as any;
  const plain = input as any;
  switch (kind) {
    case "createTransaction":
      return createTransaction(withKey);
    case "createTransfer":
      return createTransfer(withKey);
    case "updateTransaction":
      return updateTransaction(plain);
    case "deleteTransaction":
      return deleteTransaction(plain);
    case "createCategory":
      return createCategory(withKey);
    case "updateCategory":
      return updateCategory(plain);
    case "archiveCategory":
      return archiveCategory(plain);
    case "setBaseAllocations":
      return setBaseAllocations(plain);
    case "transferBudget":
      return transferBudget(withKey);
    case "createGoal":
      return createGoal(plain);
    case "updateGoal":
      return updateGoal(plain);
    case "holdToGoal":
      return holdToGoal(withKey);
    case "createRecurringRule":
      return createRecurringRule(withKey);
    case "pauseRecurringRule":
      return pauseRecurringRule(plain);
    case "endRecurringRule":
      return endRecurringRule(plain);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/**
 * D24: người dùng bấm "Xác nhận" trên thẻ đề xuất → gọi đúng action có sẵn (action tự kiểm quyền,
 * kiểm Zod, kiểm moneyEpoch và ghi idempotent theo `idempotencyKey`).
 */
export async function executeAssistantProposal(
  input: ExecuteProposalInput,
): Promise<Result<ExecuteProposalResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(executeProposalInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const { kind, input: payload, idempotencyKey } = parsed.data;
    const result = await dispatch(kind, payload, idempotencyKey);
    if (!result.ok) return result;
    return ok({ kind, message: DONE[kind], href: HREF[kind] });
  } catch (error) {
    return toErr(error);
  }
}
