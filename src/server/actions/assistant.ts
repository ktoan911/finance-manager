"use server";

import { err, ok, type Result } from "@/contracts";
import {
  ASSISTANT_MAX_DURATION_SECONDS,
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
import { applyAllocationPlan } from "@/server/actions/advisor";
import { runAssistant } from "@/server/ai/assistant";
import { createGroqChat, GroqError } from "@/server/ai/groq";
import { TokenBudgetError } from "@/server/ai/token-budget";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getServerEnv } from "@/server/env";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

const NOT_CONFIGURED = "Trợ lý AI chưa được bật (thiếu GROQ_API_KEY trên server).";
const TOO_LARGE =
  'Câu hỏi hoặc cuộc trò chuyện quá dài cho giới hạn của Groq. Bấm "Cuộc mới" hoặc hỏi ngắn hơn.';

function waitText(seconds: number | null): string {
  if (seconds === null) return "một lát";
  if (seconds < 90) return `khoảng ${Math.max(1, seconds)} giây`;
  if (seconds < 3_600) return `khoảng ${Math.ceil(seconds / 60)} phút`;
  return `khoảng ${Math.ceil(seconds / 3_600)} giờ (có thể đã hết lượt trong ngày)`;
}

function groqMessage(error: GroqError): string {
  if (error.status === 401 || error.status === 403)
    return "API key Groq không hợp lệ hoặc đã bị thu hồi.";
  if (error.status === 429)
    return `Groq đang giới hạn lượt gọi (gói miễn phí). Thử lại sau ${waitText(error.retryAfterSeconds)}.`;
  if (error.status === 413) return TOO_LARGE;
  if (error.status === null) return `${error.message}. Thử lại nhé.`;
  return "Trợ lý AI đang gặp lỗi. Thử lại sau ít phút.";
}

/** Chừa thời gian cho phần việc sau lần gọi Groq cuối (đọc DB, trả kết quả). */
const DEADLINE_MARGIN_MS = 10_000;

/** D24: hỏi trợ lý. Chỉ đọc dữ liệu; thao tác ghi trả về dạng đề xuất (`proposals`). */
export async function askAssistant(input: AskAssistantInput): Promise<Result<AssistantReply>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const startedAt = Date.now();
  const parsed = parseInput(askAssistantInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const env = getServerEnv();
    if (!env.GROQ_API_KEY) return err("NOT_IMPLEMENTED", NOT_CONFIGURED);
    const [status, options] = await Promise.all([getAppStatus(), getFormOptions()]);
    const reply = await runAssistant({
      chat: createGroqChat({
        apiKey: env.GROQ_API_KEY,
        model: env.GROQ_MODEL,
        maxCompletionTokens: env.GROQ_MAX_COMPLETION_TOKENS,
        maxWaitMs: env.GROQ_MAX_WAIT_SECONDS * 1000,
        reasoningEffort: env.GROQ_REASONING_EFFORT,
        deadline: startedAt + ASSISTANT_MAX_DURATION_SECONDS * 1000 - DEADLINE_MARGIN_MS,
        onWait: (ms, reason) => console.info("[assistant] groq rate limit wait", reason, ms),
      }),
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
      inputTokenBudget: env.GROQ_INPUT_TOKEN_BUDGET,
    });
    return ok(reply);
  } catch (error) {
    if (error instanceof TokenBudgetError) {
      console.error("[assistant] over token budget", error.estimate);
      return err("VALIDATION", TOO_LARGE);
    }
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
  applyAllocationPlan: "/ngan-sach",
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
  applyAllocationPlan: "Đã áp dụng phương án phân bổ.",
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
    case "applyAllocationPlan":
      return applyAllocationPlan(withKey);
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
    if (!result.ok) {
      // D24a đợt 3: dữ liệu đổi sau khi lập phương án (planHash lệch) → bảo người dùng hỏi lại.
      if (kind === "applyAllocationPlan" && result.error.code === "CONFLICT") {
        return err(
          "CONFLICT",
          "Dữ liệu đã thay đổi từ lúc lập phương án. Hãy hỏi lại trợ lý để lập phương án mới.",
        );
      }
      return result;
    }
    return ok({ kind, message: DONE[kind], href: HREF[kind] });
  } catch (error) {
    return toErr(error);
  }
}
