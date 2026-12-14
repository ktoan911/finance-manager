import "server-only";
import type { AssistantProposal, ProposalKind } from "@/contracts/assistant";
import type { AccountRef, CategoryRef, GoalRef, LocalDate } from "@/contracts";
import type { Currency } from "@/domain/money";

/** Ngữ cảnh mỗi lượt hỏi: danh mục tham chiếu để AI dùng đúng id và để mô tả đề xuất. */
export interface AssistantContext {
  today: LocalDate;
  currency: Currency;
  moneyEpoch: number;
  accounts: AccountRef[];
  categories: CategoryRef[];
  goals: GoalRef[];
}

/** Lỗi do đối số AI đưa (sai id, thiếu trường…): trả lại cho AI để nó sửa, không phải lỗi hệ thống. */
export class ToolArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolArgumentError";
  }
}

interface ToolBase {
  name: string;
  description: string;
  /** JSON Schema các đối số. */
  parameters: Record<string, unknown>;
}

export interface ReadTool extends ToolBase {
  kind: "read";
  run(args: Record<string, unknown>, ctx: AssistantContext): Promise<unknown>;
}

export interface WriteTool extends ToolBase {
  kind: "write";
  proposalKind: ProposalKind;
  /** Kiểm đối số bằng schema của action và dựng đề xuất; ném `ToolArgumentError` nếu sai. */
  propose(
    args: Record<string, unknown>,
    ctx: AssistantContext,
  ): Promise<Omit<AssistantProposal, "id">>;
}

export type AssistantTool = ReadTool | WriteTool;
