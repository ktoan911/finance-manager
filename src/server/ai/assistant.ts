import "server-only";
import { AppError } from "@/contracts";
import {
  ASSISTANT_RECEIPT_LABEL,
  type AssistantFormLink,
  type AssistantMessage,
  type AssistantProposal,
  type AssistantReply,
} from "@/contracts/assistant";
import {
  AiProviderError,
  type ChatCompletionFn,
  type ChatMessage,
  type ChatToolDefinition,
} from "./chat";
import { groundingReminder, unsupportedAmounts } from "./grounding";
import { OPEN_FORM_TOOL } from "./open-form";
import { READ_TOOLS } from "./read-tools";
import { normalizeMoneyText } from "./money-text";
import { planReceipt, readReceipt } from "./receipt";
import { buildSystemPrompt } from "./system-prompt";
import { DEFAULT_INPUT_TOKEN_BUDGET, fitToBudget, TokenBudgetError } from "./token-budget";
import { ToolArgumentError, type AssistantContext, type AssistantTool } from "./tool-types";
import { resolveWriteAction, WRITE_TOOLS } from "./write-tools";

export const ALL_TOOLS: AssistantTool[] = [...READ_TOOLS, ...WRITE_TOOLS, OPEN_FORM_TOOL];

/** Số vòng gọi công cụ tối đa mỗi lượt hỏi. */
export const MAX_TOOL_ROUNDS = 6;
/** Kết quả công cụ dài quá thì cắt (D24a: giữ mỗi request dưới ngân sách token). */
export const MAX_TOOL_RESULT_CHARS = 3_000;
export const MAX_PROPOSALS = 10;
/** Hỏi đáp số liệu cần ổn định, không cần sáng tạo (mặc định nhà cung cấp 0,6). */
const ASSISTANT_TEMPERATURE = 0.2;
/** Gặp 413 thì thử lại một lần với ngân sách nhỏ hơn theo tỷ lệ này (phần cố định ≈ 5.000 token ước tính, nên không hạ dưới 80 %). */
const RETRY_413_BUDGET_RATIO = 0.8;

export function toolDefinitions(tools: AssistantTool[]): ChatToolDefinition[] {
  return tools.map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.parameters },
  }));
}

export function serializeToolResult(value: unknown): string {
  const text = JSON.stringify(value ?? null);
  return text.length <= MAX_TOOL_RESULT_CHARS
    ? text
    : `${text.slice(0, MAX_TOOL_RESULT_CHARS)}… (đã cắt bớt: lọc hẹp hơn, ví dụ period ngắn hơn, ` +
        `mode="summary" hoặc limit nhỏ hơn)`;
}

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw || "{}");
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Câu trả lời theo mẫu khi vòng cuối chỉ tạo đề xuất. UX #32: thẻ đã hiện đủ nội dung nên lời trợ
 * lý chỉ một câu ngắn, không nhắc lại tiêu đề thẻ (câu dẫn của model như "Tôi sẽ tra cứu…" bỏ đi).
 */
export function proposalsSummary(count: number): string {
  return count === 1
    ? "Mình đã chuẩn bị đề xuất bên dưới. Kiểm tra (bấm Sửa nếu cần) rồi bấm Xác nhận để ghi."
    : `Mình đã chuẩn bị ${count} đề xuất bên dưới. Kiểm tra rồi bấm Xác nhận từng thẻ để ghi.`;
}

/** D63: nối vào câu trả lời có số tiền mà trợ lý không tra dữ liệu. */
export const UNVERIFIED_NOTE =
  "Lưu ý: mình chưa tra lại dữ liệu cho các số trên, hãy kiểm tra trong app.";

export interface RunAssistantOptions {
  chat: ChatCompletionFn;
  ctx: AssistantContext;
  messages: AssistantMessage[];
  /** Ảnh (data URL) gửi kèm tin nhắn cuối: đọc ở bước riêng rồi ghép dạng chữ (D24a). */
  image?: string | undefined;
  tools?: AssistantTool[];
  newId?: () => string;
  /** Ngân sách token đầu vào mỗi request (mặc định cho gói miễn phí). */
  inputTokenBudget?: number;
  /** D53: lời dặn hệ thống thay thế (chế độ AI cố vấn). */
  systemPrompt?: string;
}

/** Gọi model sau khi cắt cho vừa ngân sách; 413 → cắt mạnh hơn và thử lại đúng một lần. */
async function callWithinBudget(
  chat: ChatCompletionFn,
  messages: ChatMessage[],
  tools: ChatToolDefinition[] | undefined,
  budget: number,
) {
  const fitted = fitToBudget(messages, tools, budget);
  try {
    return await chat({
      messages: fitted.messages,
      tools,
      estimatedInputTokens: fitted.estimate,
      temperature: ASSISTANT_TEMPERATURE,
    });
  } catch (error) {
    if (!(error instanceof AiProviderError) || error.status !== 413) throw error;
    const smaller = fitToBudget(messages, tools, Math.floor(budget * RETRY_413_BUDGET_RATIO));
    return chat({
      messages: smaller.messages,
      tools,
      estimatedInputTokens: smaller.estimate,
      temperature: ASSISTANT_TEMPERATURE,
    });
  }
}

/**
 * Một lượt hỏi: model gọi công cụ đọc (chạy ngay) và công cụ ghi (chỉ tạo đề xuất) qua nhiều vòng,
 * rồi trả lời. Không công cụ nào ở đây ghi dữ liệu.
 */
export async function runAssistant(options: RunAssistantOptions): Promise<AssistantReply> {
  const tools = options.tools ?? ALL_TOOLS;
  const byName = new Map(tools.map((t) => [t.name, t]));
  const definitions = toolDefinitions(tools);
  const newId = options.newId ?? (() => crypto.randomUUID());
  const budget = options.inputTokenBudget ?? DEFAULT_INPUT_TOKEN_BUDGET;
  const toolsUsed = new Set<string>();

  const proposals: AssistantProposal[] = [];
  const forms: AssistantFormLink[] = [];
  let receipt: string | undefined;
  /** Chỗ chưa chắc khi hóa đơn phải quay về vòng trợ lý thường; nói ở đầu câu trả lời. */
  let uncertain: string | undefined;
  const reply = (content: string | null): AssistantReply => {
    const body = normalizeMoneyText(
      content?.trim() || "Mình chưa có câu trả lời. Bạn thử hỏi lại nhé.",
    );
    return {
      message: uncertain ? `${uncertain}\n${body}` : body,
      proposals,
      ...(forms.length > 0 ? { forms } : {}),
      toolsUsed: [...toolsUsed],
      ...(receipt !== undefined ? { receipt } : {}),
    };
  };

  // Hóa đơn: MỘT lượt gọi đọc ảnh; server tự tính và dựng đề xuất (receipt.ts).
  const lastIndex = options.messages.length - 1;
  const lastText = options.messages[lastIndex]?.content ?? "";
  if (options.image) {
    const reading = await readReceipt(options.chat, options.image, lastText, options.ctx);
    toolsUsed.add("read_receipt");
    receipt = reading.text;
    const plan = reading.data
      ? await planReceipt(reading.data, options.ctx)
      : { ok: false as const, reasons: ["chưa đọc được hóa đơn thành dữ liệu có cấu trúc"] };
    if (plan.ok) {
      proposals.push({ id: newId(), ...plan.proposal });
      return { message: plan.message, proposals, toolsUsed: [...toolsUsed], receipt };
    }
    uncertain = `Chưa chắc: ${plan.reasons.join("; ")}.`;
  }

  /**
   * UX #10: câu hỏi phân bổ/tiết kiệm (get_advice mode plan) luôn kèm thẻ áp dụng, vì người dùng
   * vẫn phải bấm Xác nhận. Model không tự gọi apply_plan thì server dựng thẻ từ đúng tham số đó.
   */
  let planArgs: Record<string, unknown> | null = null;
  const finish = async (content: string | null): Promise<AssistantReply> => {
    if (planArgs && !proposals.some((p) => p.kind === "applyAllocationPlan")) {
      const budgetTool = byName.get("propose_budget");
      if (budgetTool?.kind === "write" && budgetTool.actions.apply_plan) {
        try {
          const proposal = await budgetTool.actions.apply_plan.propose(
            { ...planArgs, action: "apply_plan" },
            options.ctx,
          );
          proposals.push({ id: newId(), ...proposal });
        } catch (error) {
          // Phương án không áp dụng được (kỳ đã chốt, chưa có thu nhập…): chỉ trả lời bằng chữ.
          if (!(error instanceof ToolArgumentError || error instanceof AppError)) throw error;
        }
      }
    }
    return reply(content);
  };

  const history: ChatMessage[] = options.messages.map((m, i) => {
    if (m.role === "assistant") return { role: "assistant", content: m.content };
    const content =
      i === lastIndex && receipt !== undefined
        ? `${m.content || "Ghi giúp mình hóa đơn này."}\n\n${ASSISTANT_RECEIPT_LABEL}\n${receipt}` +
          `\n[${uncertain} Hãy nói rõ điều này với người dùng.]`
        : m.content;
    return { role: "user", content };
  });
  const messages: ChatMessage[] = [
    { role: "system", content: options.systemPrompt ?? buildSystemPrompt(options.ctx) },
    ...history,
  ];

  /** D63: nguồn số của lượt này; số trong các câu trả lời cũ không tính (có thể đã lỗi thời). */
  const sources = [
    lastText,
    ...(receipt !== undefined ? [receipt] : []),
    ...(options.systemPrompt ? [options.systemPrompt] : []),
  ];
  /** Câu trả lời bị nhắc kiểm số (chỉ nhắc một lần mỗi lượt). */
  let draft: string | null = null;
  const answer = (content: string | null) => {
    // Vẫn không tra dữ liệu lần nào mà nêu số: nói thẳng để người dùng không tin nhầm.
    const unverified =
      draft !== null &&
      toolsUsed.size === 0 &&
      unsupportedAmounts(content ?? "", sources).length > 0;
    return finish(unverified ? `${content}\n\n${UNVERIFIED_NOTE}` : content);
  };

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const lastRound = round === MAX_TOOL_ROUNDS;
    let res: Awaited<ReturnType<ChatCompletionFn>>;
    try {
      res = await callWithinBudget(
        options.chat,
        messages,
        lastRound ? undefined : definitions,
        budget,
      );
    } catch (error) {
      // Lượt kiểm số bị lỗi nhà cung cấp/quá dài: vẫn trả câu đã có thay vì báo lỗi.
      if (draft !== null && (error instanceof AiProviderError || error instanceof TokenBudgetError))
        return answer(draft);
      throw error;
    }
    if (res.toolCalls.length === 0 || lastRound) {
      const doubtful =
        lastRound || draft !== null || proposals.length > 0
          ? []
          : unsupportedAmounts(res.content ?? "", sources);
      if (doubtful.length === 0) return answer(res.content);
      draft = res.content;
      messages.push(
        { role: "assistant", content: res.content },
        { role: "user", content: groundingReminder(doubtful) },
      );
      continue;
    }
    messages.push({ role: "assistant", content: res.content, tool_calls: res.toolCalls });
    let roundCards = 0;
    let roundNeedsModel = false;
    for (const call of res.toolCalls) {
      const tool = byName.get(call.function.name);
      let result: unknown;
      const args = parseArgs(call.function.arguments);
      if (!tool || tool.kind === "read") roundNeedsModel = true;
      if (!tool) {
        result = { error: `Không có công cụ ${call.function.name}` };
      } else if (args === null) {
        result = { error: "Đối số không phải JSON object hợp lệ" };
      } else {
        try {
          if (tool.kind === "read") {
            result = await tool.run(args, options.ctx);
            toolsUsed.add(tool.name);
            if (tool.name === "get_advice" && (args.mode ?? "plan") === "plan") planArgs = args;
          } else if (tool.kind === "form") {
            const link = { id: newId(), ...(await tool.build(args, options.ctx)) };
            forms.push(link);
            roundCards += 1;
            result = { status: "form_link", href: link.href, note: "Người dùng bấm để mở form." };
          } else if (proposals.length >= MAX_PROPOSALS) {
            result = { error: `Tối đa ${MAX_PROPOSALS} đề xuất mỗi lượt` };
          } else {
            const action = resolveWriteAction(tool, args);
            const proposal = { id: newId(), ...(await action.propose(args, options.ctx)) };
            proposals.push(proposal);
            roundCards += 1;
            result = {
              status: "proposed",
              title: proposal.title,
              note: "Chưa ghi. Người dùng sẽ bấm Xác nhận trên thẻ đề xuất.",
            };
          }
        } catch (error) {
          if (error instanceof ToolArgumentError || error instanceof AppError) {
            result = { error: error.message };
          } else {
            console.error("[assistant] tool failed", call.function.name, error);
            result = { error: "Công cụ gặp lỗi khi chạy" };
          }
        }
      }
      if (result && typeof result === "object" && "error" in result) roundNeedsModel = true;
      const serialized = serializeToolResult(result);
      sources.push(serialized);
      messages.push({ role: "tool", tool_call_id: call.id, content: serialized });
    }
    // D24a (đợt 2): vòng chỉ gồm propose_* thành công → trả lời theo mẫu, không gọi model thêm
    // một vòng chỉ để nói "đã tạo thẻ đề xuất" (tiết kiệm token đầu vào/ra và thời gian chờ).
    if (!roundNeedsModel && roundCards > 0) {
      return finish(proposalsSummary(proposals.length + forms.length));
    }
  }
  /* c8 ignore next */
  return finish("");
}
