"use server";

import { buildAdvisorPrompt, buildFinancialSnapshot } from "@/server/ai/snapshot";
import { READ_TOOLS } from "@/server/ai/read-tools";
import {
  err,
  ok,
  type DeleteTransactionResult,
  type Result,
  type TransactionResult,
} from "@/contracts";
import {
  ASSISTANT_MAX_DURATION_SECONDS,
  askAssistantInputSchema,
  executeProposalInputSchema,
  type AskAssistantInput,
  type AssistantReply,
  type ExecuteProposalInput,
  type ExecuteProposalResult,
  type ProposalKind,
  type ProposalUndo,
  suggestImportCategoriesInputSchema,
  type SuggestImportCategoriesInput,
  type SuggestImportCategoriesResult,
} from "@/contracts/assistant";
import { parseInput, toErr } from "@/server/action-utils";
import { archiveCategory, createCategory, updateCategory } from "@/server/actions/categories";
import {
  adjustBudget,
  advanceBudget,
  closePeriod,
  reverseMovement,
  setBaseAllocations,
  transferBudget,
} from "@/server/actions/budget";
import {
  archiveGoal,
  createGoal,
  holdToGoal,
  releaseFromGoal,
  updateGoal,
} from "@/server/actions/goals";
import {
  cancelPlannedItem,
  createPlannedItem,
  matchPlannedItem,
  updatePlannedItem,
} from "@/server/actions/planned";
import {
  changeRecurringAmount,
  createRecurringRule,
  endRecurringRule,
  modifyOccurrence,
  pauseRecurringRule,
  recordRecurringOccurrence,
  resumeRecurringRule,
  setRecurringAutoRecord,
  skipOccurrence,
} from "@/server/actions/recurring";
import { updateSettings } from "@/server/actions/settings";
import { upsertCostShare } from "@/server/actions/sharing";
import {
  createTransaction,
  createTransfer,
  deleteTransaction,
  updateTransaction,
  updateTransfer,
} from "@/server/actions/transactions";
import {
  applyAllocationPlan,
  savePeriodPlan,
  undoAdvisorAction,
  updateAdvisorSettings,
} from "@/server/actions/advisor";
import { transferBetweenJars, undoJarTransfer } from "@/server/actions/jars";
import {
  archiveLoan,
  createLoan,
  deleteLoan,
  recordLoanPayment,
  restoreLoan,
  settleLoan,
  updateLoan,
  writeOffLoan,
} from "@/server/actions/loans";
import { recordRemitDetails, recordRemittance } from "@/server/actions/tools";
import { runAssistant } from "@/server/ai/assistant";
import { AiProviderError } from "@/server/ai/chat";
import {
  aiSettings,
  createProviderChat,
  providerErrorMessage,
  resolveAiProvider,
} from "@/server/ai/provider";
import { suggestImportCategoriesWithAi } from "@/server/ai/import-categories";
import { TokenBudgetError } from "@/server/ai/token-budget";
import { requireOwnerForAction } from "@/server/auth/require-owner";
import { getServerEnv } from "@/server/env";
import { getFormOptions } from "@/server/queries/reference";
import { getAppStatus } from "@/server/queries/settings";

const NOT_CONFIGURED = "Trợ lý AI chưa được bật trên server (chưa cấu hình nhà cung cấp AI).";
const TOO_LARGE =
  'Câu hỏi hoặc cuộc trò chuyện quá dài cho giới hạn của model AI. Bấm "Cuộc mới" hoặc hỏi ngắn hơn.';

/** Chừa thời gian cho phần việc sau lần gọi AI cuối (đọc DB, trả kết quả). */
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
    const provider = resolveAiProvider(env);
    if (!provider) return err("NOT_IMPLEMENTED", NOT_CONFIGURED);
    const settings = aiSettings(env);
    const [status, options] = await Promise.all([getAppStatus(), getFormOptions()]);
    // D53: chế độ AI cố vấn: chỉ công cụ đọc, lời dặn riêng kèm ảnh chụp tài chính; ngân sách token
    // đầu vào rộng hơn một chút cho phần ảnh chụp.
    const advisor = parsed.data.mode === "advisor";
    const advisorPrompt = advisor
      ? buildAdvisorPrompt(
          status.today,
          status.currency,
          await buildFinancialSnapshot(status.currency),
        )
      : undefined;
    const reply = await runAssistant({
      chat: createProviderChat(provider, {
        maxCompletionTokens: settings.maxCompletionTokens,
        maxWaitMs: settings.maxWaitSeconds * 1000,
        reasoningEffort: settings.reasoningEffort,
        deadline: startedAt + ASSISTANT_MAX_DURATION_SECONDS * 1000 - DEADLINE_MARGIN_MS,
        onWait: (ms, reason) =>
          console.info(`[assistant] ${provider.provider} rate limit wait`, reason, ms),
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
      image: advisor ? undefined : parsed.data.image,
      inputTokenBudget: advisor ? settings.inputTokenBudget + 2_000 : settings.inputTokenBudget,
      ...(advisor ? { tools: READ_TOOLS, systemPrompt: advisorPrompt } : {}),
    });
    return ok(reply);
  } catch (error) {
    if (error instanceof TokenBudgetError) {
      console.error("[assistant] over token budget", error.estimate);
      return err("VALIDATION", TOO_LARGE);
    }
    if (error instanceof AiProviderError) {
      console.error("[assistant]", error.provider, error.status, error.message);
      return err("INTERNAL", providerErrorMessage(error, TOO_LARGE));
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
  updateTransfer: "/giao-dich",
  adjustBudget: "/ngan-sach",
  advanceBudget: "/ngan-sach",
  closePeriod: "/ngan-sach",
  reverseMovement: "/ngan-sach",
  releaseFromGoal: "/quy-muc-tieu",
  archiveGoal: "/quy-muc-tieu",
  resumeRecurringRule: "/dong-tien",
  skipOccurrence: "/dong-tien",
  modifyOccurrence: "/dong-tien",
  createPlannedItem: "/dong-tien",
  updatePlannedItem: "/dong-tien",
  cancelPlannedItem: "/dong-tien",
  matchPlannedItem: "/dong-tien",
  upsertCostShare: "/nguoi",
  updateSettings: "/cai-dat",
  savePeriodPlan: "/",
  undoAdvisorAction: "/",
  updateAdvisorSettings: "/cai-dat",
  transferBetweenJars: "/ngan-sach",
  undoJarTransfer: "/ngan-sach",
  createLoan: "/vay-no",
  recordLoanPayment: "/vay-no",
  settleLoan: "/vay-no",
  updateLoan: "/vay-no",
  archiveLoan: "/vay-no",
  writeOffLoan: "/vay-no",
  deleteLoan: "/vay-no",
  restoreLoan: "/vay-no",
  recordRecurringOccurrence: "/dong-tien",
  setRecurringAutoRecord: "/dong-tien",
  changeRecurringAmount: "/dong-tien",
  recordRemittance: "/gui-ve-nha",
  recordRemitDetails: "/gui-ve-nha",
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
  updateTransfer: "Đã sửa giao dịch chuyển.",
  adjustBudget: "Đã điều chỉnh hạn mức.",
  advanceBudget: "Đã ứng hạn mức từ kỳ sau.",
  closePeriod: "Đã chốt kỳ.",
  reverseMovement: "Đã đảo khoản phân bổ.",
  releaseFromGoal: "Đã rút tiền khỏi quỹ.",
  archiveGoal: "Đã lưu trữ quỹ.",
  resumeRecurringRule: "Đã tiếp tục lịch định kỳ.",
  skipOccurrence: "Đã bỏ qua lần này.",
  modifyOccurrence: "Đã sửa lần này.",
  createPlannedItem: "Đã thêm khoản kế hoạch.",
  updatePlannedItem: "Đã sửa khoản kế hoạch.",
  cancelPlannedItem: "Đã hủy khoản kế hoạch.",
  matchPlannedItem: "Đã khớp kế hoạch với giao dịch.",
  upsertCostShare: "Đã lưu chia tiền.",
  updateSettings: "Đã đổi cài đặt.",
  savePeriodPlan: "Đã lưu kế hoạch tháng.",
  undoAdvisorAction: "Đã hoàn tác việc AI đã làm.",
  updateAdvisorSettings: "Đã đổi cài đặt AI tự động.",
  transferBetweenJars: "Đã chuyển hũ.",
  undoJarTransfer: "Đã hoàn tác chuyển hũ.",
  createLoan: "Đã ghi khoản vay/nợ.",
  recordLoanPayment: "Đã ghi nhận khoản trả.",
  settleLoan: "Đã tất toán khoản vay/nợ.",
  updateLoan: "Đã sửa khoản vay/nợ.",
  archiveLoan: "Đã lưu trữ khoản vay/nợ.",
  writeOffLoan: "Đã xóa nợ phần còn lại.",
  deleteLoan: "Đã xóa khoản nhập nhầm.",
  restoreLoan: "Đã khôi phục khoản vay/nợ.",
  recordRecurringOccurrence: "Đã ghi khoản định kỳ đã trả.",
  setRecurringAutoRecord: "Đã đổi chế độ tự ghi của lịch.",
  changeRecurringAmount: "Đã đổi số tiền của lịch từ lần tới.",
  recordRemittance: "Đã ghi lần gửi về nhà.",
  recordRemitDetails: "Đã bổ sung thông tin lần gửi.",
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
      return createGoal(withKey);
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
    case "updateTransfer":
      return updateTransfer(plain);
    case "adjustBudget":
      return adjustBudget(withKey);
    case "advanceBudget":
      return advanceBudget(withKey);
    case "closePeriod":
      return closePeriod(plain);
    case "reverseMovement":
      return reverseMovement(withKey);
    case "releaseFromGoal":
      return releaseFromGoal(withKey);
    case "archiveGoal":
      return archiveGoal(plain);
    case "resumeRecurringRule":
      return resumeRecurringRule(plain);
    case "skipOccurrence":
      return skipOccurrence(plain);
    case "modifyOccurrence":
      return modifyOccurrence(plain);
    case "createPlannedItem":
      return createPlannedItem(withKey);
    case "updatePlannedItem":
      return updatePlannedItem(plain);
    case "cancelPlannedItem":
      return cancelPlannedItem(plain);
    case "matchPlannedItem":
      return matchPlannedItem(plain);
    case "upsertCostShare":
      return upsertCostShare(plain);
    case "updateSettings":
      return updateSettings(plain);
    case "savePeriodPlan":
      return savePeriodPlan(plain);
    case "undoAdvisorAction":
      return undoAdvisorAction(plain);
    case "updateAdvisorSettings":
      return updateAdvisorSettings(plain);
    case "transferBetweenJars":
      return transferBetweenJars(withKey);
    case "undoJarTransfer":
      return undoJarTransfer(plain);
    case "createLoan":
      return createLoan(withKey);
    case "recordLoanPayment":
      return recordLoanPayment(withKey);
    case "settleLoan":
      return settleLoan(withKey);
    case "updateLoan":
      return updateLoan(plain);
    case "archiveLoan":
      return archiveLoan(plain);
    case "writeOffLoan":
      return writeOffLoan(withKey);
    case "deleteLoan":
      return deleteLoan(plain);
    case "restoreLoan":
      return restoreLoan(plain);
    case "recordRecurringOccurrence":
      return recordRecurringOccurrence(plain);
    case "setRecurringAutoRecord":
      return setRecurringAutoRecord(plain);
    case "changeRecurringAmount":
      return changeRecurringAmount(withKey);
    case "recordRemittance":
      return recordRemittance(withKey);
    case "recordRemitDetails":
      return recordRemitDetails(plain);
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** D60: thao tác giao dịch nào hoàn tác được thì kèm cách hoàn tác. */
function undoOf(kind: ProposalKind, data: unknown): ProposalUndo | undefined {
  if (kind === "createTransaction" || kind === "createTransfer") {
    return {
      kind: "deleteTransaction",
      input: { id: (data as TransactionResult).transaction.id },
    };
  }
  if (kind === "deleteTransaction") {
    const { id, deletedAt } = data as DeleteTransactionResult;
    return { kind: "restoreTransaction", input: { id, deletedAt } };
  }
  return undefined;
}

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
    // D29: mã chuyển (= khóa idempotency của thẻ) để trợ lý hoàn tác được ở lượt sau; D27.9:
    // xóa khoản nhập nhầm kèm mã khoản để khôi phục (propose_loan restore).
    const message =
      kind === "transferBetweenJars"
        ? `${DONE[kind]} Mã chuyển (để hoàn tác): ${idempotencyKey}.`
        : kind === "deleteLoan"
          ? `${DONE[kind]} Mã khoản (để khôi phục): ${String(payload.id)}.`
          : DONE[kind];
    const undo = undoOf(kind, result.data);
    return ok({ kind, message, href: HREF[kind], ...(undo ? { undo } : {}) });
  } catch (error) {
    return toErr(error);
  }
}

/**
 * UX #13: AI gán danh mục theo lô cho các dòng CSV còn trống (một request, không công cụ, không suy
 * nghĩ). Không ghi gì; wizard nhập CSV hiện kết quả là "Gợi ý AI" để người dùng xem lại.
 */
export async function suggestImportCategories(
  input: SuggestImportCategoriesInput,
): Promise<Result<SuggestImportCategoriesResult>> {
  const auth = await requireOwnerForAction();
  if (!auth.ok) return auth;
  const parsed = parseInput(suggestImportCategoriesInputSchema, input);
  if (!parsed.ok) return parsed;
  try {
    const env = getServerEnv();
    const provider = resolveAiProvider(env);
    if (!provider) return err("NOT_IMPLEMENTED", NOT_CONFIGURED);
    const [status, options] = await Promise.all([getAppStatus(), getFormOptions()]);
    const suggestions = await suggestImportCategoriesWithAi(
      createProviderChat(provider, { timeoutMs: 60_000 }),
      {
        today: status.today,
        currency: status.currency,
        moneyEpoch: status.moneyEpoch,
        accounts: options.accounts,
        categories: options.categories,
        goals: options.goals,
      },
      parsed.data.rows,
    );
    return ok({ suggestions });
  } catch (error) {
    if (error instanceof AiProviderError) {
      console.error("[assistant] import categories", error.status, error.message);
      return err("INTERNAL", providerErrorMessage(error, TOO_LARGE));
    }
    return toErr(error);
  }
}
